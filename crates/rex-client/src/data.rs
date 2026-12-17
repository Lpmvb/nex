//! A block's data connection: a WebSocket at `/api/data` (subprotocol
//! `rex.data.terminal.v1`) opened with a ticket from `data.connect`, whose
//! binary messages carry the block's stream.

use base64::Engine;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

use crate::transport::{self, Dialer, WsIn};

/// The subprotocol a terminal block's stream uses.
pub const TERMINAL_SUBPROTOCOL: &str = "rex.data.terminal.v1";

/// The subprotocol a file upload's stream uses (`terminal.upload_begin`).
pub const BYTES_SUBPROTOCOL: &str = "rex.data.bytes.v1";

/// Uploads `bytes` on a bytes stream opened with `ticket` (from
/// `com.superlogical.terminal.upload_begin`): HELLO, then the file's bytes as
/// binary messages; the server closes the stream once it has them all.
pub async fn upload_bytes(
    base_url: &str,
    ticket: &str,
    bytes: &[u8],
    dial: &Dialer,
) -> Result<(), String> {
    let ticket_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(ticket.trim_end_matches('='))
        .map_err(|e| format!("ticket is not base64url: {e}"))?;
    if ticket_bytes.len() != 16 {
        return Err(format!("the ticket is {} bytes, not 16", ticket_bytes.len()));
    }
    let mut ws = transport::open_ws(base_url, "/api/data", Some(BYTES_SUBPROTOCOL), dial).await?;
    let mut hello = Vec::with_capacity(17);
    hello.push(0x01);
    hello.extend_from_slice(&ticket_bytes);
    if !ws.send_binary(hello) {
        return Err("the upload connection closed before hello".into());
    }
    let first = match ws.inbox.recv().await {
        Some(WsIn::Binary(b)) => b,
        Some(WsIn::Text(t)) => return Err(format!("the server sent text on an upload connection: {t}")),
        Some(WsIn::Closed(reason)) => {
            return Err(reason.unwrap_or_else(|| "the upload connection closed during the handshake".into()));
        }
        None => return Err("the upload connection ended during the handshake".into()),
    };
    match first.first().copied() {
        Some(0x81) => {}
        Some(0x82) => {
            let code = first.get(1).copied().unwrap_or(0);
            return Err(format!("rejected (0x{code:02x}): {}", reject_reason(code)));
        }
        Some(other) => return Err(format!("unknown handshake answer 0x{other:02x}")),
        None => return Err("the server sent an empty handshake message".into()),
    }
    for chunk in bytes.chunks(48 * 1024) {
        if !ws.send_binary(chunk.to_vec()) {
            return Err("the upload connection closed before the file was sent".into());
        }
    }
    // Half-close our side (a close frame goes out after the bytes), then
    // wait for the server's close code: 1000/`ok` when the file is in place.
    ws.close();
    let closed = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while let Some(msg) = ws.inbox.recv().await {
            if let WsIn::Closed(reason) = msg {
                return Some(reason);
            }
        }
        None
    })
    .await
    .map_err(|_| "the server did not confirm the upload".to_string())?;
    match closed {
        Some(Some(reason)) if !reason.is_empty() && !reason.eq_ignore_ascii_case("ok") => Err(format!("upload refused: {reason}")),
        _ => Ok(()),
    }
}

/// Decodes a base64 file payload from the app's `rex_upload` binding.
pub fn decode_base64(data: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("upload data is not base64: {e}"))
}

/// What a data connection reports to the one reading its stream.
#[derive(Debug)]
pub enum DataIn {
    Bytes(Vec<u8>),
    /// The stream ended: the WebSocket close reason, if any.
    Closed(Option<String>),
}

fn reject_reason(code: u8) -> &'static str {
    match code {
        0x01 => "the ticket or token was refused",
        0x02 => "this client already has a connection to that data source",
        0x03 => "the stream isn't available",
        0x04 => "the server is at its connection limit",
        0x05 => "the handshake was malformed or late",
        0x06 => "the server failed",
        0x07 => "the ticket was issued for another subprotocol",
        _ => "the data connection was rejected",
    }
}

/// Opens a data connection for `ticket` and returns the channel nonce and the
/// stream's messages.
pub async fn open_terminal(
    base_url: &str,
    ticket: &str,
    dial: &Dialer,
) -> Result<(u64, mpsc::UnboundedReceiver<DataIn>), String> {
    let ticket_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(ticket.trim_end_matches('='))
        .map_err(|e| format!("ticket is not base64url: {e}"))?;
    if ticket_bytes.len() != 16 {
        return Err(format!("the ticket is {} bytes, not 16", ticket_bytes.len()));
    }
    let mut ws = transport::open_ws(base_url, "/api/data", Some(TERMINAL_SUBPROTOCOL), dial).await?;
    let mut hello = Vec::with_capacity(17);
    hello.push(0x01);
    hello.extend_from_slice(&ticket_bytes);
    if !ws.send_binary(hello) {
        return Err("the data connection closed before hello".into());
    }
    let first = match ws.inbox.recv().await {
        Some(WsIn::Binary(b)) => b,
        Some(WsIn::Text(t)) => return Err(format!("the server sent text on a data connection: {t}")),
        Some(WsIn::Closed(reason)) => {
            return Err(reason.unwrap_or_else(|| "the data connection closed during the handshake".into()));
        }
        None => return Err("the data connection ended during the handshake".into()),
    };
    if first.is_empty() {
        return Err("the server sent an empty handshake message".into());
    }
    match first[0] {
        0x81 => {
            if first.len() < 32 {
                return Err(format!("the welcome is {} bytes, not 32", first.len()));
            }
            let nonce = u64::from_le_bytes(first[24..32].try_into().unwrap());
            let (out, mut inbox) = ws.into_parts();
            let (tx, rx) = mpsc::unbounded_channel();
            tokio::spawn(async move {
                // Keeping the sender keeps the connection's writer alive.
                let _keep = out;
                while let Some(msg) = inbox.recv().await {
                    match msg {
                        WsIn::Binary(bytes) => {
                            if tx.send(DataIn::Bytes(bytes)).is_err() {
                                break;
                            }
                        }
                        WsIn::Text(_) => {}
                        WsIn::Closed(reason) => {
                            let _ = tx.send(DataIn::Closed(reason));
                            break;
                        }
                    }
                }
            });
            Ok((nonce, rx))
        }
        0x82 => {
            let code = first.get(1).copied().unwrap_or(0);
            Err(format!("rejected (0x{code:02x}): {}", reject_reason(code)))
        }
        other => Err(format!("unknown handshake answer 0x{other:02x}")),
    }
}

/// Silences the unused import warning: `Message` is used by `WsConn`'s parts.
#[allow(dead_code)]
fn _message_type(_: Option<Message>) {}
