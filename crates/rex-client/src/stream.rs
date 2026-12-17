//! Parsing a terminal's data stream (`rex.data.terminal.v1`): a Ghostty
//! snapshot first, then the program's output with Rex's own control messages
//! (APC `ESC _ rex1;<nonce>;<json> ESC \`) picked out.

use ghostty_vt::snapshot;

/// What one chunk of the terminal stream meant.
#[derive(Debug, Clone, PartialEq)]
pub enum StreamOut {
    /// The opening snapshot, in Ghostty's snapshot format.
    Snapshot(Vec<u8>),
    /// Program output to feed a terminal emulator.
    Output(Vec<u8>),
    /// The terminal's size changed.
    Resize { cols: u16, rows: u16, cell_width_px: u16, cell_height_px: u16 },
    /// The terminal's default colors changed (raw JSON).
    Theme(serde_json::Value),
    /// The program exited.
    ChildExited { exit_code: i32 },
}

/// Reads a terminal stream: holds the first bytes until the snapshot is
/// whole, then filters the output for Rex's control messages of this channel.
pub struct TerminalStream {
    nonce: u64,
    /// Bytes not yet consumed: the snapshot while it is incomplete, then any
    /// partial escape sequence or APC at the end of the last chunk.
    buf: Vec<u8>,
    snapshot_read: bool,
    outputs: Vec<StreamOut>,
}

/// The largest opening snapshot buffered before it is given up on.
const MAX_SNAPSHOT_BYTES: usize = 8 * 1024 * 1024;
/// The largest APC control message buffered.
const MAX_APC_BYTES: usize = 64 * 1024;

impl TerminalStream {
    pub fn new(nonce: u64) -> Self {
        Self { nonce, buf: Vec::new(), snapshot_read: false, outputs: Vec::new() }
    }

    /// Feeds `bytes`; returns what they completed (output since the last call).
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<StreamOut> {
        let mut out = std::mem::take(&mut self.outputs);
        self.buf.extend_from_slice(bytes);
        if !self.snapshot_read {
            match snapshot_len(&self.buf) {
                Ok(Some(n)) => {
                    out.push(StreamOut::Snapshot(self.buf[..n].to_vec()));
                    let rest = self.buf[n..].to_vec();
                    self.buf = rest;
                    self.snapshot_read = true;
                    self.drain_live(&mut out);
                }
                _ => {
                    if self.buf.len() > MAX_SNAPSHOT_BYTES {
                        // Not a snapshot we can find the end of: pass it through.
                        out.push(StreamOut::Output(std::mem::take(&mut self.buf)));
                        self.snapshot_read = true;
                    }
                }
            }
        } else {
            self.drain_live(&mut out);
        }
        out
    }

    fn drain_live(&mut self, out: &mut Vec<StreamOut>) {
        loop {
            // Find the next ESC.
            let Some(esc) = self.buf.iter().position(|b| *b == 0x1b) else {
                if !self.buf.is_empty() {
                    out.push(StreamOut::Output(std::mem::take(&mut self.buf)));
                }
                return;
            };
            if esc > 0 {
                out.push(StreamOut::Output(self.buf[..esc].to_vec()));
                self.buf.drain(..esc);
            }
            // buf starts with ESC.
            if self.buf.len() == 1 {
                return;
            }
            if self.buf[1] != b'_' {
                out.push(StreamOut::Output(vec![0x1b]));
                self.buf.drain(..1);
                continue;
            }
            // An APC: ESC _ ... ESC \ (or 0x9c).
            if let Some((payload_end, total)) = apc_end(&self.buf) {
                let payload = self.buf[2..payload_end].to_vec();
                if let Some((nonce, json)) = parse_rex1(&payload) {
                    if nonce == self.nonce {
                        match handle_rex1(&json) {
                            Some(ev) => out.push(ev),
                            None => {}
                        }
                        self.buf.drain(..total);
                        continue;
                    }
                }
                // Not one of ours: the terminal gets it as it came.
                out.push(StreamOut::Output(self.buf[..total].to_vec()));
                self.buf.drain(..total);
                continue;
            }
            if self.buf.len() > MAX_APC_BYTES {
                out.push(StreamOut::Output(std::mem::take(&mut self.buf)));
            }
            return;
        }
    }
}

/// The end of the APC starting at `buf[0]` (ESC _): `(payload_end, total)`.
fn apc_end(buf: &[u8]) -> Option<(usize, usize)> {
    let mut i = 2;
    while i < buf.len() {
        if buf[i] == 0x1b && i + 1 < buf.len() && buf[i + 1] == b'\\' {
            return Some((i, i + 2));
        }
        if buf[i] == 0x9c {
            return Some((i, i + 1));
        }
        i += 1;
    }
    None
}

