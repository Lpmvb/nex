//! A Tailscale node inside the app, for Android: `geiserx_tailscale`'s
//! tsnet facade joins the user's tailnet from this process (a userspace
//! netstack, no system VPN), and connections to a tailnet address
//! (100.64.0.0/10) are sent through it.
//!
//! A worker thread owns the runtime the node runs in; the engine thread
//! only reads the status and asks for a local forwarding address.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tailscale::tsnet::{Error as TsError, Server as TsServer};
use tokio::sync::{mpsc, oneshot};
use tokio::task::AbortHandle;

/// What TSX sees of the node: `{ state, ip, loginUrl, error, hostname, peers }`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// `stopped`, `starting`, `needsLogin`, `running` or `error`.
    pub state: String,
    /// This device's tailnet address once running.
    pub ip: Option<String>,
    /// Where the user signs in when the node waits for authorization.
    pub login_url: Option<String>,
    pub error: Option<String>,
    pub hostname: Option<String>,
    /// The other devices on the tailnet: `{ name, ip, exitNode }`.
    pub peers: Vec<Peer>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub name: String,
    pub ip: String,
    pub exit_node: bool,
}

enum Cmd {
    Start { dir: PathBuf, hostname: String, auth_key: String, reply: Option<oneshot::Sender<()>> },
    Stop,
    Bridge { target: String, reply: SyncSender<Result<SocketAddr, String>> },
}

static STATUS: OnceLock<Mutex<Status>> = OnceLock::new();
static CMD: OnceLock<Mutex<Option<mpsc::UnboundedSender<Cmd>>>> = OnceLock::new();

fn status_cell() -> &'static Mutex<Status> {
    STATUS.get_or_init(|| Mutex::new(Status { state: "stopped".into(), ..Status::default() }))
}

fn status() -> Status {
    status_cell().lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn set_status(f: impl FnOnce(&mut Status)) {
    let mut s = status_cell().lock().unwrap_or_else(|e| e.into_inner());
    f(&mut s);
}

/// Sends `cmd` to the worker, starting it on first use.
fn send(cmd: Cmd) -> bool {
    let cell = CMD.get_or_init(|| Mutex::new(None));
    let mut slot = cell.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        let (tx, rx) = mpsc::unbounded_channel();
        if std::thread::Builder::new().name("tailscale".into()).spawn(move || run(rx)).is_ok() {
            *slot = Some(tx);
        }
    }
    slot.as_ref().is_some_and(|tx| tx.send(cmd).is_ok())
}

fn run(mut rx: mpsc::UnboundedReceiver<Cmd>) {
    // The crate refuses to run until its preview status is acknowledged.
    // SAFETY: set once, before any node is built, while the worker starts.
    #[allow(unused_unsafe)]
    unsafe {
        std::env::set_var("TS_RS_EXPERIMENT", "this_is_unstable_software");
    }
    let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() {
        Ok(rt) => rt,
        Err(e) => {
            set_status(|s| {
                s.state = "error".into();
                s.error = Some(format!("runtime: {e}"));
            });
            return;
        }
    };
    rt.block_on(async move {
        let mut worker = Worker::default();
        while let Some(cmd) = rx.recv().await {
            match cmd {
                Cmd::Start { dir, hostname, auth_key, reply } => {
                    worker.start(dir, hostname, auth_key).await;
                    if let Some(reply) = reply {
                        let _ = reply.send(());
                    }
                }
                Cmd::Stop => worker.stop().await,
                Cmd::Bridge { target, reply } => {
                    let result = worker.bridge(target).await;
                    let _ = reply.send(result);
                }
            }
        }
    });
}

#[derive(Default)]
struct Worker {
    server: Option<Arc<TsServer>>,
    tasks: Vec<AbortHandle>,
    /// The local `127.0.0.1` listener forwarding to a tailnet `host:port`.
    bridges: HashMap<String, SocketAddr>,
}

