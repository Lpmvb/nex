//! Presenting a Rex server as the Nex server the app's store already knows:
//! Rex sessions, windows and blocks become Nex sessions, tabs and panes, a
//! terminal's data stream becomes `Snapshot` + `Output`, and the app's
//! requests become Rex API calls.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nex_core::client::ClientEvent;
use nex_core::proto::*;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};

use crate::control::{Caller, Control, ControlIn, Hello};
use crate::data::{self, DataIn};
use crate::stream::{StreamOut, TerminalStream};
use crate::transport::Dialer;
use crate::types::{LayoutNode, SessionEntry, View};

/// The terminal block's flavor; the only one this client starts.
const SHELL_FLAVOR: &str = "com.superlogical.terminal.shell";

/// A connection to a Rex server, as the store's `Link` half.
pub struct RexLink {
    tx: mpsc::UnboundedSender<ClientMsg>,
    close_tx: mpsc::UnboundedSender<()>,
    wake_tx: mpsc::UnboundedSender<Wake>,
}

impl RexLink {
    /// Connects to the Rex server at `url`: says hello on the control
    /// connection, attaches to every session and returns once the first
    /// model is ready. Messages the app receives arrive through `sink`.
    pub fn connect(
        url: &str,
        client_name: &str,
        version: &str,
        platform: &str,
        dial: Dialer,
        sink: impl Fn(ClientEvent) + Send + 'static,
    ) -> Result<(RexLink, ServerInfo, u64), String> {
        let (cmd_tx, cmd_rx) = mpsc::unbounded_channel::<ClientMsg>();
        let (close_tx, close_rx) = mpsc::unbounded_channel::<()>();
        let (wake_tx, wake_rx) = mpsc::unbounded_channel::<Wake>();
        let (init_tx, init_rx) = std::sync::mpsc::sync_channel::<Result<(ServerInfo, u64), String>>(1);
        let url = url.to_string();
        let client_name = client_name.to_string();
        let version = version.to_string();
        let platform = platform.to_string();
        let handle = RexLink { tx: cmd_tx, close_tx, wake_tx: wake_tx.clone() };
        let thread = std::thread::Builder::new()
            .name("rex-client".into())
            .spawn(move || {
                let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() {
                    Ok(rt) => rt,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("rex runtime: {e}")));
                        return;
                    }
                };
                rt.block_on(async move {
                    match handshake(&url, &client_name, &version, &platform, dial.clone()).await {
                        Ok((control, client_num, ready)) => {
                            let _ = init_tx.send(Ok((ready.info.clone(), client_num)));
                            let (data_tx, data_rx) = mpsc::unbounded_channel::<(String, DataIn)>();
                            let mut state = Backend {
                                sink: Box::new(sink),
                                caller: control.caller(),
                                url: url.clone(),
                                dial,
                                ids: ready.ids,
                                order: ready.order,
                                views: ready.views,
                                last_view_rev: ready.last_view_rev,
                                blocks: ready.blocks,
                                streams: HashMap::new(),
                                pumps: HashMap::new(),
                                attached: ready.attached,
                                data_tx,
                                wake_tx,
                                version: 0,
                                last_active: ready.last_active,
                                created: ready.created,
                                info: ready.info,
                            };
                            state.seed_new_blocks();
                            run(control, state, cmd_rx, data_rx, wake_rx, close_rx).await;
                        }
                        Err(e) => {
                            let _ = init_tx.send(Err(e));
                        }
                    }
                });
            });
        if let Err(e) = thread {
            return Err(format!("rex worker thread: {e}"));
        }
        match init_rx.recv_timeout(Duration::from_secs(20)) {
            Ok(Ok((info, client_num))) => Ok((handle, info, client_num)),
            Ok(Err(e)) => Err(e),
            Err(_) => Err("the Rex server did not answer".into()),
        }
    }

    pub fn send(&self, msg: ClientMsg) -> bool {
        self.tx.send(msg).is_ok()
    }

    /// Sends `request`; its reply arrives as `ServerMsg::Reply` with the
    /// returned id.
    pub fn request(&self, request: Request) -> u64 {
        let id = next_request_id();
        let _ = self.tx.send(ClientMsg::Request { id, request });
        id
    }

    pub fn close(&self) {
        let _ = self.close_tx.send(());
    }

    /// Calls any Rex API method on the connection: `done` gets the result
    /// (or the error's text).
    pub fn call(&self, method: String, args: Value, done: oneshot::Sender<Result<Value, String>>) -> bool {
        self.wake_tx.send(Wake::RexCall { method, args, done }).is_ok()
    }

    /// Uploads a file to the terminal of `pane` (it types the file's path
    /// once the upload finishes).
    pub fn upload(&self, pane: u64, name: String, bytes: Vec<u8>, done: oneshot::Sender<Result<(), String>>) -> bool {
        self.wake_tx.send(Wake::Upload { pane, name, bytes, done }).is_ok()
    }

    /// The screen and scrollback of `pane`'s terminal as plain text.
    pub fn format(&self, pane: u64, done: oneshot::Sender<Result<String, String>>) -> bool {
        self.wake_tx.send(Wake::Format { pane, done }).is_ok()
    }
}

fn next_request_id() -> u64 {
    use std::sync::atomic::AtomicU64;
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// The state gathered during connect that the event loop takes over.
struct Ready {
    ids: Ids,
    order: Vec<String>,
    views: HashMap<String, View>,
    last_view_rev: HashMap<String, u64>,
    blocks: HashMap<String, BlockState>,
    attached: HashSet<String>,
    last_active: HashMap<String, u64>,
    created: HashMap<String, u64>,
    info: ServerInfo,
}

async fn handshake(
    url: &str,
    client_name: &str,
    version: &str,
    platform: &str,
    dial: Dialer,
) -> Result<(Control, u64, Ready), String> {
    let hello = Hello { name: client_name, version, platform, kind: "app", reconnect_token: None };
    let control = Control::connect(url, &hello, &dial).await?;
    let caller = control.caller();
    let boot = caller
        .call("session.bootstrap", json!({"event_scope": "all", "attach_session_ids": []}))
        .await
        .map_err(|e| format!("session.bootstrap: {e}"))?;
    let mut ready = Ready {
        ids: Ids::default(),
        order: Vec::new(),
        views: HashMap::new(),
        last_view_rev: HashMap::new(),
        blocks: HashMap::new(),
        attached: HashSet::new(),
        last_active: HashMap::new(),
        created: HashMap::new(),
        info: ServerInfo::default(),
    };
    let now = unix_now();
    let sessions: Vec<SessionEntry> = serde_json::from_value(boot.pointer("/attach_all/sessions").cloned().unwrap_or(json!([])))
        .unwrap_or_default();
    for s in sessions {
        ready.order.push(s.session_id.clone());
        ready.created.insert(s.session_id.clone(), now);
        ready.last_active.insert(s.session_id.clone(), now);
        match caller.call("session.attach", json!({"session_id": s.session_id})).await {
            Ok(res) => {
                ready.attached.insert(s.session_id.clone());
                if let Some(view_val) = res.get("view") {
                    if let Ok(view) = serde_json::from_value::<View>(view_val.clone()) {
                        apply_view(&mut ready.ids, &mut ready.views, &mut ready.last_view_rev, &mut ready.blocks, &s.session_id, view);
                    }
                }
            }
            Err(e) => log::warn!("rex: session.attach {}: {e}", s.session_id),
        }
    }
    // Server facts for Settings ▸ Server.
    let status = boot.get("server_status").cloned().unwrap_or(Value::Null);
    let ver = caller.call("server.version", json!({})).await.unwrap_or(Value::Null);
    let rex_version = ver.get("rex_version").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rex_platform = ver.get("platform").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let host = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| url.to_string());
    ready.info = ServerInfo {
        version: if rex_version.is_empty() { "Rex".into() } else { format!("Rex {rex_version}") },
        protocol: control.welcome.api_revision,
        pid: status.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
        host_name: host,
        os: rex_platform,
        started_at: status.get("started_at").and_then(|v| v.as_str()).map(parse_rfc3339).unwrap_or(0),
        address: url.to_string(),
        default_shell: String::new(),
        clients: 0,
    };
    let client_num = ready.ids.num("client");
    Ok((control, client_num, ready))
}

