//! Opening a WebSocket to a Rex server: our own dialer (the app sends tailnet
//! hosts through its Tailscale node), TLS with the web's roots, and a small
//! text/binary message pump on top.

use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::OnceLock;
use std::task::{Context, Poll};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::WebSocketStream;

/// Opens a plain TCP connection to `host:port`. The app replaces this to
/// route tailnet hosts through its Tailscale node.
pub type Dialer = Arc<dyn Fn(&str, u16) -> io::Result<std::net::TcpStream> + Send + Sync>;

/// The system dialer: resolves the name and connects with a timeout.
pub fn system_dialer() -> Dialer {
    Arc::new(|host, port| {
        use std::net::ToSocketAddrs;
        let addr = format!("{host}:{port}")
            .to_socket_addrs()?
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no address"))?;
        let stream = std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
        stream.set_nodelay(true)?;
        Ok(stream)
    })
}

/// A connection's stream: plain TCP or TLS over it.
pub enum Stream {
    Plain(TcpStream),
    Tls(Box<tokio_rustls::client::TlsStream<TcpStream>>),
}

impl AsyncRead for Stream {
    fn poll_read(self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            Stream::Plain(s) => Pin::new(s).poll_read(cx, buf),
            Stream::Tls(s) => Pin::new(s.as_mut()).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for Stream {
    fn poll_write(self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<io::Result<usize>> {
        match self.get_mut() {
            Stream::Plain(s) => Pin::new(s).poll_write(cx, buf),
            Stream::Tls(s) => Pin::new(s.as_mut()).poll_write(cx, buf),
        }
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            Stream::Plain(s) => Pin::new(s).poll_flush(cx),
            Stream::Tls(s) => Pin::new(s.as_mut()).poll_flush(cx),
        }
    }
    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            Stream::Plain(s) => Pin::new(s).poll_shutdown(cx),
            Stream::Tls(s) => Pin::new(s.as_mut()).poll_shutdown(cx),
        }
    }
}

type Ws = WebSocketStream<Stream>;

/// What a connection's reader reports.
#[derive(Debug)]
pub enum WsIn {
    Text(String),
    Binary(Vec<u8>),
    Closed(Option<String>),
}

/// A WebSocket with a reader task: sends through `out`, receives from `inbox`.
pub struct WsConn {
    out: mpsc::UnboundedSender<Message>,
    pub inbox: mpsc::UnboundedReceiver<WsIn>,
}

impl WsConn {
    /// Sends a text message (dropped when the connection is closed).
    pub fn send_text(&self, text: String) -> bool {
        self.out.send(Message::Text(text.into())).is_ok()
    }

    /// Sends a binary message.
    pub fn send_binary(&self, bytes: Vec<u8>) -> bool {
        self.out.send(Message::Binary(bytes.into())).is_ok()
    }

    /// Closes the connection (a close frame, then the tasks end).
    pub fn close(&self) {
        let _ = self.out.send(Message::Close(None));
    }

    /// The sending half (tungstenite messages) and the inbox, for a router
    /// task that owns both.
    pub(crate) fn into_parts(self) -> (mpsc::UnboundedSender<Message>, mpsc::UnboundedReceiver<WsIn>) {
        (self.out, self.inbox)
    }

    /// Splits a WebSocket into a `WsConn`.
    fn from_ws(ws: Ws) -> Self {
        let (mut sink, mut stream) = ws.split();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Message>();
        let (in_tx, in_rx) = mpsc::unbounded_channel::<WsIn>();
        tokio::spawn(async move {
            while let Some(msg) = out_rx.recv().await {
                let closing = matches!(msg, Message::Close(_));
                if sink.send(msg).await.is_err() {
                    break;
                }
                if closing {
                    break;
                }
            }
            let _ = sink.close().await;
        });
        tokio::spawn(async move {
            loop {
                match stream.next().await {
                    Some(Ok(Message::Text(t))) => {
                        if in_tx.send(WsIn::Text(t.to_string())).is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Binary(b))) => {
                        if in_tx.send(WsIn::Binary(b.to_vec())).is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(frame))) => {
                        let reason = frame.map(|f| f.reason.to_string()).filter(|r| !r.is_empty());
                        let _ = in_tx.send(WsIn::Closed(reason));
                        break;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(e)) => {
                        let _ = in_tx.send(WsIn::Closed(Some(e.to_string())));
                        break;
                    }
                    None => {
                        let _ = in_tx.send(WsIn::Closed(None));
                        break;
                    }
                }
            }
        });
        Self { out: out_tx, inbox: in_rx }
    }
}