impl Worker {
    async fn start(&mut self, dir: PathBuf, hostname: String, auth_key: String) {
        self.stop().await;
        set_status(|s| {
            *s = Status { state: "starting".into(), hostname: Some(hostname.clone()), ..Status::default() };
        });
        if let Err(e) = tokio::fs::create_dir_all(&dir).await {
            set_status(|s| {
                s.state = "error".into();
                s.error = Some(format!("tailscale state folder: {e}"));
            });
            return;
        }
        let mut server = TsServer::new();
        server.hostname = Some(hostname);
        server.dir = Some(dir);
        if !auth_key.is_empty() {
            server.auth_key = Some(auth_key);
        }
        let srv = Arc::new(server);
        let task = tokio::spawn(supervise(srv.clone()));
        self.tasks.push(task.abort_handle());
        self.server = Some(srv);
    }

    async fn bridge(&mut self, target: String) -> Result<SocketAddr, String> {
        if let Some(addr) = self.bridges.get(&target) {
            return Ok(*addr);
        }
        let Some(srv) = self.server.clone() else {
            return Err("Tailscale is not running.".into());
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        self.bridges.insert(target.clone(), addr);
        let task = tokio::spawn(async move {
            loop {
                let Ok((mut local, _)) = listener.accept().await else {
                    break;
                };
                let srv = srv.clone();
                let target = target.clone();
                tokio::spawn(async move {
                    let dial = tokio::time::timeout(Duration::from_secs(10), srv.dial_tcp(&target)).await;
                    match dial {
                        Ok(Ok(mut remote)) => {
                            set_status(|s| s.error = None);
                            let _ = tokio::io::copy_bidirectional(&mut local, &mut remote).await;
                        }
                        Ok(Err(e)) => {
                            let message = format!("Tailscale could not reach {target}: {e}");
                            log::warn!("{message}");
                            set_status(|s| s.error = Some(message));
                        }
                        Err(_) => {
                            let message = format!("Tailscale timed out reaching {target}");
                            log::warn!("{message}");
                            set_status(|s| s.error = Some(message));
                        }
                    }
                });
            }
        });
        self.tasks.push(task.abort_handle());
        Ok(addr)
    }

    async fn stop(&mut self) {
        for task in self.tasks.drain(..) {
            task.abort();
        }
        self.bridges.clear();
        if let Some(mut srv) = self.server.take() {
            // `close` takes the server by value: wait for the aborted supervisor
            // task to let its handle go, then shut the node down gracefully.
            for _ in 0..20 {
                match Arc::try_unwrap(srv) {
                    Ok(server) => {
                        let _ = server.close(Some(Duration::from_secs(1))).await;
                        break;
                    }
                    Err(arc) => {
                        srv = arc;
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        }
        set_status(|s| {
            let hostname = s.hostname.take();
            *s = Status { state: "stopped".into(), hostname, ..Status::default() };
        });
    }
}

/// Waits for the node to come up (showing a login URL when the user has to
/// sign in, retrying while control is unreachable), then keeps the tailnet
/// peers fresh.
async fn supervise(srv: Arc<TsServer>) {
    loop {
        match srv.up(Some(Duration::from_secs(4))).await {
            Ok(_) => break,
            Err(TsError::Registration(tailscale::RegistrationError::NeedsLogin(url))) => {
                set_status(|s| {
                    s.state = "needsLogin".into();
                    s.login_url = Some(url.to_string());
                    s.error = None;
                });
            }
            Err(TsError::Registration(err)) if !err.is_permanent() => {
                // Transient: control unreachable, slow, node removed. Keep trying.
                let message = err.to_string();
                set_status(|s| {
                    if s.state != "needsLogin" {
                        s.error = Some(message);
                    }
                });
            }
            Err(e) => {
                set_status(|s| {
                    s.state = "error".into();
                    s.error = Some(e.to_string());
                });
                return;
            }
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    let ip = srv.tailscale_ips().await.ok().map(|(v4, _)| v4.to_string());
    set_status(|s| {
        s.state = "running".into();
        s.ip = ip;
        s.login_url = None;
        s.error = None;
    });
    loop {
        if let Ok(dev) = srv.device().await {
            if let Ok(st) = dev.status().await {
                let peers: Vec<Peer> = st
                    .peers
                    .iter()
                    .filter_map(|p| match p.ipv4 {
                        IpAddr::V4(v4) => {
                            Some(Peer { name: p.display_name.clone(), ip: v4.to_string(), exit_node: p.is_exit_node })
                        }
                        IpAddr::V6(_) => None,
                    })
                    .collect();
                set_status(|s| s.peers = peers);
            }
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

/// Starts (or restarts) the node: `dir` keeps its keys, `hostname` names the
/// device on the tailnet, `auth_key` may be empty (the user then signs in at
/// the login URL).
pub fn start(dir: PathBuf, hostname: String, auth_key: String) -> Result<(), String> {
    let hostname = if hostname.trim().is_empty() { "nex-android".to_string() } else { hostname.trim().to_string() };
    send(Cmd::Start { dir, hostname, auth_key: auth_key.trim().to_string(), reply: None })
        .then_some(())
        .ok_or_else(|| "Could not start the Tailscale worker.".into())
}

pub fn stop() {
    let _ = send(Cmd::Stop);
}

pub fn status_json() -> String {
    serde_json::to_string(&status()).unwrap_or_else(|_| "{}".into())
}

/// Whether `host` is on the tailnet: a tailnet IPv4 address (100.64.0.0/10)
/// or a MagicDNS name (`…ts.net`).
fn needs_tailscale(host: &str) -> bool {
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        let o = ip.octets();
        return o[0] == 100 && (o[1] & 0xc0) == 64;
    }
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    h.ends_with(".ts.net")
}

/// A tailnet device's address from the known tailnet peers: `host` is a
/// MagicDNS name (`moon-rex.tail7ba961.ts.net`) or its short name.
fn resolve_tailnet_host(host: &str) -> Option<String> {
    let s = status();
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    let short = h.split('.').next().unwrap_or("");
    for p in &s.peers {
        let pn = p.name.trim_end_matches('.').to_ascii_lowercase();
        if pn == h || pn.split('.').next() == Some(short) {
            return Some(p.ip.clone());
        }
    }
    None
}

/// A local `127.0.0.1` forwarding port to `host:port` when the node can carry
/// it (it runs and the host is on the tailnet), else `None`.
pub fn route_host(host: &str, port: u16) -> Option<String> {
    if !needs_tailscale(host) || status().state != "running" {
        return None;
    }
    // Names resolve against the tailnet's peers; the node dials addresses.
    let target_host = if host.parse::<Ipv4Addr>().is_ok() {
        host.to_string()
    } else {
        resolve_tailnet_host(host)?
    };
    let target = format!("{target_host}:{port}");
    let (tx, rx) = sync_channel(1);
    if !send(Cmd::Bridge { target, reply: tx }) {
        return None;
    }
    match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(local)) => Some(local.to_string()),
        _ => None,
    }
}

/// The address `Connection::connect` should dial for `address`: the local
/// forwarding port when the node runs and `address` is on the tailnet, else
/// `address` as given.
pub fn route(address: &str) -> String {
    let Some((host, port)) = address.rsplit_once(':') else {
        return address.to_owned();
    };
    let Ok(port) = port.parse::<u16>() else {
        return address.to_owned();
    };
    route_host(host.trim_matches(|c| c == '[' || c == ']'), port).unwrap_or_else(|| address.to_owned())
}

#[cfg(test)]
mod tests {
    use super::needs_tailscale;

    #[test]
    fn tailnet_hosts_are_cgnat_or_magicdns() {
        assert!(needs_tailscale("100.92.152.27"));
        assert!(needs_tailscale("100.64.0.1"));
        assert!(needs_tailscale("moon-rex.tail7ba961.ts.net"));
        assert!(!needs_tailscale("100.128.0.1"));
        assert!(!needs_tailscale("192.168.1.5"));
        assert!(!needs_tailscale("example.com"));
        assert!(!needs_tailscale("10.0.2.2"));
    }
}