struct Ids {
    next: u64,
    by_rex: HashMap<String, u64>,
    by_num: HashMap<u64, String>,
}

impl Default for Ids {
    fn default() -> Self {
        Self { next: 1, by_rex: HashMap::new(), by_num: HashMap::new() }
    }
}

impl Ids {
    fn num(&mut self, rex: &str) -> u64 {
        if let Some(n) = self.by_rex.get(rex) {
            return *n;
        }
        let n = self.next;
        self.next += 1;
        self.by_rex.insert(rex.to_string(), n);
        self.by_num.insert(n, rex.to_string());
        n
    }
    fn rex(&self, num: u64) -> Option<&str> {
        self.by_num.get(&num).map(String::as_str)
    }
}

#[derive(Default, Clone)]
struct StatusRecord {
    state: String,
    message: Option<String>,
    progress: Option<u8>,
}

struct BlockState {
    session: String,
    pane: u64,
    label: String,
    title: String,
    cwd: String,
    program: String,
    pid: Option<u32>,
    cols: u16,
    rows: u16,
    exited: Option<i32>,
    activity: Activity,
    activity_message: Option<String>,
    progress: Option<u8>,
    bell: bool,
    last_output: Option<Instant>,
    seeded: bool,
    statuses: HashMap<String, StatusRecord>,
}

impl BlockState {
    fn new(session: &str, pane: u64, label: String) -> Self {
        Self {
            session: session.to_string(),
            pane,
            label,
            title: String::new(),
            cwd: String::new(),
            program: String::new(),
            pid: None,
            cols: 80,
            rows: 24,
            exited: None,
            activity: Activity::Idle,
            activity_message: None,
            progress: None,
            bell: false,
            last_output: None,
            seeded: false,
            statuses: HashMap::new(),
        }
    }
}

struct DataStream {
    pane: u64,
    abort: tokio::task::AbortHandle,
    terminal: TerminalStream,
}

enum Wake {
    BlockInfo {
        block: String,
        title: Option<String>,
        pwd: Option<String>,
        cols: Option<u16>,
        rows: Option<u16>,
        program: Option<String>,
        pid: Option<u32>,
        statuses: Vec<(String, StatusRecord)>,
    },
    Reopen(u64),
    /// Calls a Rex API method on the connection.
    RexCall {
        method: String,
        args: Value,
        done: oneshot::Sender<Result<Value, String>>,
    },
    /// Uploads a file to a pane's terminal.
    Upload {
        pane: u64,
        name: String,
        bytes: Vec<u8>,
        done: oneshot::Sender<Result<(), String>>,
    },
    /// Reads a pane's terminal screen as plain text.
    Format {
        pane: u64,
        done: oneshot::Sender<Result<String, String>>,
    },
}

/// Uploads one file to a terminal block: reserves the stream with
/// `terminal.upload_begin`, then sends the bytes on the returned ticket.
async fn upload_task(
    caller: &Caller,
    url: &str,
    dial: &Dialer,
    session: &str,
    block: &str,
    name: &str,
    bytes: &[u8],
) -> Result<(), String> {
    let uuid = new_uuid();
    let ref_id = format!("upload:{uuid}");
    let res = caller
        .call(
            "com.superlogical.terminal.upload_begin",
            json!({
                "session_id": session,
                "block_id": block,
                "args": {"ref": ref_id, "name": name, "size": bytes.len()},
            }),
        )
        .await
        .map_err(|e| format!("upload_begin: {e}"))?;
    let ticket = res.get("ticket").and_then(|v| v.as_str()).ok_or("upload_begin returned no ticket")?;
    data::upload_bytes(url, ticket, bytes, dial).await
}

/// A UUID (version 4 layout) made from the clock and a counter; good enough
/// for the server's upload refs.
fn new_uuid() -> String {
    use std::sync::atomic::AtomicU64;
    static CTR: AtomicU64 = AtomicU64::new(1);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    let c = CTR.fetch_add(1, Ordering::Relaxed);
    let mut x = nanos ^ c.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let mut next = || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x
    };
    let a = next() as u32;
    let b = next() as u16;
    let c2 = ((next() as u16) & 0x0fff) | 0x4000;
    let d = ((next() as u16) & 0x3fff) | 0x8000;
    let e = next() as u64 & 0xffff_ffff_ffff;
    format!("{a:08x}-{b:04x}-{c2:04x}-{d:04x}-{e:012x}")
}

/// Collects the blocks of one view into `blocks`, keeping their state.
fn apply_view(
    ids: &mut Ids,
    views: &mut HashMap<String, View>,
    last_view_rev: &mut HashMap<String, u64>,
    blocks: &mut HashMap<String, BlockState>,
    session_id: &str,
    view: View,
) {
    let mut live: HashSet<String> = HashSet::new();
    for w in &view.windows {
        for layer in &w.layers {
            for b in &layer.blocks {
                let Some(bid) = &b.block_id else { continue };
                if bid.is_empty() {
                    continue;
                }
                live.insert(bid.clone());
                let pane = ids.num(bid);
                let label = b.label.clone().unwrap_or_default();
                let entry = blocks.entry(bid.clone()).or_insert_with(|| BlockState::new(session_id, pane, label.clone()));
                entry.session = session_id.to_string();
                entry.label = label;
            }
        }
    }
    // Forget blocks that left this session's view.
    blocks.retain(|bid, st| st.session != session_id || live.contains(bid));
    last_view_rev.insert(session_id.to_string(), view.revision);
    views.insert(session_id.to_string(), view);
}

struct Backend {
    sink: Box<dyn Fn(ClientEvent) + Send>,
    caller: Caller,
    url: String,
    dial: Dialer,
    ids: Ids,
    order: Vec<String>,
    views: HashMap<String, View>,
    last_view_rev: HashMap<String, u64>,
    blocks: HashMap<String, BlockState>,
    streams: HashMap<String, DataStream>,
    pumps: HashMap<String, mpsc::UnboundedSender<String>>,
    attached: HashSet<String>,
    data_tx: mpsc::UnboundedSender<(String, DataIn)>,
    wake_tx: mpsc::UnboundedSender<Wake>,
    version: u64,
    last_active: HashMap<String, u64>,
    created: HashMap<String, u64>,
    info: ServerInfo,
}

