use std::time::Instant;

use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::Message;

use super::error::{ApiError, map_transport};
use super::host;
use super::http_call::HttpOutcome;
use super::model::MAX_BODY;
use super::prepare::PreparedHttp;
use super::ws_call;

const MAX_FRAME: usize = 64 * 1024;
const MAX_FRAMES: usize = 2000;

pub async fn execute(
    prepared: PreparedHttp,
    namespace: String,
    ca_pem: Option<Vec<u8>>,
    events: u64,
    mut outbound: tokio::sync::mpsc::UnboundedReceiver<String>,
    mut cancel: tokio::sync::oneshot::Receiver<()>,
) -> Result<HttpOutcome, ApiError> {
    let started = Instant::now();
    let opened = ws_call::connect(&prepared, ca_pem).await?;
    let status = opened.status;
    let reason = opened.reason;
    let headers = opened.headers;
    host::event(events, &serde_json::json!({
        "kind": "status",
        "status": status,
        "reason": reason,
        "headers": headers,
        "finalUrl": prepared.url,
    }));
    let (mut write, mut read) = opened.socket.split();
    let opening = tokio::time::timeout(std::time::Duration::from_secs(prepared.timeout_seconds), read.next()).await;
    match opening {
        Ok(Some(Ok(Message::Text(text)))) if text.starts_with('0') => {}
        Ok(Some(Ok(Message::Close(_)))) | Ok(None) => {
            return Ok(outcome(started, status, reason, headers, prepared.url, Vec::new(), false));
        }
        Ok(Some(Err(error))) => return Err(map_transport(&error)),
        Err(_) => return Err(ApiError::new("timeout")),
        Ok(Some(Ok(_))) => {}
    }
    if write.send(Message::text(connect_packet(&namespace))).await.is_err() {
        return Ok(outcome(started, status, reason, headers, prepared.url, Vec::new(), false));
    }
    let mut body = Vec::new();
    let mut truncated = false;
    let mut frames = 0usize;
    loop {
        if frames >= MAX_FRAMES {
            truncated = true;
            break;
        }
        tokio::select! {
            biased;
            _ = &mut cancel => {
                let _ = write.send(Message::Close(None)).await;
                break;
            }
            outgoing = outbound.recv() => {
                let Some(text) = outgoing else { break };
                let (packet, event, data) = encode_outgoing(&namespace, &text);
                let (packet, cut) = clip(&packet);
                if cut {
                    truncated = true;
                }
                if write.send(Message::text(packet)).await.is_err() {
                    break;
                }
                emit(events, "out", &event, &data);
                frames += 1;
                push_transcript(&mut body, &mut truncated, &data);
            }
            incoming = read.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        match classify(text.as_str()) {
                            Incoming::Ping(pong) => {
                                if write.send(Message::text(pong)).await.is_err() {
                                    break;
                                }
                            }
                            Incoming::Event { event, data } => {
                                let (data, cut) = clip(&data);
                                if cut {
                                    truncated = true;
                                }
                                emit(events, "in", &event, &data);
                                frames += 1;
                                push_transcript(&mut body, &mut truncated, &data);
                            }
                            Incoming::Silent => {}
                        }
                    }
                    Some(Ok(Message::Binary(bytes))) => {
                        host::event(events, &serde_json::json!({
                            "kind": "frame",
                            "direction": "in",
                            "event": "",
                            "data": "",
                            "binary": true,
                            "size": bytes.len(),
                        }));
                        frames += 1;
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if write.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        let _ = write.send(Message::Close(None)).await;
                        break;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(error)) => return Err(map_transport(&error)),
                }
            }
        }
    }
    Ok(outcome(started, status, reason, headers, prepared.url, body, truncated))
}

fn outcome(started: Instant, status: u16, reason: String, headers: Vec<super::model::Field>, url: String, body: Vec<u8>, truncated: bool) -> HttpOutcome {
    let body_kind = if body.is_empty() { "empty" } else { "text" };
    HttpOutcome {
        status,
        reason,
        headers,
        final_url: url,
        redirects: 0,
        time_ms: started.elapsed().as_millis(),
        size: body.len(),
        truncated,
        body,
        body_kind: body_kind.to_string(),
        content_type: String::new(),
    }
}

pub(crate) fn connect_packet(namespace: &str) -> String {
    if namespace.is_empty() || namespace == "/" {
        "40".to_string()
    } else {
        format!("40{namespace},")
    }
}

