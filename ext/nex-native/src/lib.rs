//! Rex NSH's native side, imported from `nex-native`:
//!
//! - [`Rex`]: the connection to the Rex server: its model and status as
//!   signals, requests, and the terminals' events;
//! - [`NexTerminal`]: one pane's terminal view.
//!
//! The server, the protocol and the emulation are `nex-core`'s, shared
//! with `nexd`.

mod app_icon;
mod children;
mod draw;
mod keys;
mod paint;
mod stats;
mod store;
mod superkeys;
mod terminal;
#[cfg(target_os = "android")]
mod rex_host;
#[cfg(target_os = "android")]
mod tailscale;

use nsh_core::JsonValue;
use nsh_core::prelude::*;
use nex_core::proto::Request;

pub use terminal::{NexTerminal, NexTerminalApi, NexTerminalEvent, NexTerminalProps};

/// What the nshm exports to TSX.
#[native_module("nex-native")]
fn native(registry: &mut Registry) {
    registry.register::<NexTerminal>().module::<Nex>().module::<stats::Diagnostics>();
}

/// The connection to the Rex server that owns this app's sessions.
#[module]
pub struct Nex;

#[module]
impl Nex {
    /// Connects to the local Rex server, starting one when none runs (a
    /// detached `nexd` when installed, so programs outlive the app; else
    /// one inside the app). Resolves once connected or failed; a dropped
    /// connection reconnects by itself.
    pub async fn connect() {
        let s = store::store();
        s.connect().await;
    }

    /// Connects to the server `address` and `token` name (another machine's),
    /// keeping them for reconnects. Replaces any connection there was.
    pub async fn connect_remote(address: String, token: String) {
        let s = store::store();
        s.connect_remote(address, token).await;
    }

    /// Connects to a Rex server at `url` (Android only), such as
    /// `https://moon-rex.tail7ba961.ts.net`: its sessions, windows and
    /// blocks show as this app's sessions, tabs and panes. A Rex server has
    /// no token; it admits callers by the network they come from (this app's
    /// Tailscale node).
    pub async fn connect_rex(url: String) {
        #[cfg(target_os = "android")]
        store::store().connect_rex(url).await;
        #[cfg(not(target_os = "android"))]
        let _ = url;
    }

    /// Calls any Rex API method on the connected Rex server (Android
    /// only): for example `client.undo_close` or `com.superlogical.terminal.format`.
    pub async fn rex_call(method: String, args: JsonValue) -> Result<JsonValue, String> {
        store::store().rex_call(method, args).await
    }

    /// The screen and scrollback of `pane`'s terminal as plain text (Android
    /// only), for previews.
    pub async fn rex_format(pane: f64) -> Result<String, String> {
        store::store().rex_format(pane as u64).await
    }

    /// Uploads a file (base64) to `pane`'s terminal on the Rex server
    /// (Android only); the terminal types the file's path once it arrives.
    pub async fn rex_upload(pane: f64, name: String, data: String) -> Result<(), String> {
        store::store().rex_upload(pane as u64, name, data).await
    }

    /// Ends the connection and stops reconnecting.
    pub fn disconnect() {
        let s = store::store();
        s.disconnect();
    }

    /// The server's model: sessions, their tabs and layouts, and panes
    /// (`null` until connected). Changes whenever the server's does.
    pub fn model(_cx: &mut ModuleCx) -> Signal<JsonValue> {
        store::store().model
    }

    /// The connection's state: `{ state, message, origin, address,
    /// clientId, server, generation }`.
    pub fn status(_cx: &mut ModuleCx) -> Memo<JsonValue> {
        let s = store::store();
        computed(move || serde_json::to_value(s.status.get()).unwrap_or(JsonValue::Null))
    }

    /// Sends a request (the protocol's `Request`, as JSON: `{ "NewTab": {
    /// "session": 1, "cwd": null, "after": null, "command": null } }`);
    /// resolves with its reply (`"Ok"`, `{ "Tab": [tab, pane] }`, ...).
    /// A request the server refuses rejects with its reason.
    pub async fn request(request: JsonValue) -> Result<JsonValue, String> {
        let request: Request = serde_json::from_value(request).map_err(|e| format!("not a request: {e}"))?;
        let s = store::store();
        match s.request(request).await {
            nex_core::proto::Reply::Error(e) => Err(e),
            reply => Ok(serde_json::to_value(reply).unwrap_or(JsonValue::Null)),
        }
    }

