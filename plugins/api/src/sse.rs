use std::time::{Duration, Instant};

use super::error::{ApiError, map_transport};
use super::host;
use super::http_call::{self, HttpOutcome};
use super::model::{Field, MAX_BODY};
use super::prepare::PreparedHttp;

const MAX_EVENT: usize = 64 * 1024;
const MAX_FRAMES: usize = 2000;
const FALLBACK_BYTES: usize = 64 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct ServerEvent {
    pub event: String,
    pub data: String,
    pub id: String,
}

#[derive(Default)]
pub struct SseParser {
    pending: String,
    event: String,
    data: Vec<String>,
    id: String,
    seen: bool,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, chunk: &str) -> Vec<ServerEvent> {
        self.pending.push_str(chunk);
        let mut events = Vec::new();
        while let Some(line) = next_line(&mut self.pending) {
            if let Some(event) = self.apply_line(&line) {
                events.push(event);
            }
        }
        events
    }

    pub fn finish(&mut self) -> Option<ServerEvent> {
        if !self.pending.is_empty() {
            let line = std::mem::take(&mut self.pending);
            let _ = self.apply_line(&line);
        }
        if self.seen { self.apply_line("") } else { None }
    }

    fn apply_line(&mut self, line: &str) -> Option<ServerEvent> {
        if line.is_empty() {
            if !self.seen {
                return None;
            }
            let event = ServerEvent {
                event: if self.event.is_empty() { "message".to_string() } else { std::mem::take(&mut self.event) },
                data: std::mem::take(&mut self.data).join("\n"),
                id: std::mem::take(&mut self.id),
            };
            self.seen = false;
            return Some(event);
        }
        if line.starts_with(':') {
            return None;
        }
        self.seen = true;
        let (field, raw) = line.split_once(':').unwrap_or((line, ""));
        let value = raw.strip_prefix(' ').unwrap_or(raw);
        match field {
            "event" => self.event = value.to_string(),
            "data" => self.data.push(value.to_string()),
            "id" if !value.contains('\0') => self.id = value.to_string(),
            _ => {}
        }
        None
    }
}

pub async fn execute(
    prepared: PreparedHttp,
    events: u64,
    ca_pem: Option<Vec<u8>>,
    mut cancel: tokio::sync::oneshot::Receiver<()>,
) -> Result<HttpOutcome, ApiError> {
    let started = Instant::now();
    let timeout = Duration::from_secs(prepared.timeout_seconds);
    let opened = tokio::time::timeout(timeout, http_call::open_response(&prepared, ca_pem.as_deref()))
        .await
        .map_err(|_| ApiError::new("timeout"))??;
    let (response, url, redirects) = opened;
    let (status, reason, headers, content_type) = snapshot(&response);
    host::event(events, &serde_json::json!({
        "kind": "status",
        "status": status,
        "reason": reason,
        "headers": headers,
        "finalUrl": url.as_str(),
    }));
    let mut parser = SseParser::new();
    let mut body = Vec::new();
    let mut truncated = false;
    let mut frames = 0usize;
    let mut saw_event = false;
    let mut fallback = Vec::new();
    let mut stream = response;
    loop {
        if frames >= MAX_FRAMES || truncated {
            truncated = true;
            break;
        }
        let next = tokio::select! {
            biased;
            _ = &mut cancel => break,
            chunk = stream.chunk() => chunk,
        };
        match next {
            Ok(Some(chunk)) => {
                if !saw_event && fallback.len() < FALLBACK_BYTES {
                    let room = FALLBACK_BYTES - fallback.len();
                    let take = room.min(chunk.len());
                    fallback.extend_from_slice(&chunk[..take]);
                }
                let text = String::from_utf8_lossy(&chunk);
                for event in parser.push(&text) {
                    saw_event = true;
                    if publish(events, &event, &mut body, &mut frames) {
                        truncated = true;
                    }
                }
            }
            Ok(None) => break,
            Err(error) => return Err(map_transport(&error)),
        }
    }
    if let Some(event) = parser.finish() {
        saw_event = true;
        if publish(events, &event, &mut body, &mut frames) {
            truncated = true;
        }
    }
    if !saw_event && !fallback.is_empty() {
        let text = String::from_utf8_lossy(&fallback);
        let (data, cut) = clip(&text);
        if cut {
            truncated = true;
        }
        emit_frame(events, "in", "message", &data, "");
        push_transcript(&mut body, &mut truncated, &data);
    }
    let body_kind = if body.is_empty() { "empty" } else { "text" };
    Ok(HttpOutcome {
        status,
        reason,
        headers,
        final_url: url.to_string(),
        redirects,
        time_ms: started.elapsed().as_millis(),
        size: body.len(),
        truncated,
        body,
        body_kind: body_kind.to_string(),
        content_type,
    })
}

