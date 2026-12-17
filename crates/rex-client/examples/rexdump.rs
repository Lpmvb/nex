//! Probing a Rex server from the command line: lists sessions, reads one
//! view, opens a terminal's data stream, types a line and prints the screen.
//!
//! ```sh
//! cargo run -p rex-client --example rexdump -- --url https://moon-rex.tail7ba961.ts.net --ip 100.127.157.98
//! ```

use std::io;
use std::sync::Arc;
use std::time::Duration;

use rex_client::control::{Control, ControlIn, Hello};
use rex_client::data::{self, DataIn};
use rex_client::stream::{StreamOut, TerminalStream};
use rex_client::transport::Dialer;

fn dialer(ip: Option<String>) -> Dialer {
    Arc::new(move |host, port| {
        let target = match &ip {
            Some(ip) => format!("{ip}:{port}"),
            None => format!("{host}:{port}"),
        };
        let addr = target.parse::<std::net::SocketAddr>().map_err(|e| io::Error::new(io::ErrorKind::Other, e))?;
        let s = std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
        s.set_nodelay(true)?;
        Ok(s)
    })
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut url = String::from("https://moon-rex.tail7ba961.ts.net");
    let mut ip: Option<String> = None;
    let mut input: Option<String> = None;
    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--url" => {
                i += 1;
                url = args[i].clone();
            }
            "--ip" => {
                i += 1;
                ip = Some(args[i].clone());
            }
            "--input" => {
                i += 1;
                input = Some(args[i].clone());
            }
            _ => {}
        }
        i += 1;
    }
    let dial = dialer(ip);
    let hello = Hello { name: "nex-rexdump", version: "0.1.0", platform: "macos", kind: "cli", reconnect_token: None };
    let mut ctrl = Control::connect(&url, &hello, &dial).await?;
    println!("welcome: rev {} client {:?} max {}", ctrl.welcome.api_revision, ctrl.welcome.client_id, ctrl.welcome.max_message_bytes);

    let boot = ctrl.call("session.bootstrap", serde_json::json!({"event_scope": "all", "attach_session_ids": []})).await?;
    let sessions = boot.pointer("/attach_all/sessions").cloned().unwrap_or(serde_json::json!([]));
    println!("sessions: {}", serde_json::to_string(&sessions)?);
    let mut attached = Vec::new();
    for s in sessions.as_array().cloned().unwrap_or_default() {
        let sid = s["session_id"].as_str().unwrap_or("").to_string();
        let r = ctrl.call("session.attach", serde_json::json!({"session_id": sid})).await?;
        attached.push((sid, r["view"].clone()));
    }
    let (sid, view) = attached.first().cloned().ok_or("no sessions")?;
    println!("session {sid} rev {} windows {}", view["revision"], view["windows"].as_array().map(|w| w.len()).unwrap_or(0));
    for w in view["windows"].as_array().cloned().unwrap_or_default() {
        let blocks: Vec<String> = w["layers"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .flat_map(|l| l["blocks"].as_array().cloned().unwrap_or_default())
            .map(|b| format!("{} ({})", b["block_id"].as_str().unwrap_or(""), b["label"].as_str().unwrap_or("")))
            .collect();
        println!("  window {} {:?} focused {:?}\n    blocks {:?}", w["window_id"], w["label"], w["focused_block_id"], blocks);
    }
    // First terminal block in the tiled layer of the first window.
    let block_id = view["windows"][0]["layers"][0]["blocks"][0]["block_id"].as_str().unwrap_or("").to_string();
    println!("block: {block_id}");
    for (m, args) in [
        ("com.superlogical.terminal.title", serde_json::json!({})),
        ("com.superlogical.terminal.pwd", serde_json::json!({})),
        ("com.superlogical.terminal.size", serde_json::json!({})),
    ] {
        match ctrl.call(m, serde_json::json!({"session_id": sid, "block_id": block_id, "args": args})).await {
            Ok(v) => println!("{m}: {v}"),
            Err(e) => println!("{m}: error {e}"),
        }
    }
    let ticket = ctrl
        .call(
            "data.connect",
            serde_json::json!({"session_id": sid, "block_id": block_id, "data_ref_id": "terminal", "subprotocol": data::TERMINAL_SUBPROTOCOL}),
        )
        .await?;
    println!("ticket: {ticket}");
    let (nonce, mut chunks) = data::open_terminal(&url, ticket["ticket"].as_str().unwrap_or(""), &dial).await?;
    println!("nonce: {nonce:x}");
    let mut stream = TerminalStream::new(nonce);
    let mut emu: Option<nex_core::emu::Emulator> = None;
    let mut collect = |outs: Vec<StreamOut>, emu: &mut Option<nex_core::emu::Emulator>| {
        for o in outs {
            match o {
                StreamOut::Snapshot(b) => {
                    println!("snapshot: {} bytes", b.len());
                    *emu = nex_core::emu::Emulator::from_snapshot(&b, 1000).ok();
                }
                StreamOut::Output(bytes) => {
                    println!("output: {} bytes", bytes.len());
                    if let Some(e) = emu.as_mut() {
                        e.feed(&bytes);
                    }
                }
                StreamOut::Resize { cols, rows, .. } => println!("resize: {cols}x{rows}"),
                StreamOut::Theme(v) => println!("theme: {}", v.get("type").unwrap_or(&v)),
                StreamOut::ChildExited { exit_code } => println!("child exited: {exit_code}"),
            }
        }
    };
    let deadline = tokio::time::Instant::now() + Duration::from_millis(1500);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(200), chunks.recv()).await {
            Ok(Some(DataIn::Bytes(b))) => collect(stream.feed(&b), &mut emu),
            Ok(Some(DataIn::Closed(r))) => {
                println!("data closed: {r:?}");
                break;
            }
            Ok(None) => break,
            Err(_) => {}
        }
        // Drain the control events printed.
        while let Ok(ev) = ctrl.events.try_recv() {
            if let ControlIn::Event { seq, payload } = ev {
                let ty = payload.get("type").and_then(|t| t.as_str()).unwrap_or("");
                if ty == "block_event" || ty == "session_event" {
                    if ty == "block_event" || payload.pointer("/payload/event/type").and_then(|t| t.as_str()).is_some() {
                        println!("event {seq}: {}", serde_json::to_string(&payload).unwrap_or_default().chars().take(220).collect::<String>());
                    }
                }
            }
        }
    }
    if let Some(text) = &input {
        let r = ctrl
            .call(
                "com.superlogical.terminal.write",
                serde_json::json!({"session_id": sid, "block_id": block_id, "args": {"data": text}}),
            )
            .await;
        println!("write: {r:?}");
        let deadline = tokio::time::Instant::now() + Duration::from_millis(1200);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(Duration::from_millis(200), chunks.recv()).await {
                Ok(Some(DataIn::Bytes(b))) => collect(stream.feed(&b), &mut emu),
                _ => {}
            }
        }
    }
    if let Some(e) = emu.as_ref() {
        println!("---- screen ----\n{}\n----------------", e.text().trim_end());
    }
    Ok(())
}
