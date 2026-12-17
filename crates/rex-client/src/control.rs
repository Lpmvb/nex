//! The control connection: one WebSocket at `/api/control` (subprotocol
//! `rex.control.v1`) carrying method calls and events as JSON text messages.

use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};

use crate::transport::{self, Dialer, WsIn};
use tokio_tungstenite::tungstenite::Message;

/// The control protocol revision this client speaks.
pub const API_REVISION: u32 = 31;

/// A failed method call: `{ code, message, status }`.
#[derive(Debug, Clone, PartialEq)]
pub struct RexError {
    pub code: String,
    pub message: String,
    pub status: u16,
}

impl RexError {
    fn local(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into(), status: 0 }
    }
    fn from_json(v: &Value) -> Self {
        Self {
            code: v.get("code").and_then(|c| c.as_str()).unwrap_or("internal").to_string(),
            message: v.get("message").and_then(|c| c.as_str()).unwrap_or("").to_string(),
            status: v.get("status").and_then(|c| c.as_u64()).unwrap_or(0) as u16,
        }
    }
}

impl std::error::Error for RexError {}

impl fmt::Display for RexError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.message.is_empty() {
            write!(f, "{}", self.code)
        } else {
            write!(f, "{} ({})", self.message, self.code)
        }
    }
}

/// What the server said in its `welcome`.
#[derive(Debug, Clone)]
pub struct Welcome {
    pub protocol: String,
    pub api_revision: u32,
    pub max_message_bytes: usize,
    pub client_id: Option<String>,
    pub reconnect_token: Option<String>,
}

/// What the control connection tells the client besides responses.
#[derive(Debug)]
pub enum ControlIn {
    Event { seq: u64, payload: Value },
    Closed(Option<String>),
}

/// The connection's hello: what we call ourselves and the newest API
/// revision we speak.
pub struct Hello<'a> {
    pub name: &'a str,
    pub version: &'a str,
    pub platform: &'a str,
    pub kind: &'a str,
    pub reconnect_token: Option<&'a str>,
}

/// A cloneable handle for calling methods on the control connection from
/// anywhere (the reader tasks keep routing responses to it).
#[derive(Clone)]
pub struct Caller {
    requests: mpsc::UnboundedSender<Message>,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, RexError>>>>>,
    next_id: Arc<AtomicU64>,
}

impl Caller {
    /// Calls `method` and waits for its result.
    pub async fn call(&self, method: &str, payload: Value) -> Result<Value, RexError> {
        let id = format!("n{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), tx);
        let msg = json!({ "type": "request", "id": id, "method": method, "payload": payload });
        let text = serde_json::to_string(&msg).unwrap_or_default();
        if self.requests.send(Message::Text(text.into())).is_err() {
            self.pending.lock().unwrap().remove(&id);
            return Err(RexError::local("disconnected", "the control connection is closed"));
        }
        match tokio::time::timeout(Duration::from_secs(20), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(RexError::local("disconnected", "the control connection closed")),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(RexError::local("timeout", format!("{method} timed out")))
            }
        }
    }
}

pub struct Control {
    pub welcome: Welcome,
    caller: Caller,
    pub events: mpsc::UnboundedReceiver<ControlIn>,
}