pub(crate) fn encode_outgoing(namespace: &str, raw: &str) -> (String, String, String) {
    let parsed = serde_json::from_str::<serde_json::Value>(raw).unwrap_or_else(|_| serde_json::Value::String(raw.to_string()));
    let (event, data) = if let Some(object) = parsed.as_object().filter(|object| object.contains_key("event")) {
        let event = object.get("event").and_then(|value| value.as_str()).unwrap_or("message").to_string();
        let data = match object.get("data") {
            Some(serde_json::Value::String(text)) => serde_json::from_str::<serde_json::Value>(text).unwrap_or_else(|_| serde_json::Value::String(text.clone())),
            Some(other) => other.clone(),
            None => serde_json::Value::Null,
        };
        (event, data)
    } else {
        ("message".to_string(), parsed)
    };
    let payload = serde_json::to_string(&serde_json::json!([event, data])).unwrap_or_else(|_| "[]".to_string());
    let packet = if namespace.is_empty() || namespace == "/" {
        format!("42{payload}")
    } else {
        format!("42{namespace},{payload}")
    };
    let display = match data {
        serde_json::Value::String(text) => text,
        other => other.to_string(),
    };
    (packet, event, display)
}

enum Incoming {
    Ping(String),
    Event { event: String, data: String },
    Silent,
}

fn classify(packet: &str) -> Incoming {
    if let Some(rest) = packet.strip_prefix('2') {
        return Incoming::Ping(format!("3{rest}"));
    }
    if packet.starts_with('3') || packet.starts_with('0') || packet.starts_with('1') {
        return Incoming::Silent;
    }
    if let Some(body) = packet.strip_prefix("40") {
        return Incoming::Event { event: "connect".to_string(), data: payload_body(body).to_string() };
    }
    if let Some(body) = packet.strip_prefix("42") {
        return event_packet(body);
    }
    if let Some(body) = packet.strip_prefix("44") {
        return Incoming::Event { event: "error".to_string(), data: body.to_string() };
    }
    Incoming::Event { event: "message".to_string(), data: packet.to_string() }
}

fn event_packet(body: &str) -> Incoming {
    let json = payload_body(body);
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Incoming::Event { event: "message".to_string(), data: json.to_string() };
    };
    let Some(items) = value.as_array() else {
        return Incoming::Event { event: "message".to_string(), data: json.to_string() };
    };
    let event = items.first().and_then(|item| item.as_str()).unwrap_or("message").to_string();
    let data = match items.get(1) {
        Some(serde_json::Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    };
    Incoming::Event { event, data }
}

fn payload_body(body: &str) -> &str {
    if let Some(rest) = body.strip_prefix('/') {
        rest.split_once(',').map(|(_, json)| json).unwrap_or(body)
    } else {
        body
    }
}

fn emit(events: u64, direction: &str, event: &str, data: &str) {
    host::event(events, &serde_json::json!({
        "kind": "frame",
        "direction": direction,
        "event": event,
        "data": data,
    }));
}

fn push_transcript(body: &mut Vec<u8>, truncated: &mut bool, text: &str) {
    if *truncated {
        return;
    }
    if body.len() as u64 + text.len() as u64 + 1 > MAX_BODY {
        *truncated = true;
        return;
    }
    body.extend_from_slice(text.as_bytes());
    body.push(b'\n');
}

fn clip(text: &str) -> (String, bool) {
    if text.len() <= MAX_FRAME {
        return (text.to_string(), false);
    }
    let mut end = MAX_FRAME;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].to_string(), true)
}

#[cfg(test)]
mod tests {
    use super::{classify, connect_packet, encode_outgoing, Incoming};

    #[test]
    fn socketio_packets_keep_the_namespace_and_event_name() {
        assert_eq!(connect_packet("/"), "40");
        assert_eq!(connect_packet("/admin"), "40/admin,");
        let (packet, event, data) = encode_outgoing("/", r#"{"event":"chat","data":"{\"room\":1}"}"#);
        assert_eq!(packet, r#"42["chat",{"room":1}]"#);
        assert_eq!(event, "chat");
        assert_eq!(data, r#"{"room":1}"#);
        let (packet, _, _) = encode_outgoing("/admin", r#"{"event":"chat","data":"hi"}"#);
        assert_eq!(packet, r#"42/admin,["chat","hi"]"#);
        match classify(r#"42/admin,["chat","hi"]"#) {
            Incoming::Event { event, data } => {
                assert_eq!(event, "chat");
                assert_eq!(data, "hi");
            }
            _ => panic!("expected an event"),
        }
        match classify("2") {
            Incoming::Ping(pong) => assert_eq!(pong, "3"),
            _ => panic!("expected a ping"),
        }
    }
}
