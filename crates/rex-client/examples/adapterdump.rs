//! Drives the Rex adapter (`RexLink`) against a live Rex server: prints the
//! model it builds, opens a new session, attaches a pane, types, splits,
//! renames, lists a directory, and closes everything it made.
//!
//! ```sh
//! cargo run -p rex-client --example adapterdump -- --url https://moon-rex.tail7ba961.ts.net --ip 100.127.157.98
//! ```

use std::collections::HashMap;
use std::io;
use std::sync::Arc;
use std::time::Duration;

use nex_core::client::ClientEvent;
use nex_core::emu::Emulator;
use nex_core::proto::*;
use rex_client::adapter::RexLink;
use rex_client::transport::Dialer;
use tokio::sync::mpsc;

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

#[derive(Default)]
struct Seen {
    model: Option<Model>,
    emus: HashMap<u64, Emulator>,
    replies: HashMap<u64, Reply>,
    snapshots: usize,
    outputs: usize,
    closed: Option<Option<String>>,
}

async fn pump(rx: &mut mpsc::UnboundedReceiver<ClientEvent>, seen: &mut Seen, ms: u64) {
    let deadline = tokio::time::Instant::now() + Duration::from_millis(ms);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(50), rx.recv()).await {
            Ok(Some(ClientEvent::Message(msg))) => apply(msg, seen),
            Ok(Some(ClientEvent::Closed(reason))) => {
                seen.closed = Some(reason);
                break;
            }
            Ok(None) => break,
            Err(_) => {}
        }
    }
}

fn apply(msg: ServerMsg, seen: &mut Seen) {
    match msg {
        ServerMsg::Model(m) => {
            println!(
                "  [model v{}] {} session(s), {} pane(s)",
                m.version,
                m.sessions.len(),
                m.panes.len()
            );
            seen.model = Some(m);
        }
        ServerMsg::Snapshot { pane, cols, rows, data } => {
            seen.snapshots += 1;
            println!("  [snapshot pane {pane}] {} bytes ({cols}x{rows})", data.len());
            match Emulator::from_snapshot(&data, 1000) {
                Ok(e) => {
                    seen.emus.insert(pane, e);
                }
                Err(e) => println!("  snapshot decode failed: {e}"),
            }
        }
        ServerMsg::Output { pane, data } => {
            seen.outputs += 1;
            if let Some(e) = seen.emus.get_mut(&pane) {
                e.feed(&data);
            }
        }
        ServerMsg::Resized { pane, cols, rows } => {
            println!("  [resized pane {pane}] {cols}x{rows}");
            if let Some(e) = seen.emus.get_mut(&pane) {
                e.resize(cols, rows);
            }
        }
        ServerMsg::Event { pane, event } => {
            println!("  [event pane {pane}] {event:?}");
        }
        ServerMsg::Reply { id, reply } => {
            seen.replies.insert(id, reply);
        }
        _ => {}
    }
}

async fn request(link: &RexLink, rx: &mut mpsc::UnboundedReceiver<ClientEvent>, seen: &mut Seen, req: Request) -> Reply {
    let id = link.request(req.clone());
    let deadline = tokio::time::Instant::now() + Duration::from_secs(8);
    loop {
        if let Some(r) = seen.replies.remove(&id) {
            println!("  request {req:?} -> {r:?}");
            return r;
        }
        if tokio::time::Instant::now() > deadline {
            println!("  request {req:?} -> timeout");
            return Reply::Error("timeout".into());
        }
        match tokio::time::timeout(Duration::from_millis(100), rx.recv()).await {
            Ok(Some(ClientEvent::Message(msg))) => apply(msg, seen),
            Ok(Some(ClientEvent::Closed(reason))) => {
                seen.closed = Some(reason);
                return Reply::Error("closed".into());
            }
            Ok(None) => return Reply::Error("closed".into()),
            Err(_) => {}
        }
    }
}