/// `rex1;<nonce>;<json>`: the channel nonce and the JSON object.
fn parse_rex1(payload: &[u8]) -> Option<(u64, serde_json::Value)> {
    let text = std::str::from_utf8(payload).ok()?;
    let rest = text.strip_prefix("rex1;")?;
    let (nonce, json) = rest.split_once(';')?;
    let nonce: u64 = nonce.parse().ok()?;
    let json: serde_json::Value = serde_json::from_str(json).ok()?;
    Some((nonce, json))
}

fn handle_rex1(json: &serde_json::Value) -> Option<StreamOut> {
    match json.get("type").and_then(|t| t.as_str())? {
        "resize" => Some(StreamOut::Resize {
            cols: json.get("cols").and_then(|v| v.as_u64()).unwrap_or(80) as u16,
            rows: json.get("rows").and_then(|v| v.as_u64()).unwrap_or(24) as u16,
            cell_width_px: json.get("cell_width_px").and_then(|v| v.as_u64()).unwrap_or(0) as u16,
            cell_height_px: json.get("cell_height_px").and_then(|v| v.as_u64()).unwrap_or(0) as u16,
        }),
        "theme" => Some(StreamOut::Theme(json.clone())),
        "child_exited" => Some(StreamOut::ChildExited {
            exit_code: json.get("exit_code").and_then(|v| v.as_i64()).unwrap_or(-1) as i32,
        }),
        _ => None,
    }
}

/// The length of the complete Ghostty snapshot at the start of `buf`:
/// `Ok(Some(n))` when whole, `Ok(None)` or `Err(())` when more bytes are needed.
fn snapshot_len(buf: &[u8]) -> Result<Option<usize>, ()> {
    if buf.is_empty() {
        return Ok(None);
    }
    let mut dec = snapshot::Decoder::from_slice(buf);
    if dec.ready().is_err() {
        return Ok(None);
    }
    loop {
        match dec.next_page() {
            Ok(Some(_)) => continue,
            Ok(None) => break,
            Err(_) => return Ok(None),
        }
    }
    match dec.source_offset() {
        Ok(Some(n)) if n > 0 && n <= buf.len() => Ok(Some(n)),
        _ => Err(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apc(nonce: u64, json: &str) -> Vec<u8> {
        let mut v = b"\x1b_rex1;".to_vec();
        v.extend_from_slice(nonce.to_string().as_bytes());
        v.push(b';');
        v.extend_from_slice(json.as_bytes());
        v.extend_from_slice(b"\x1b\\");
        v
    }

    #[test]
    fn snapshot_then_output_with_control_messages_removed() {
        // A tiny snapshot made from a real terminal.
        let mut term = ghostty_vt::Terminal::new(ghostty_vt::TerminalOptions { cols: 10, rows: 2, ..Default::default() }).unwrap();
        term.vt_write(b"hi");
        let snap = snapshot::encode(&term).unwrap().to_vec();
        let stream = TerminalStream::new(7);
        let mut s = stream;
        let mut all = snap.clone();
        all.extend_from_slice(b"abc");
        all.extend_from_slice(&apc(7, r#"{"type":"resize","cols":20,"rows":5,"cell_width_px":0,"cell_height_px":0}"#));
        all.extend_from_slice(b"def");
        all.extend_from_slice(&apc(8, r#"{"type":"resize","cols":1,"rows":1}"#));
        let mut got: Vec<StreamOut> = Vec::new();
        for chunk in all.chunks(3) {
            got.extend(s.feed(chunk));
        }
        let mut outputs = Vec::new();
        let mut resizes = Vec::new();
        let mut seen_snapshot = false;
        for ev in got {
            match ev {
                StreamOut::Snapshot(b) => {
                    assert_eq!(b, snap);
                    seen_snapshot = true;
                }
                StreamOut::Output(b) => outputs.extend(b),
                StreamOut::Resize { cols, rows, .. } => resizes.push((cols, rows)),
                _ => {}
            }
        }
        assert!(seen_snapshot);
        let mut expected = b"abcdef".to_vec();
        expected.extend_from_slice(&apc(8, r#"{"type":"resize","cols":1,"rows":1}"#));
        assert_eq!(outputs, expected);
        assert_eq!(resizes, vec![(20, 5)]);
    }
}