async fn run(
    mut control: Control,
    mut state: Backend,
    mut cmd_rx: mpsc::UnboundedReceiver<ClientMsg>,
    mut data_rx: mpsc::UnboundedReceiver<(String, DataIn)>,
    mut wake_rx: mpsc::UnboundedReceiver<Wake>,
    mut close_rx: mpsc::UnboundedReceiver<()>,
) {
    state.emit_model();
    loop {
        tokio::select! {
            _ = close_rx.recv() => {
                state.emit(ClientEvent::Closed(None));
                break;
            }
            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(msg) => state.handle_client_msg(msg).await,
                    None => break,
                }
            }
            ev = control.next() => {
                match ev {
                    ControlIn::Event { payload, .. } => state.handle_event(payload).await,
                    ControlIn::Closed(reason) => {
                        state.emit(ClientEvent::Closed(reason));
                        break;
                    }
                }
            }
            Some((block, msg)) = data_rx.recv() => state.handle_data(&block, msg),
            Some(wake) = wake_rx.recv() => state.handle_wake(wake).await,
        }
    }
    for (_, s) in state.streams.drain() {
        s.abort.abort();
    }
}

impl Backend {
    fn emit(&self, ev: ClientEvent) {
        (self.sink)(ev);
    }

    fn emit_msg(&self, msg: ServerMsg) {
        (self.sink)(ClientEvent::Message(msg));
    }

    fn emit_model(&mut self) {
        let model = self.build_model();
        self.emit_msg(ServerMsg::Model(model));
    }

    fn build_model(&mut self) -> Model {
        self.version += 1;
        let now_secs = unix_now();
        let mut sessions = Vec::new();
        let mut panes_out: Vec<PaneInfo> = Vec::new();
        let mut listed: HashSet<u64> = HashSet::new();
        let order = self.order.clone();
        for sid in order {
            let Some(view) = self.views.get(&sid).cloned() else { continue };
            let s_num = self.ids.num(&sid);
            let mut tabs: Vec<TabInfo> = Vec::new();
            for w in &view.windows {
                // Every block of this window must exist before the layout refers to it.
                let mut window_blocks: Vec<String> = Vec::new();
                for layer in &w.layers {
                    if layer.state.as_deref() == Some("minimized") {
                        continue;
                    }
                    for b in &layer.blocks {
                        if let Some(bid) = &b.block_id {
                            window_blocks.push(bid.clone());
                        }
                    }
                }
                if window_blocks.is_empty() {
                    continue;
                }
                let t_num = self.ids.num(&w.window_id);
                let tiled = w
                    .layers
                    .iter()
                    .find(|l| l.kind == "tiled")
                    .or_else(|| w.layers.first());
                let tiled_blocks: HashSet<String> = tiled
                    .map(|l| l.blocks.iter().filter_map(|b| b.block_id.clone()).collect())
                    .unwrap_or_default();
                let mut layout: Option<Layout> =
                    tiled.and_then(|l| l.layout.as_ref()).and_then(|n| self.convert_layout(n, &mut listed, &mut panes_out));
                // Floating layers' blocks join the layout beside it.
                for layer in w.layers.iter().filter(|l| l.kind != "tiled" && l.state.as_deref() != Some("minimized")) {
                    for b in &layer.blocks {
                        let Some(bid) = &b.block_id else { continue };
                        if tiled_blocks.contains(bid) {
                            continue;
                        }
                        let pane = self.ids.num(bid);
                        self.push_pane(bid, pane, &mut listed, &mut panes_out);
                        if let Some(l) = layout.take() {
                            layout = Some(Layout::Split {
                                axis: Axis::Vertical,
                                children: vec![(0.5, l), (0.5, Layout::Pane(pane))],
                            });
                        }
                    }
                }
                let mut layout = match layout {
                    Some(l) => l,
                    None => {
                        // No tree to read: lay the blocks out left to right.
                        let mut children: Vec<(f32, Layout)> = Vec::new();
                        for bid in &window_blocks {
                            let pane = self.ids.num(bid);
                            self.push_pane(bid, pane, &mut listed, &mut panes_out);
                            children.push((1.0 / window_blocks.len() as f32, Layout::Pane(pane)));
                        }
                        if children.len() == 1 {
                            children.remove(0).1
                        } else {
                            Layout::Split { axis: Axis::Horizontal, children }
                        }
                    }
                };
                // Any remaining block of the window not in the layout.
                for bid in &window_blocks {
                    let pane = self.ids.num(bid);
                    if !layout.contains(pane) {
                        self.push_pane(bid, pane, &mut listed, &mut panes_out);
                        layout = Layout::Split {
                            axis: Axis::Vertical,
                            children: vec![(0.5, layout), (0.5, Layout::Pane(pane))],
                        };
                    }
                }
                let first_pane = layout.panes().first().copied().unwrap_or(0);
                let focused = w
                    .focused_block_id
                    .as_deref()
                    .map(|b| self.ids.num(b))
                    .filter(|p| layout.contains(*p))
                    .unwrap_or(first_pane);
                let zoomed = w
                    .tiled_zoomed_block_id
                    .as_deref()
                    .or(w.zoomed_block_id.as_deref())
                    .map(|b| self.ids.num(b))
                    .filter(|p| layout.contains(*p));
                tabs.push(TabInfo {
                    id: t_num,
                    name: if w.label.is_empty() { None } else { Some(w.label.clone()) },
                    layout,
                    focused,
                    zoomed,
                    muted: false,
                });
            }
            if tabs.is_empty() {
                continue;
            }
            let active_tab = view
                .active_window_id
                .as_deref()
                .map(|w| self.ids.num(w))
                .filter(|t| tabs.iter().any(|tab| tab.id == *t))
                .unwrap_or(tabs[0].id);
            let name = view.label.clone().unwrap_or_else(|| "Session".into());
            let created = *self.created.entry(sid.clone()).or_insert(now_secs);
            let last = *self.last_active.entry(sid.clone()).or_insert(now_secs);
            sessions.push(SessionInfo {
                id: s_num,
                name,
                tabs,
                active_tab,
                created_at: created,
                last_active_at: last,
            });
        }
        Model { version: self.version, sessions, panes: panes_out }
    }

    fn convert_layout(
        &mut self,
        node: &LayoutNode,
        listed: &mut HashSet<u64>,
        panes_out: &mut Vec<PaneInfo>,
    ) -> Option<Layout> {
        if let Some(bid) = &node.block_id {
            if bid.is_empty() {
                return None;
            }
            let pane = self.ids.num(bid);
            self.push_pane(bid, pane, listed, panes_out);
            return Some(Layout::Pane(pane));
        }
        let split = node.split.as_ref()?;
        let before = self.convert_layout(&split.before, listed, panes_out)?;
        let after = self.convert_layout(&split.after, listed, panes_out)?;
        let ratio = if split.ratio > 0.0 && split.ratio < 1.0 { split.ratio as f32 } else { 0.5 };
        let axis = match split.direction.as_str() {
            "vertical" => Axis::Vertical,
            _ => Axis::Horizontal,
        };
        Some(Layout::Split { axis, children: vec![(ratio, before), (1.0 - ratio, after)] })
    }

    fn push_pane(&mut self, rex_block: &str, pane: u64, listed: &mut HashSet<u64>, panes_out: &mut Vec<PaneInfo>) {
        if !listed.insert(pane) {
            return;
        }
        if let Some(meta) = self.blocks.get(rex_block) {
            let last_output_ms = meta.last_output.map(|t| t.elapsed().as_millis() as u64).unwrap_or(0);
            panes_out.push(PaneInfo {
                id: pane,
                name: if meta.label.is_empty() || meta.label == "shell" || meta.label == "terminal" {
                    None
                } else {
                    Some(meta.label.clone())
                },
                title: if !meta.title.is_empty() {
                    meta.title.clone()
                } else if !meta.program.is_empty() && meta.program != "terminal" {
                    meta.program.clone()
                } else if !meta.label.is_empty() && meta.label != "shell" {
                    meta.label.clone()
                } else {
                    "Terminal".into()
                },
                cwd: meta.cwd.clone(),
                program: meta.program.clone(),
                pid: meta.pid,
                cols: meta.cols,
                rows: meta.rows,
                exited: meta.exited,
                activity: meta.activity,
                activity_message: meta.activity_message.clone(),
                progress: meta.progress,
                bell: meta.bell,
                owner: None,
                last_output_ms,
                at_prompt: false,
            });
        }
    }