fn print_model(m: &Model) {
    for s in &m.sessions {
        println!("session {} {:?} (active tab {})", s.id, s.name, s.active_tab);
        for t in &s.tabs {
            println!("  tab {} {:?} focused {} zoomed {:?} layout {:?}", t.id, t.name, t.focused, t.zoomed, t.layout);
        }
    }
    for p in &m.panes {
        println!(
            "  pane {} {:?} title {:?} cwd {:?} {}x{} act {:?} exited {:?}",
            p.id, p.name, p.title, p.cwd, p.cols, p.rows, p.activity, p.exited
        );
    }
}

#[tokio::main]
async fn main() {
    let mut url = String::from("https://moon-rex.tail7ba961.ts.net");
    let mut ip: Option<String> = None;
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
            _ => {}
        }
        i += 1;
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<ClientEvent>();
    let (link, info, client) =
        RexLink::connect(&url, "Nex", "0.1.0", "macos", dialer(ip), move |ev| {
            let _ = tx.send(ev);
        })
        .expect("connect");
    println!("connected: client {client}, info {info:?}");
    let mut seen = Seen::default();
    pump(&mut rx, &mut seen, 800).await;
    if let Some(m) = &seen.model {
        print_model(m);
    }
    // A fresh session so the person's own sessions aren't touched.
    let created = request(
        &link,
        &mut rx,
        &mut seen,
        Request::CreateSession { name: Some("nex-adapter-test".into()), cwd: None, command: None },
    )
    .await;
    pump(&mut rx, &mut seen, 500).await;
    let Reply::Session(s, t, p) = created else {
        println!("create failed");
        return;
    };
    link.send(ClientMsg::Attach { pane: p });
    pump(&mut rx, &mut seen, 1200).await;
    link.send(ClientMsg::Input { pane: p, data: b"echo adapter-ok\r".to_vec() });
    pump(&mut rx, &mut seen, 1200).await;
    if let Some(e) = seen.emus.get(&p) {
        println!("---- pane {p} screen ----\n{}\n----", e.text().trim_end());
    }
    link.send(ClientMsg::Resize { pane: p, cols: 100, rows: 30 });
    pump(&mut rx, &mut seen, 1000).await;
    if let Some(e) = seen.emus.get(&p) {
        println!("pane {p} emulator now {}x{}", e.cols(), e.rows());
    }
    let tab = request(&link, &mut rx, &mut seen, Request::NewTab { session: s, cwd: None, after: None, command: None }).await;
    pump(&mut rx, &mut seen, 500).await;
    if let Reply::Tab(t2, p2) = tab {
        link.send(ClientMsg::Attach { pane: p2 });
        pump(&mut rx, &mut seen, 1000).await;
        let _ = request(&link, &mut rx, &mut seen, Request::ListDir { pane: p2, path: None }).await;
        let _ = request(&link, &mut rx, &mut seen, Request::RenameTab { tab: t2, name: Some("named tab".into()) }).await;
        let _ = request(&link, &mut rx, &mut seen, Request::CloseTab { tab: t2 }).await;
    }
    let split = request(&link, &mut rx, &mut seen, Request::Split { pane: p, direction: SplitDirection::Down, share: None, cwd: None }).await;
    pump(&mut rx, &mut seen, 600).await;
    if let Reply::Pane(p3) = split {
        let _ = request(&link, &mut rx, &mut seen, Request::RenamePane { pane: p3, name: Some("lower".into()) }).await;
        let _ = request(&link, &mut rx, &mut seen, Request::FocusPane { pane: p }).await;
        let _ = request(&link, &mut rx, &mut seen, Request::ClosePane { pane: p3 }).await;
    }
    let _ = request(&link, &mut rx, &mut seen, Request::RenameSession { session: s, name: "renamed".into() }).await;
    pump(&mut rx, &mut seen, 500).await;
    if let Some(m) = &seen.model {
        print_model(m);
    }
    let _ = request(&link, &mut rx, &mut seen, Request::CloseSession { session: s }).await;
    pump(&mut rx, &mut seen, 600).await;
    if let Some(m) = &seen.model {
        println!("after close: {} session(s)", m.sessions.len());
    }
    println!("snapshots {}, outputs {}", seen.snapshots, seen.outputs);
    link.close();
    pump(&mut rx, &mut seen, 300).await;
    println!("closed: {:?}", seen.closed);
}