/// A parsed server address: `https://host[:port]` (or `http://`, `wss://`, `ws://`).
pub struct Endpoint {
    pub host: String,
    pub port: u16,
    pub secure: bool,
    pub base_path: String,
}

impl Endpoint {
    pub fn parse(url: &str) -> Result<Self, String> {
        let trimmed = url.trim().trim_end_matches('/');
        let with_scheme = if trimmed.contains("://") { trimmed.to_string() } else { format!("https://{trimmed}") };
        let parsed = url::Url::parse(&with_scheme).map_err(|e| format!("not a server address: {e}"))?;
        let secure = match parsed.scheme() {
            "https" | "wss" => true,
            "http" | "ws" => false,
            other => return Err(format!("unsupported scheme {other} (use https or http)")),
        };
        let host = parsed.host_str().ok_or("the address has no host")?.to_string();
        let port = parsed.port().unwrap_or(if secure { 443 } else { 80 });
        let base_path = parsed.path().trim_end_matches('/').to_string();
        Ok(Self { host, port, secure, base_path })
    }

    /// The form to show people, with the scheme.
    pub fn display(&self) -> String {
        let scheme = if self.secure { "https" } else { "http" };
        let default = if self.secure { 443 } else { 80 };
        let port = if self.port == default { String::new() } else { format!(":{}", self.port) };
        format!("{scheme}://{}{}{}", self.host, port, self.base_path)
    }
}

/// Opens a WebSocket to `base_url` at `path` (e.g. `/api/control`), asking for
/// `subprotocol`.
pub async fn open_ws(
    base_url: &str,
    path: &str,
    subprotocol: Option<&str>,
    dial: &Dialer,
) -> Result<WsConn, String> {
    let ep = Endpoint::parse(base_url)?;
    let std_stream = dial(&ep.host, ep.port).map_err(|e| format!("connecting to {}:{}: {e}", ep.host, ep.port))?;
    std_stream.set_nonblocking(true).map_err(|e| e.to_string())?;
    let tcp = TcpStream::from_std(std_stream).map_err(|e| e.to_string())?;
    let stream = if ep.secure {
        let config = tls_config();
        let server_name = rustls::pki_types::ServerName::try_from(ep.host.clone())
            .map_err(|e| format!("bad server name {}: {e}", ep.host))?;
        let connector = tokio_rustls::TlsConnector::from(config);
        let tls = connector.connect(server_name, tcp).await.map_err(|e| format!("tls to {}: {e}", ep.host))?;
        Stream::Tls(Box::new(tls))
    } else {
        Stream::Plain(tcp)
    };
    let scheme = if ep.secure { "wss" } else { "ws" };
    let default = if ep.secure { 443 } else { 80 };
    let authority = if ep.port == default { ep.host.clone() } else { format!("{}:{}", ep.host, ep.port) };
    let url = format!("{scheme}://{authority}{}{path}", ep.base_path);
    let mut request = url.clone().into_client_request().map_err(|e| format!("bad websocket address: {e}"))?;
    if let Some(sub) = subprotocol {
        request.headers_mut().insert("Sec-WebSocket-Protocol", HeaderValue::from_str(sub).map_err(|e| e.to_string())?);
    }
    let config = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default()
        .max_message_size(Some(64 * 1024 * 1024))
        .max_frame_size(Some(16 * 1024 * 1024));
    let (ws, response) = tokio_tungstenite::client_async_with_config(request, stream, Some(config))
        .await
        .map_err(|e| format!("websocket handshake with {url}: {e}"))?;
    if let Some(want) = subprotocol {
        let got = response
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if got != want {
            return Err(format!("server negotiated subprotocol {got:?}, want {want:?}"));
        }
    }
    Ok(WsConn::from_ws(ws))
}

fn tls_config() -> Arc<rustls::ClientConfig> {
    static CONFIG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let mut roots = rustls::RootCertStore::empty();
            roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            let config = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .expect("ring supports the default protocol versions")
                .with_root_certificates(roots)
                .with_no_client_auth();
            Arc::new(config)
        })
        .clone()
}