    async fn refresh_view(&mut self, session: &str) {
        match self.caller.call("session.view", json!({"session_id": session})).await {
            Ok(value) => {
                if let Ok(view) = serde_json::from_value::<View>(value) {
                    let block_set_before: HashSet<String> = self
                        .blocks
                        .iter()
                        .filter(|(_, b)| b.session == session)
                        .map(|(k, _)| k.clone())
                        .collect();
                    apply_view(&mut self.ids, &mut self.views, &mut self.last_view_rev, &mut self.blocks, session, view);
                    // Streams of blocks that left the view end.
                    let gone: Vec<String> =
                        block_set_before.into_iter().filter(|b| !self.blocks.contains_key(b)).collect();
                    for b in gone {
                        if let Some(s) = self.streams.remove(&b) {
                            s.abort.abort();
                        }
                        self.pumps.remove(&b);
                    }
                    self.last_active.insert(session.to_string(), unix_now());
                    self.emit_model();
                    self.seed_new_blocks();
                }
            }
            Err(e) => {
                if e.code == "session_not_found" {
                    self.remove_session(session);
                } else {
                    log::warn!("rex: session.view {session}: {e}");
                }
            }
        }
    }

    fn remove_session(&mut self, session: &str) {
        self.views.remove(session);
        self.last_view_rev.remove(session);
        self.attached.remove(session);
        self.order.retain(|s| s != session);
        let gone: Vec<String> =
            self.blocks.iter().filter(|(_, b)| b.session == session).map(|(k, _)| k.clone()).collect();
        for b in gone {
            self.blocks.remove(&b);
            if let Some(s) = self.streams.remove(&b) {
                s.abort.abort();
            }
            self.pumps.remove(&b);
        }
        self.emit_model();
    }