impl Control {
    /// Opens the control connection and says hello.
    pub async fn connect(base_url: &str, hello: &Hello<'_>, dial: &Dialer) -> Result<Control, String> {
        let mut ws = transport::open_ws(base_url, "/api/control", Some("rex.control.v1"), dial).await?;
        let mut hello_json = json!({
            "type": "hello",
            "api_revision": API_REVISION,
            "client": {
                "kind": hello.kind,
                "platform": hello.platform,
                "name": hello.name,
                "version": hello.version,
            },
        });
        if let Some(token) = hello.reconnect_token {
            hello_json["reconnect_token"] = json!(token);
        }
        if !ws.send_text(hello_json.to_string()) {
            return Err("the control connection closed before hello".into());
        }
        let welcome_msg = match ws.inbox.recv().await {
            Some(WsIn::Text(text)) => text,
            Some(WsIn::Binary(_)) => return Err("the server sent a binary message before welcome".into()),
            Some(WsIn::Closed(reason)) => {
                return Err(match reason {
                    Some(r) => format!("the server closed the connection: {r}"),
                    None => "the server closed the connection without a welcome".into(),
                });
            }
            None => return Err("the control connection ended before welcome".into()),
        };
        let value: Value = serde_json::from_str(&welcome_msg).map_err(|e| format!("welcome is not JSON: {e}"))?;
        if value.get("type").and_then(|t| t.as_str()) != Some("welcome") {
            return Err("the server did not answer hello with a welcome".into());
        }
        let protocol = value.get("protocol").and_then(|p| p.as_str()).unwrap_or("").to_string();
        if protocol != "rex.control.v1" {
            return Err(format!("the server speaks {protocol}, not rex.control.v1"));
        }
        let welcome = Welcome {
            protocol,
            api_revision: value.get("api_revision").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
            max_message_bytes: value
                .pointer("/limits/max_message_bytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(1_048_576) as usize,
            client_id: value.pointer("/client/id").and_then(|v| v.as_str()).map(str::to_string),
            reconnect_token: value.pointer("/client/reconnect_token").and_then(|v| v.as_str()).map(str::to_string),
        };
        let (out, mut inbox) = ws.into_parts();
        let (req_tx, mut req_rx) = mpsc::unbounded_channel::<Message>();
        let (ev_tx, ev_rx) = mpsc::unbounded_channel::<ControlIn>();
        let pending: Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, RexError>>>>> = Arc::default();
        let pending_reader = pending.clone();
        tokio::spawn(async move {
            while let Some(text) = req_rx.recv().await {
                if out.send(text).is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            let mut closed: Option<String> = None;
            while let Some(msg) = inbox.recv().await {
                match msg {
                    WsIn::Text(text) => {
                        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
                        match value.get("type").and_then(|t| t.as_str()) {
                            Some("response") => {
                                let id = value.get("id").and_then(|i| i.as_str()).unwrap_or("").to_string();
                                let waiter = pending_reader.lock().unwrap().remove(&id);
                                if let Some(tx) = waiter {
                                    let result = match value.get("error") {
                                        Some(err) if !err.is_null() => Err(RexError::from_json(err)),
                                        _ => Ok(value.get("payload").cloned().unwrap_or(Value::Null)),
                                    };
                                    let _ = tx.send(result);
                                }
                            }
                            Some("event") => {
                                let seq = value.get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
                                let payload = value.get("payload").cloned().unwrap_or(Value::Null);
                                if ev_tx.send(ControlIn::Event { seq, payload }).is_err() {
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                    WsIn::Binary(_) => {}
                    WsIn::Closed(reason) => {
                        closed = reason;
                        break;
                    }
                }
            }
            for (_, tx) in pending_reader.lock().unwrap().drain() {
                let _ = tx.send(Err(RexError::local("disconnected", "the control connection closed")));
            }
            let _ = ev_tx.send(ControlIn::Closed(closed));
        });
        let caller = Caller { requests: req_tx, pending, next_id: Arc::new(AtomicU64::new(1)) };
        Ok(Control { welcome, caller, events: ev_rx })
    }

    /// A cloneable handle for calling methods from other tasks.
    pub fn caller(&self) -> Caller {
        self.caller.clone()
    }

    /// Calls `method` and waits for its result.
    pub async fn call(&self, method: &str, payload: Value) -> Result<Value, RexError> {
        self.caller.call(method, payload).await
    }

    /// The next event, or `Closed` when the connection ended.
    pub async fn next(&mut self) -> ControlIn {
        self.events.recv().await.unwrap_or(ControlIn::Closed(None))
    }
}
