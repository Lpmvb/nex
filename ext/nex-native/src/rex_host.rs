//! A Rex server as a Nex server: the store's connection to a Rex server on
//! the same protocol the app's own UI already speaks (Android only).
//!
//! Tailnet hosts go through this app's Tailscale node when it runs; other
//! hosts are dialed directly.

use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::oneshot;

use nex_core::client::ClientEvent;
use nex_core::proto::{ClientMsg, Request, ServerInfo};
use rex_client::adapter::RexLink as InnerLink;
use rex_client::transport::Dialer;

/// The connection to a Rex server, in the shape the store uses.
pub struct RexLink {
    inner: InnerLink,
    pub info: ServerInfo,
    pub client_id: u64,
    pub address: String,
}

impl RexLink {
    /// Connects to `url` (for example `https://moon-rex.tail7ba961.ts.net`),
    /// returning once the first model is ready. Events and messages reach
    /// `sink`.
    pub fn connect(url: &str, sink: impl Fn(ClientEvent) + Send + 'static) -> Result<RexLink, String> {
        let dial: Dialer = Arc::new(|host, port| {
            if let Some(local) = crate::tailscale::route_host(host, port) {
                if let Ok(addr) = local.parse::<std::net::SocketAddr>() {
                    let s = std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
                    s.set_nodelay(true)?;
                    return Ok(s);
                }
            }
            use std::net::ToSocketAddrs;
            let addr = format!("{host}:{port}")
                .to_socket_addrs()?
                .next()
                .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "no address"))?;
            let s = std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
            s.set_nodelay(true)?;
            Ok(s)
        });
        let (inner, info, client_id) =
            InnerLink::connect(url, "Nex", env!("CARGO_PKG_VERSION"), "android", dial, sink)?;
        Ok(RexLink { inner, info, client_id, address: url.to_string() })
    }

    pub fn send(&self, msg: ClientMsg) -> bool {
        self.inner.send(msg)
    }

    pub fn request(&self, request: Request) -> u64 {
        self.inner.request(request)
    }

    pub fn close(&self) {
        self.inner.close();
    }

    /// Starts a call to any Rex API method; the receiver resolves with it.
    pub fn begin_call(&self, method: String, args: Value) -> Result<oneshot::Receiver<Result<Value, String>>, String> {
        let (tx, rx) = oneshot::channel();
        if self.inner.call(method, args, tx) {
            Ok(rx)
        } else {
            Err("The connection to the Rex server is closed.".into())
        }
    }

    /// Starts reading a pane's terminal screen as plain text.
    pub fn begin_format(&self, pane: u64) -> Result<oneshot::Receiver<Result<String, String>>, String> {
        let (tx, rx) = oneshot::channel();
        if self.inner.format(pane, tx) {
            Ok(rx)
        } else {
            Err("The connection to the Rex server is closed.".into())
        }
    }

    /// Starts uploading a base64 file to a pane's terminal.
    pub fn begin_upload(&self, pane: u64, name: String, data_base64: &str) -> Result<oneshot::Receiver<Result<(), String>>, String> {
        let bytes = rex_client::data::decode_base64(data_base64)?;
        let (tx, rx) = oneshot::channel();
        if self.inner.upload(pane, name, bytes, tx) {
            Ok(rx)
        } else {
            Err("The connection to the Rex server is closed.".into())
        }
    }
}
