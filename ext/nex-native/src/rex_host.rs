//! A Rex server as a Nex server: the store's connection to a Rex server on
//! the same protocol the app's own UI already speaks (Android only).
//!
//! Tailnet hosts go through this app's Tailscale node when it runs; other
//! hosts are dialed directly.

use std::sync::Arc;
use std::time::Duration;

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
}