    /// Calls `listener` with each terminal event: `{ type: "bell" |
    /// "notify" | "activity" | "clipboard" | "exited", pane, ... }`.
    pub fn on_event(#[args(event)] listener: Callback<JsonValue>, _cx: &mut ModuleCx) -> Stop {
        let s = store::store();
        let id = s.add_listener(listener);
        Stop::new(move || store::store().remove_listener(id))
    }

    /// Sends `text` to `pane`'s program as typed (a command palette's
    /// `cd <path>`, a script's keys).
    pub fn send_text(pane: f64, text: String) {
        store::store_if_ready(|s| s.input(pane as u64, text.into_bytes()));
    }

    /// Whether the process `pid` (a pane's shell) has programs running under
    /// it, in front or in the background.
    pub fn has_children(pid: f64) -> bool {
        children::has_children(pid as u32)
    }

    /// Takes the Super (Windows key) shortcuts in `keystrokes`
    /// (`["super+enter", "super+shift+left"]`) on Windows while a window of
    /// the app is in front, before the shell does, and calls `listener` with
    /// the keystroke as given at each press. Later calls replace the list;
    /// the returned function stops it. Elsewhere it takes nothing (the
    /// keymap's bindings reach the app there).
    pub fn capture_super_keys(keystrokes: JsonValue, #[args(keystroke)] listener: Callback<String>, _cx: &mut ModuleCx) -> Stop {
        let keys: Vec<String> = serde_json::from_value(keystrokes).unwrap_or_default();
        superkeys::set_taken(&keys);
        #[cfg(windows)]
        {
            use futures_util::StreamExt;
            let (tx, mut rx) = futures_channel::mpsc::unbounded::<String>();
            superkeys::start(tx);
            spawn(async move {
                while let Some(k) = rx.next().await {
                    listener.post(k);
                }
            });
        }
        #[cfg(not(windows))]
        let _ = listener;
        Stop::new(|| superkeys::set_taken(&[]))
    }

    /// Makes `png` the app's icon while it runs: every open window's on
    /// Windows (call again as a window opens), the Dock's on macOS; nothing
    /// elsewhere. Rejects when it isn't a PNG or no window took it.
    pub async fn set_app_icon(png: Vec<u8>) -> Result<(), String> {
        run_on_main_thread(move || app_icon::set(&png)).await.map_err(|e| format!("{e:?}"))?
    }

    /// Demo mode's scene player (`nex-demo`): `NEX_DEMO`'s path, or null
    /// outside demo mode (scripts/demo.sh and demo.ps1 set it).
    pub fn demo() -> Option<String> {
        std::env::var("NEX_DEMO").ok().filter(|p| !p.is_empty())
    }

    /// This build's version.
    pub fn version() -> String {
        env!("CARGO_PKG_VERSION").to_owned()
    }

    /// Where `nexd` was found, or null when the app runs its own server.
    pub fn server_binary() -> Option<String> {
        nex_core::client::find_server_binary().map(|p| p.to_string_lossy().into_owned())
    }

    /// The shells installed here, as JSON: `[{ id, name, command }]`.
    pub fn shells() -> String {
        serde_json::to_string(&nex_core::server::available_shells()).unwrap_or_else(|_| "[]".into())
    }

    /// The machine's name.
    pub fn host_name() -> String {
        std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "localhost".into())
    }

    /// Starts this app's own Tailscale node (Android only): `hostname` names
    /// this device on the tailnet; `auth_key` may be empty, in which case the
    /// user signs in at the URL `tailscale_status` reports. Its keys are kept
    /// in the app's data folder, so it stays signed in across restarts.
    pub async fn tailscale_start(hostname: String, auth_key: String) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let dir = nsh_core::data_dir()
                .ok_or_else(|| "This device has no app data folder.".to_string())?
                .join("tailscale");
            crate::tailscale::start(dir, hostname, auth_key)
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (hostname, auth_key);
            Err("Tailscale is built into the Android app only.".into())
        }
    }

    /// Stops this app's Tailscale node.
    pub fn tailscale_stop() {
        #[cfg(target_os = "android")]
        crate::tailscale::stop();
    }

    /// This app's Tailscale node, as JSON: `{ state, ip, loginUrl, error,
    /// hostname, peers: [{ name, ip, exitNode }] }` (`state`: `stopped`,
    /// `starting`, `needsLogin`, `running` or `error`).
    pub fn tailscale_status() -> String {
        #[cfg(target_os = "android")]
        {
            crate::tailscale::status_json()
        }
        #[cfg(not(target_os = "android"))]
        {
            r#"{"state":"stopped","peers":[]}"#.into()
        }
    }

    /// The user's name.
    pub fn user_name() -> String {
        std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
    }
}