fn publish(events: u64, event: &ServerEvent, body: &mut Vec<u8>, frames: &mut usize) -> bool {
    if *frames >= MAX_FRAMES {
        return true;
    }
    let (data, cut) = clip(&event.data);
    emit_frame(events, "in", &event.event, &data, &event.id);
    *frames += 1;
    let mut full = false;
    push_transcript(body, &mut full, &format!("{} {}", event.event, data));
    cut || full || *frames >= MAX_FRAMES
}

fn emit_frame(events: u64, direction: &str, event: &str, data: &str, id: &str) {
    host::event(events, &serde_json::json!({
        "kind": "frame",
        "direction": direction,
        "event": event,
        "data": data,
        "id": id,
    }));
}

fn push_transcript(body: &mut Vec<u8>, truncated: &mut bool, text: &str) {
    if *truncated {
        return;
    }
    let extra = text.len() as u64 + 1;
    if body.len() as u64 + extra > MAX_BODY {
        *truncated = true;
        return;
    }
    body.extend_from_slice(text.as_bytes());
    body.push(b'\n');
}

fn clip(text: &str) -> (String, bool) {
    if text.len() <= MAX_EVENT {
        return (text.to_string(), false);
    }
    let mut end = MAX_EVENT;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].to_string(), true)
}

fn snapshot(response: &reqwest::Response) -> (u16, String, Vec<Field>, String) {
    let status = response.status().as_u16();
    let reason = response.status().canonical_reason().unwrap_or("").to_string();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| Field {
            name: name.to_string(),
            value: value.to_str().unwrap_or("").to_string(),
            ..Field::default()
        })
        .collect();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    (status, reason, headers, content_type)
}

fn next_line(pending: &mut String) -> Option<String> {
    let bytes = pending.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'\n' {
            let line = pending[..index].to_string();
            pending.replace_range(..index + 1, "");
            return Some(line);
        }
        if bytes[index] == b'\r' {
            if index + 1 >= bytes.len() {
                return None;
            }
            let skip = if bytes[index + 1] == b'\n' { 2 } else { 1 };
            let line = pending[..index].to_string();
            pending.replace_range(..index + skip, "");
            return Some(line);
        }
        index += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parser_splits_events_across_chunks() {
        let mut parser = SseParser::new();
        assert!(parser.push("event: ping\ndata: one\n").is_empty());
        let events = parser.push("data: two\n\n: keep\n\ndata: hi\n");
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].event, "ping");
        assert_eq!(events[0].data, "one\ntwo");
        let last = parser.finish().unwrap();
        assert_eq!(last.event, "message");
        assert_eq!(last.data, "hi");
    }

    #[test]
    fn parser_keeps_a_crlf_split_across_chunks() {
        let mut parser = SseParser::new();
        assert!(parser.push("data: a\r").is_empty());
        let events = parser.push("\n\r\n");
        assert_eq!(events, vec![ServerEvent { event: "message".to_string(), data: "a".to_string(), id: String::new() }]);
    }
}