    fn seed_new_blocks(&mut self) {
        let todo: Vec<(String, String)> = self
            .blocks
            .iter()
            .filter(|(_, b)| !b.seeded)
            .map(|(k, b)| (k.clone(), b.session.clone()))
            .collect();
        for (block, session) in todo {
            if let Some(meta) = self.blocks.get_mut(&block) {
                meta.seeded = true;
            }
            let caller = self.caller.clone();
            let tx = self.wake_tx.clone();
            tokio::spawn(async move {
                let base = json!({"session_id": session, "block_id": block});
                let with_args = |args: Value| {
                    let mut b = base.clone();
                    b["args"] = args;
                    b
                };
                let title = caller
                    .call("com.superlogical.terminal.title", with_args(json!({})))
                    .await
                    .ok()
                    .and_then(|v| v.get("title").and_then(|t| t.as_str()).map(str::to_string));
                let pwd = caller
                    .call("com.superlogical.terminal.pwd", with_args(json!({})))
                    .await
                    .ok()
                    .and_then(|v| v.get("pwd").and_then(|t| t.as_str()).map(str::to_string));
                let size = caller.call("com.superlogical.terminal.size", with_args(json!({}))).await.ok();
                let cols = size.as_ref().and_then(|v| v.get("columns").and_then(|c| c.as_u64())).map(|c| c as u16);
                let rows = size.as_ref().and_then(|v| v.get("rows").and_then(|c| c.as_u64())).map(|c| c as u16);
                // What runs in front (program, cwd, pid), and what the
                // program last reported of itself (activity).
                let mut fg_name: Option<String> = None;
                let mut fg_cwd: Option<String> = None;
                let mut pid: Option<u32> = None;
                if let Ok(process) = caller.call("com.superlogical.terminal.process", with_args(json!({}))).await {
                    if let Some(fg) = process.get("foreground") {
                        fg_name = fg.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string);
                        fg_cwd = fg.get("cwd").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string);
                        pid = fg.get("pid").and_then(|v| v.as_u64()).map(|v| v as u32);
                    }
                }
                let mut statuses: Vec<(String, StatusRecord)> = Vec::new();
                let mut status_app: Option<String> = None;
                if let Ok(ps) = caller.call("com.superlogical.terminal.program_status", with_args(json!({}))).await {
                    if let Some(list) = ps.get("records").and_then(|v| v.as_array()) {
                        for r in list {
                            let id = r.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            let state = r.get("state").and_then(|v| v.as_str()).unwrap_or("idle").to_string();
                            let msg = r.get("msg").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string);
                            let progress = r.get("progress").and_then(|v| v.as_u64()).map(|v| v as u8);
                            if status_app.is_none() {
                                if let Some(app) = r.get("effective_app").or_else(|| r.get("app")).and_then(|v| v.as_str()) {
                                    if !app.is_empty() {
                                        status_app = Some(app.to_string());
                                    }
                                }
                            }
                            statuses.push((id, StatusRecord { state, message: msg, progress }));
                        }
                    }
                }
                let program = status_app.or(fg_name);
                let pwd = fg_cwd.or(pwd);
                let _ = tx.send(Wake::BlockInfo { block, title, pwd, cols, rows, program, pid, statuses });
            });
        }
    }

    async fn handle_client_msg(&mut self, msg: ClientMsg) {
        match msg {
            ClientMsg::Request { id, request } => {
                let reply = self.handle_request(&request).await;
                self.emit_msg(ServerMsg::Reply { id, reply });
            }
            ClientMsg::Attach { pane } => self.attach_pane(pane).await,
            ClientMsg::Detach { pane } => self.detach_pane(pane),
            ClientMsg::Input { pane, data } => self.input(pane, data),
            ClientMsg::Resize { pane, cols, rows } => self.resize(pane, cols, rows).await,
            ClientMsg::Ping { nonce } => self.emit_msg(ServerMsg::Pong { nonce }),
            _ => {}
        }
    }

    fn block_for_pane(&self, pane: u64) -> Option<(String, String)> {
        self.ids
            .rex(pane)
            .filter(|r| r.starts_with("block:"))
            .and_then(|b| self.blocks.get(b).map(|m| (m.session.clone(), b.to_string())))
            .or_else(|| {
                // Just-created panes may not have block state yet: ask the views.
                for (sid, view) in &self.views {
                    for w in &view.windows {
                        for layer in &w.layers {
                            for b in &layer.blocks {
                                if let Some(bid) = &b.block_id {
                                    if self.ids.by_rex.get(bid).copied() == Some(pane) {
                                        return Some((sid.clone(), bid.clone()));
                                    }
                                }
                            }
                        }
                    }
                }
                None
            })
    }

    async fn attach_pane(&mut self, pane: u64) {
        let Some((session, block)) = self.block_for_pane(pane) else {
            return;
        };
        if self.streams.contains_key(&block) {
            return;
        }
        if !self.attached.contains(&session) {
            match self.caller.call("session.attach", json!({"session_id": session})).await {
                Ok(res) => {
                    self.attached.insert(session.clone());
                    if let Some(view_val) = res.get("view") {
                        if let Ok(view) = serde_json::from_value::<View>(view_val.clone()) {
                            apply_view(&mut self.ids, &mut self.views, &mut self.last_view_rev, &mut self.blocks, &session, view);
                        }
                    }
                }
                Err(e) => {
                    log::warn!("rex: session.attach {session}: {e}");
                    return;
                }
            }
        }
        let ticket = match self
            .caller
            .call(
                "data.connect",
                json!({
                    "session_id": session,
                    "block_id": block,
                    "data_ref_id": "terminal",
                    "subprotocol": data::TERMINAL_SUBPROTOCOL,
                }),
            )
            .await
        {
            Ok(v) => v.get("ticket").and_then(|t| t.as_str()).unwrap_or("").to_string(),
            Err(e) => {
                log::warn!("rex: data.connect {block}: {e}");
                return;
            }
        };
        match data::open_terminal(&self.url, &ticket, &self.dial).await {
            Ok((nonce, mut rx)) => {
                let block_for_task = block.clone();
                let tx = self.data_tx.clone();
                let task = tokio::spawn(async move {
                    while let Some(msg) = rx.recv().await {
                        if tx.send((block_for_task.clone(), msg)).is_err() {
                            break;
                        }
                    }
                });
                self.streams.insert(
                    block.clone(),
                    DataStream { pane, abort: task.abort_handle(), terminal: TerminalStream::new(nonce) },
                );
                self.ensure_pump(&block, &session);
            }
            Err(e) => log::warn!("rex: open terminal stream {block}: {e}"),
        }
    }

    fn detach_pane(&mut self, pane: u64) {
        let Some((_, block)) = self.block_for_pane(pane) else { return };
        if let Some(s) = self.streams.remove(&block) {
            s.abort.abort();
        }
    }

    fn ensure_pump(&mut self, block: &str, session: &str) {
        if self.pumps.contains_key(block) {
            return;
        }
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let caller = self.caller.clone();
        let block = block.to_string();
        let key = block.clone();
        let session = session.to_string();
        tokio::spawn(async move {
            while let Some(data) = rx.recv().await {
                match caller
                    .call(
                        "com.superlogical.terminal.write",
                        json!({"session_id": session, "block_id": block, "args": {"data": data}}),
                    )
                    .await
                {
                    Ok(_) => {}
                    Err(e) => log::warn!("rex: terminal.write: {e}"),
                }
            }
        });
        self.pumps.insert(key, tx);
    }

    fn input(&mut self, pane: u64, data: Vec<u8>) {
        let Some((session, block)) = self.block_for_pane(pane) else { return };
        if data.is_empty() {
            return;
        }
        let text = String::from_utf8_lossy(&data).into_owned();
        // Feed one key at a time so ordering is kept per block: the pump
        // writes in the order chunks arrive.
        self.ensure_pump(&block, &session);
        if let Some(tx) = self.pumps.get(&block) {
            let _ = tx.send(text);
        }
    }

    async fn resize(&mut self, pane: u64, cols: u16, rows: u16) {
        let Some((session, block)) = self.block_for_pane(pane) else { return };
        if cols == 0 || rows == 0 {
            return;
        }
        if let Some(meta) = self.blocks.get_mut(&block) {
            meta.cols = cols;
            meta.rows = rows;
        }
        let caller = self.caller.clone();
        let block2 = block.clone();
        let session2 = session.clone();
        tokio::spawn(async move {
            // Own the block so the terminal takes our size, then resize it.
            let _ = caller
                .call("session.own_block", json!({"session_id": session2, "block_ids": [block2], "mode": "take"}))
                .await;
            match caller
                .call(
                    "com.superlogical.terminal.resize",
                    json!({"session_id": session2, "block_id": block2, "args": {"columns": cols, "rows": rows}}),
                )
                .await
            {
                Ok(_) => {}
                Err(e) => log::warn!("rex: terminal.resize: {e}"),
            }
        });
    }

    fn handle_data(&mut self, block: &str, msg: DataIn) {
        match msg {
            DataIn::Bytes(bytes) => {
                let (pane, outs) = {
                    let Some(stream) = self.streams.get_mut(block) else { return };
                    (stream.pane, stream.terminal.feed(&bytes))
                };
                let mut model_dirty = false;
                for out in outs {
                    match out {
                        StreamOut::Snapshot(data) => {
                            let (cols, rows) = self
                                .blocks
                                .get(block)
                                .map(|m| (m.cols, m.rows))
                                .unwrap_or((80, 24));
                            self.emit_msg(ServerMsg::Snapshot { pane, cols, rows, data });
                        }
                        StreamOut::Output(data) => {
                            if let Some(meta) = self.blocks.get_mut(block) {
                                meta.last_output = Some(Instant::now());
                            }
                            self.emit_msg(ServerMsg::Output { pane, data });
                        }
                        StreamOut::Resize { cols, rows, .. } => {
                            if let Some(meta) = self.blocks.get_mut(block) {
                                meta.cols = cols;
                                meta.rows = rows;
                            }
                            self.emit_msg(ServerMsg::Resized { pane, cols, rows });
                            model_dirty = true;
                        }
                        StreamOut::Theme(_) => {}
                        StreamOut::ChildExited { exit_code } => {
                            let changed = match self.blocks.get_mut(block) {
                                Some(meta) if meta.exited != Some(exit_code) => {
                                    meta.exited = Some(exit_code);
                                    true
                                }
                                _ => false,
                            };
                            if changed {
                                self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Exited { code: exit_code } });
                                model_dirty = true;
                            }
                        }
                    }
                }
                if model_dirty {
                    self.emit_model();
                }
            }
            DataIn::Closed(reason) => {
                let Some(stream) = self.streams.remove(block) else { return };
                let pane = stream.pane;
                stream.abort.abort();
                // A dropped stream is reopened unless the block itself is gone.
                if self.blocks.contains_key(block) {
                    log::info!("rex: stream for {block} closed ({reason:?}); reopening");
                    let tx = self.wake_tx.clone();
                    tokio::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(900)).await;
                        let _ = tx.send(Wake::Reopen(pane));
                    });
                }
            }
        }
    }

    async fn handle_wake(&mut self, wake: Wake) {
        match wake {
            Wake::BlockInfo { block, title, pwd, cols, rows, program, pid, statuses } => {
                let Some(meta) = self.blocks.get_mut(&block) else { return };
                let mut dirty = false;
                if let Some(t) = title {
                    if !t.is_empty() && meta.title != t {
                        meta.title = t;
                        dirty = true;
                    }
                }
                if let Some(p) = pwd {
                    let p = normalize_pwd(&p);
                    if !p.is_empty() && meta.cwd != p {
                        meta.cwd = p;
                        dirty = true;
                    }
                }
                if let Some(c) = cols {
                    if c > 0 && meta.cols != c {
                        meta.cols = c;
                        dirty = true;
                    }
                }
                if let Some(r) = rows {
                    if r > 0 && meta.rows != r {
                        meta.rows = r;
                        dirty = true;
                    }
                }
                if let Some(p) = program {
                    if !p.is_empty() && meta.program != p {
                        meta.program = p;
                        dirty = true;
                    }
                }
                if let Some(p) = pid {
                    if meta.pid != Some(p) {
                        meta.pid = Some(p);
                        dirty = true;
                    }
                }
                if !statuses.is_empty() {
                    for (id, rec) in statuses {
                        meta.statuses.insert(id, rec);
                    }
                    if let Some((activity, msg, progress)) = derive_activity(&meta.statuses) {
                        if meta.activity != activity || meta.activity_message != msg || meta.progress != progress {
                            meta.activity = activity;
                            meta.activity_message = msg;
                            meta.progress = progress;
                            dirty = true;
                        }
                    }
                }
                if dirty {
                    self.emit_model();
                }
            }
            Wake::Reopen(pane) => {
                // Only if a stream isn't already there and the block lives.
                if let Some((_, block)) = self.block_for_pane(pane) {
                    if !self.streams.contains_key(&block) && self.blocks.contains_key(&block) {
                        self.attach_pane(pane).await;
                    }
                }
            }
            Wake::RexCall { method, args, done } => {
                let caller = self.caller.clone();
                tokio::spawn(async move {
                    let result = caller.call(&method, args).await.map_err(|e| e.to_string());
                    let _ = done.send(result);
                });
            }
            Wake::Upload { pane, name, bytes, done } => {
                let Some((session, block)) = self.block_for_pane(pane) else {
                    let _ = done.send(Err("No such pane.".into()));
                    return;
                };
                let caller = self.caller.clone();
                let url = self.url.clone();
                let dial = self.dial.clone();
                tokio::spawn(async move {
                    let result = upload_task(&caller, &url, &dial, &session, &block, &name, &bytes).await;
                    let _ = done.send(result);
                });
            }
            Wake::Format { pane, done } => {
                let Some((session, block)) = self.block_for_pane(pane) else {
                    let _ = done.send(Err("No such pane.".into()));
                    return;
                };
                let caller = self.caller.clone();
                tokio::spawn(async move {
                    let res = caller
                        .call(
                            "com.superlogical.terminal.format",
                            json!({
                                "session_id": session,
                                "block_id": block,
                                "args": {"format": "text", "trim": true},
                            }),
                        )
                        .await;
                    let out = match res {
                        Ok(v) => Ok(v.get("content").and_then(|c| c.as_str()).unwrap_or("").to_string()),
                        Err(e) => Err(e.to_string()),
                    };
                    let _ = done.send(out);
                });
            }
        }
    }

    async fn handle_event(&mut self, payload: Value) {
        let ty = payload.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string();
        match ty.as_str() {
            "session_event" => {
                let inner = payload.get("payload").cloned().unwrap_or(Value::Null);
                let Some(session) = inner.get("session_id").and_then(|s| s.as_str()).map(str::to_string) else { return };
                let Some(event) = inner.get("event") else { return };
                let ety = event.get("type").and_then(|t| t.as_str()).unwrap_or("");
                match ety {
                    "session_view_changed" => {
                        let rev = event.pointer("/payload/revision").and_then(|v| v.as_u64()).unwrap_or(0);
                        let known = self.last_view_rev.get(&session).copied().unwrap_or(0);
                        if rev > known {
                            self.refresh_view(&session).await;
                        }
                    }
                    "block_event" => {
                        let p = event.get("payload").cloned().unwrap_or(Value::Null);
                        let block = p.get("block_id").and_then(|b| b.as_str()).unwrap_or("").to_string();
                        let name = p.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
                        let data = p.get("payload").cloned().unwrap_or(json!({}));
                        self.handle_block_event(&session, &block, &name, &data).await;
                    }
                    _ => {}
                }
            }
            "session_created" => {
                let s = payload.pointer("/payload/session").cloned().unwrap_or(Value::Null);
                let Some(sid) = s.get("session_id").and_then(|v| v.as_str()).map(str::to_string) else { return };
                if !self.order.contains(&sid) {
                    self.order.push(sid.clone());
                }
                let now = unix_now();
                self.created.entry(sid.clone()).or_insert(now);
                self.last_active.insert(sid.clone(), now);
                if !self.attached.contains(&sid) {
                    match self.caller.call("session.attach", json!({"session_id": sid})).await {
                        Ok(res) => {
                            self.attached.insert(sid.clone());
                            if let Some(view_val) = res.get("view") {
                                if let Ok(view) = serde_json::from_value::<View>(view_val.clone()) {
                                    apply_view(
                                        &mut self.ids,
                                        &mut self.views,
                                        &mut self.last_view_rev,
                                        &mut self.blocks,
                                        &sid,
                                        view,
                                    );
                                }
                            }
                        }
                        Err(e) => log::warn!("rex: session.attach {sid}: {e}"),
                    }
                }
                self.emit_model();
                self.seed_new_blocks();
            }
            "session_destroyed" => {
                let sid = payload.pointer("/payload/session_id").and_then(|s| s.as_str()).unwrap_or("").to_string();
                self.remove_session(&sid);
            }
            _ => {}
        }
    }

    async fn handle_block_event(&mut self, _session: &str, block: &str, name: &str, data: &Value) {
        let Some(pane) = self.blocks.get(block).map(|m| m.pane) else { return };
        let mut model_dirty = false;
        match name {
            "bell" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    meta.bell = true;
                    model_dirty = true;
                }
                self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Bell });
            }
            "desktop_notification" => {
                let title = data.get("title").and_then(|v| v.as_str()).unwrap_or("");
                let body = data.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string();
                self.emit_msg(ServerMsg::Event {
                    pane,
                    event: PaneEvent::Notify { title: if title.is_empty() { None } else { Some(title.to_string()) }, body },
                });
            }
            "clipboard_written" => {
                if let Some(text) = data.get("text").and_then(|v| v.as_str()) {
                    self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Clipboard { text: text.to_string() } });
                }
            }
            "child_exited" => {
                let code = data.get("exit_code").and_then(|v| v.as_i64()).unwrap_or(-1) as i32;
                let changed = match self.blocks.get_mut(block) {
                    Some(meta) if meta.exited != Some(code) => {
                        meta.exited = Some(code);
                        true
                    }
                    _ => false,
                };
                if changed {
                    self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Exited { code } });
                    model_dirty = true;
                }
            }
            "title_changed" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    let t = data.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    if meta.title != t {
                        meta.title = t;
                        model_dirty = true;
                    }
                }
            }
            "pwd_changed" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    let p = normalize_pwd(data.get("pwd").and_then(|v| v.as_str()).unwrap_or(""));
                    if !p.is_empty() && meta.cwd != p {
                        meta.cwd = p;
                        model_dirty = true;
                    }
                }
            }
            "program_status_changed" => {
                let id = data.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let record = data.get("record").cloned().unwrap_or(Value::Null);
                let state = record.get("state").and_then(|v| v.as_str()).unwrap_or("idle").to_string();
                let message = record
                    .get("msg")
                    .and_then(|v| v.as_str())
                    .or_else(|| record.get("title").and_then(|v| v.as_str()))
                    .map(str::to_string);
                let progress = record.get("progress").and_then(|v| v.as_u64()).map(|p| p as u8);
                let mut activity_event: Option<(Activity, Option<String>)> = None;
                if let Some(meta) = self.blocks.get_mut(block) {
                    meta.statuses.insert(id, StatusRecord { state, message, progress });
                    if let Some((activity, msg, progress)) = derive_activity(&meta.statuses) {
                        let changed = meta.activity != activity
                            || meta.activity_message != msg
                            || meta.progress != progress;
                        meta.activity = activity;
                        meta.activity_message = msg;
                        meta.progress = progress;
                        if changed {
                            model_dirty = true;
                            activity_event = Some((activity, meta.activity_message.clone()));
                        }
                    }
                }
                if let Some((activity, message)) = activity_event {
                    self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Activity { activity, message } });
                }
            }
            "program_status_removed" => {
                let ids: Vec<String> = data
                    .get("ids")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                let mut activity_event: Option<(Activity, Option<String>)> = None;
                if let Some(meta) = self.blocks.get_mut(block) {
                    for id in ids {
                        meta.statuses.remove(&id);
                    }
                    if let Some((activity, msg, progress)) = derive_activity(&meta.statuses) {
                        let changed =
                            meta.activity != activity || meta.activity_message != msg || meta.progress != progress;
                        meta.activity = activity;
                        meta.activity_message = msg;
                        meta.progress = progress;
                        if changed {
                            model_dirty = true;
                            activity_event = Some((activity, meta.activity_message.clone()));
                        }
                    }
                }
                if let Some((activity, message)) = activity_event {
                    self.emit_msg(ServerMsg::Event { pane, event: PaneEvent::Activity { activity, message } });
                }
            }
            "progress_report" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    let state = data.get("state").and_then(|v| v.as_str()).unwrap_or("remove");
                    let progress = if state == "set" {
                        data.get("progress").and_then(|v| v.as_u64()).map(|p| p as u8)
                    } else {
                        None
                    };
                    if meta.progress != progress {
                        meta.progress = progress;
                        model_dirty = true;
                    }
                }
            }
            "size_changed" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    let cols = data.get("columns").and_then(|v| v.as_u64()).map(|v| v as u16).unwrap_or(meta.cols);
                    let rows = data.get("rows").and_then(|v| v.as_u64()).map(|v| v as u16).unwrap_or(meta.rows);
                    if cols > 0 && rows > 0 && (meta.cols != cols || meta.rows != rows) {
                        meta.cols = cols;
                        meta.rows = rows;
                        model_dirty = true;
                    }
                }
            }
            "process_changed" => {
                if let Some(meta) = self.blocks.get_mut(block) {
                    if let Some(fg) = data.get("foreground") {
                        let name = fg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let pid = fg.get("pid").and_then(|v| v.as_u64()).map(|v| v as u32);
                        if meta.statuses.is_empty() && !name.is_empty() && meta.program != name {
                            meta.program = name;
                            model_dirty = true;
                        }
                        let cwd = fg.get("cwd").and_then(|v| v.as_str()).map(normalize_pwd).unwrap_or_default();
                        if !cwd.is_empty() && meta.cwd != cwd {
                            meta.cwd = cwd;
                            model_dirty = true;
                        }
                        if pid.is_some() && meta.pid != pid {
                            meta.pid = pid;
                            model_dirty = true;
                        }
                    }
                }
            }
            _ => {}
        }
        if model_dirty {
            self.emit_model();
        }
    }

    async fn handle_request(&mut self, request: &Request) -> Reply {
        match request {
            Request::ServerInfo => Reply::ServerInfo(self.info.clone()),
            Request::CreateSession { name, cwd, command: _ } => {
                let layout = shell_layout(cwd.clone());
                let mut args = json!({ "initial_windows": [{"layout": layout}] });
                if let Some(n) = name {
                    if !n.is_empty() {
                        args["label"] = json!(n);
                    }
                }
                match self.caller.call("session.create", args).await {
                    Ok(res) => {
                        let sid = res.get("session_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let window_id = res
                            .pointer("/initial_windows/0/window_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let block_id = res
                            .pointer("/initial_windows/0/block_ids/0")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if !self.order.contains(&sid) {
                            self.order.push(sid.clone());
                        }
                        let now = unix_now();
                        self.created.entry(sid.clone()).or_insert(now);
                        self.last_active.insert(sid.clone(), now);
                        if !sid.is_empty() && !self.attached.contains(&sid) {
                            if let Ok(res) = self.caller.call("session.attach", json!({"session_id": sid})).await {
                                self.attached.insert(sid.clone());
                                if let Some(view_val) = res.get("view") {
                                    if let Ok(view) = serde_json::from_value::<View>(view_val.clone()) {
                                        apply_view(
                                            &mut self.ids,
                                            &mut self.views,
                                            &mut self.last_view_rev,
                                            &mut self.blocks,
                                            &sid,
                                            view,
                                        );
                                    }
                                }
                            }
                        }
                        let s_num = self.ids.num(&sid);
                        let t_num = self.ids.num(&window_id);
                        let p_num = self.ids.num(&block_id);
                        self.emit_model();
                        self.seed_new_blocks();
                        Reply::Session(s_num, t_num, p_num)
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::RenameSession { session, name } => {
                let Some(sid) = self.ids.rex(*session).map(str::to_string) else {
                    return Reply::Error("No such session.".into());
                };
                match self.caller.call("session.set_label", json!({"session_id": sid, "label": name})).await {
                    Ok(_) => Reply::Ok,
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::CloseSession { session } => {
                let Some(sid) = self.ids.rex(*session).map(str::to_string) else {
                    return Reply::Error("No such session.".into());
                };
                match self.caller.call("session.destroy", json!({"session_id": sid, "undoable": true})).await {
                    Ok(_) => {
                        self.remove_session(&sid);
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::NewTab { session, cwd, after: _, command: _ } => {
                let Some(sid) = self.ids.rex(*session).map(str::to_string) else {
                    return Reply::Error("No such session.".into());
                };
                let args = json!({ "session_id": sid, "layout": shell_layout(cwd.clone()) });
                match self.caller.call("session.new_window", args).await {
                    Ok(res) => {
                        let window_id = res.get("window_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let block_id = res
                            .pointer("/block_ids/0")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let t_num = self.ids.num(&window_id);
                        let p_num = self.ids.num(&block_id);
                        self.refresh_view(&sid).await;
                        Reply::Tab(t_num, p_num)
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::CloseTab { tab } => {
                let Some(window_id) = self.ids.rex(*tab).filter(|w| w.starts_with("window:")).map(str::to_string) else {
                    return Reply::Error("No such tab.".into());
                };
                let Some(sid) = self.session_of_window(&window_id) else {
                    return Reply::Error("No such tab.".into());
                };
                match self.caller.call("session.close_window", json!({"session_id": sid, "window_id": window_id, "undoable": true})).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::RenameTab { tab, name } => {
                let Some(window_id) = self.ids.rex(*tab).filter(|w| w.starts_with("window:")).map(str::to_string) else {
                    return Reply::Error("No such tab.".into());
                };
                let Some(sid) = self.session_of_window(&window_id) else {
                    return Reply::Error("No such tab.".into());
                };
                let label = name.clone().unwrap_or_default();
                match self
                    .caller
                    .call("session.set_window_label", json!({"session_id": sid, "window_id": window_id, "label": label}))
                    .await
                {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::SelectTab { tab } => {
                let Some(window_id) = self.ids.rex(*tab).filter(|w| w.starts_with("window:")).map(str::to_string) else {
                    return Reply::Error("No such tab.".into());
                };
                let Some(sid) = self.session_of_window(&window_id) else {
                    return Reply::Error("No such tab.".into());
                };
                match self.caller.call("session.focus_window", json!({"session_id": sid, "window_id": window_id})).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::Split { pane, direction, share, cwd } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                let (dir, side) = match direction {
                    SplitDirection::Right | SplitDirection::Auto => ("horizontal", "after"),
                    SplitDirection::Left => ("horizontal", "before"),
                    SplitDirection::Down => ("vertical", "after"),
                    SplitDirection::Up => ("vertical", "before"),
                };
                let mut args = json!({
                    "session_id": sid,
                    "anchor_id": block,
                    "direction": dir,
                    "side": side,
                    "layout": shell_layout(cwd.clone()),
                    "focus": true,
                });
                if let Some(s) = share {
                    if *s > 0.0 && *s < 1.0 {
                        args["ratio"] = json!(s);
                    }
                }
                match self.caller.call("session.new_split", args).await {
                    Ok(res) => {
                        let block_id = res
                            .pointer("/block_ids/0")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let p_num = self.ids.num(&block_id);
                        self.refresh_view(&sid).await;
                        Reply::Pane(p_num)
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::ClosePane { pane } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                match self.caller.call("block.close", json!({"session_id": sid, "block_id": block, "undoable": true})).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::FocusPane { pane } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                match self.caller.call("session.focus_block", json!({"session_id": sid, "block_id": block})).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::FocusDirection { pane, direction } => {
                let Some((sid, _)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                let dir = match direction {
                    Direction::Left => "left",
                    Direction::Right => "right",
                    Direction::Up => "up",
                    Direction::Down => "down",
                };
                match self.caller.call("session.focus_direction", json!({"session_id": sid, "direction": dir})).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::Zoom { pane, zoom } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                let mut args = json!({"session_id": sid, "block_id": block});
                if let Some(z) = zoom {
                    args["zoom"] = json!(z);
                } else {
                    // Rex toggles without `zoom`; Nex asks for the state it wants.
                    let current_zoomed = self.is_zoomed(*pane);
                    args["zoom"] = json!(!current_zoomed);
                }
                match self.caller.call("session.zoom_block", args).await {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::SwapPanes { a, b } => {
                let Some((sid, block)) = self.block_for_pane(*a) else {
                    return Reply::Error("No such pane.".into());
                };
                let Some((_, other)) = self.block_for_pane(*b) else {
                    return Reply::Error("No such pane.".into());
                };
                match self
                    .caller
                    .call("session.swap_blocks", json!({"session_id": sid, "block_id": block, "other_block_id": other}))
                    .await
                {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::RenamePane { pane, name } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                let label = name.clone().unwrap_or_default();
                match self
                    .caller
                    .call("session.set_block_label", json!({"session_id": sid, "block_id": block, "label": label}))
                    .await
                {
                    Ok(_) => {
                        self.refresh_view(&sid).await;
                        Reply::Ok
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::MarkSeen { pane } => {
                let Some((_, block)) = self.block_for_pane(*pane) else { return Reply::Ok };
                let mut dirty = false;
                if let Some(meta) = self.blocks.get_mut(&block) {
                    if meta.bell {
                        meta.bell = false;
                        dirty = true;
                    }
                    if meta.activity == Activity::Done {
                        meta.activity = Activity::Idle;
                        meta.activity_message = None;
                        dirty = true;
                    }
                }
                if dirty {
                    self.emit_model();
                }
                Reply::Ok
            }
            Request::ClearScrollback { pane, screen: _ } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                match self
                    .caller
                    .call("com.superlogical.terminal.clear", json!({"session_id": sid, "block_id": block, "args": {}}))
                    .await
                {
                    Ok(_) => Reply::Ok,
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            Request::ListDir { pane, path } => {
                let Some((sid, block)) = self.block_for_pane(*pane) else {
                    return Reply::Error("No such pane.".into());
                };
                let p = path.clone().unwrap_or_default();
                match self
                    .caller
                    .call(
                        "com.superlogical.terminal.list_dir",
                        json!({"session_id": sid, "block_id": block, "args": {"path": p, "files": true}}),
                    )
                    .await
                {
                    Ok(res) => {
                        let entries: Vec<DirEntry> = res
                            .get("entries")
                            .and_then(|v| v.as_array())
                            .map(|a| {
                                a.iter()
                                    .filter_map(|e| {
                                        let name = e.get("name")?.as_str()?.to_string();
                                        let is_dir = !(e.get("file").and_then(|v| v.as_bool()).unwrap_or(false));
                                        Some(DirEntry { name, is_dir, size: 0 })
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        let path = res.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        Reply::Dir(DirListing { path, entries })
                    }
                    Err(e) => Reply::Error(e.to_string()),
                }
            }
            _ => Reply::Error("That action isn't supported on a Rex server.".into()),
        }
    }

    fn session_of_window(&self, window: &str) -> Option<String> {
        for (sid, view) in &self.views {
            if view.windows.iter().any(|w| w.window_id == window) {
                return Some(sid.clone());
            }
        }
        None
    }

    fn is_zoomed(&self, pane: u64) -> bool {
        let Some((sid, _)) = self.block_for_pane(pane) else { return false };
        let Some(view) = self.views.get(&sid) else { return false };
        view.windows.iter().any(|w| {
            w.tiled_zoomed_block_id
                .as_deref()
                .or(w.zoomed_block_id.as_deref())
                .map(|b| self.ids.by_rex.get(b).copied() == Some(pane))
                .unwrap_or(false)
        })
    }
}

fn shell_layout(cwd: Option<String>) -> Value {
    match cwd.filter(|c| !c.is_empty()) {
        Some(cwd) => json!({"block": {"flavor": SHELL_FLAVOR, "options": {"cwd": cwd}}}),
        None => json!({"block": {"flavor": SHELL_FLAVOR}}),
    }
}

/// Highest-priority status record: error, then blocked, then working, then done.
fn derive_activity(records: &HashMap<String, StatusRecord>) -> Option<(Activity, Option<String>, Option<u8>)> {
    fn rank(state: &str) -> u8 {
        match state {
            "error" => 4,
            "blocked" => 3,
            "working" => 2,
            "done" => 1,
            _ => 0,
        }
    }
    let mut best: Option<(&StatusRecord, u8)> = None;
    for r in records.values() {
        let rk = rank(&r.state);
        if rk == 0 {
            continue;
        }
        if best.map(|(_, b)| rk > b).unwrap_or(true) {
            best = Some((r, rk));
        }
    }
    if let Some((r, _)) = best {
        let activity = match r.state.as_str() {
            "error" => Activity::Error,
            "blocked" => Activity::Blocked,
            "working" => Activity::Working,
            "done" => Activity::Done,
            _ => Activity::Idle,
        };
        return Some((activity, r.message.clone(), r.progress));
    }
    Some((Activity::Idle, None, None))
}

fn normalize_pwd(pwd: &str) -> String {
    if let Some(rest) = pwd.strip_prefix("file://") {
        // file://host/path or file:///path
        if let Some(idx) = rest.find('/') {
            let path = &rest[idx..];
            return percent_decode(path);
        }
        return String::new();
    }
    pwd.to_string()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Seconds since the epoch from an RFC 3339 timestamp such as
/// `2026-12-05T08:11:15.51585Z`.
fn parse_rfc3339(s: &str) -> u64 {
    let b = s.as_bytes();
    if b.len() < 19 {
        return 0;
    }
    let num = |r: std::ops::Range<usize>| -> i64 { s.get(r).and_then(|x| x.parse().ok()).unwrap_or(0) };
    let (y, m, d) = (num(0..4), num(5..7), num(8..10));
    let (hh, mm, ss) = (num(11..13), num(14..16), num(17..19));
    if y < 1970 || !(1..=12).contains(&m) || !(1..=12).contains(&hh) {
        return 0;
    }
    // Days from civil (Howard Hinnant's algorithm).
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + hh * 3600 + mm * 60 + ss;
    if secs < 0 { 0 } else { secs as u64 }
}
