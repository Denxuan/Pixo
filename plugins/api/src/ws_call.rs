use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use rustls::ClientConfig;
use rustls::pki_types::{CertificateDer, ServerName};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async_tls_with_config, Connector};

use super::error::{ApiError, map_transport};
use super::host;
use super::http_call::HttpOutcome;
use super::model::{Field, MAX_BODY};
use super::prepare::PreparedHttp;

const MAX_FRAME: usize = 64 * 1024;
const MAX_FRAMES: usize = 2000;

pub async fn execute(
    prepared: PreparedHttp,
    ca_pem: Option<Vec<u8>>,
    events: u64,
    mut outbound: tokio::sync::mpsc::UnboundedReceiver<String>,
    mut cancel: tokio::sync::oneshot::Receiver<()>,
) -> Result<HttpOutcome, ApiError> {
    let started = Instant::now();
    let opened = connect(&prepared, ca_pem).await?;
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
                let (data, cut) = clip(&text);
                if cut {
                    truncated = true;
                }
                if write.send(Message::text(data.clone())).await.is_err() {
                    break;
                }
                emit_frame(events, "out", &data);
                frames += 1;
                push_transcript(&mut body, &mut truncated, &data);
            }
            incoming = read.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        let (data, cut) = clip(text.as_str());
                        if cut {
                            truncated = true;
                        }
                        emit_frame(events, "in", &data);
                        frames += 1;
                        push_transcript(&mut body, &mut truncated, &data);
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
    let body_kind = if body.is_empty() { "empty" } else { "text" };
    Ok(HttpOutcome {
        status,
        reason,
        headers,
        final_url: prepared.url,
        redirects: 0,
        time_ms: started.elapsed().as_millis(),
        size: body.len(),
        truncated,
        body,
        body_kind: body_kind.to_string(),
        content_type: String::new(),
    })
}

pub(crate) struct OpenedSocket {
    pub socket: tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    pub status: u16,
    pub reason: String,
    pub headers: Vec<Field>,
}

pub(crate) async fn connect(prepared: &PreparedHttp, ca_pem: Option<Vec<u8>>) -> Result<OpenedSocket, ApiError> {
    let secure = prepared.url.to_ascii_lowercase().starts_with("wss://");
    if !secure && !prepared.url.to_ascii_lowercase().starts_with("ws://") {
        return Err(ApiError::new("socket_scheme"));
    }
    let mut request = prepared.url.clone().into_client_request().map_err(|_| ApiError::invalid())?;
    for (name, value) in &prepared.headers {
        if hop(name) {
            continue;
        }
        let header_name = HeaderName::from_bytes(name.as_bytes()).map_err(|_| ApiError::invalid())?;
        let header_value = HeaderValue::from_str(value).map_err(|_| ApiError::invalid())?;
        request.headers_mut().insert(header_name, header_value);
    }
    let connector = if secure {
        Some(Connector::Rustls(tls_config(prepared.insecure_tls, ca_pem.as_deref())?))
    } else {
        None
    };
    let config = WebSocketConfig::default().max_message_size(Some(MAX_FRAME)).max_frame_size(Some(MAX_FRAME));
    let pending = connect_async_tls_with_config(request, Some(config), false, connector);
    let (socket, response) = tokio::time::timeout(Duration::from_secs(prepared.timeout_seconds), pending)
        .await
        .map_err(|_| ApiError::new("timeout"))?
        .map_err(|error| map_transport(&error))?;
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| Field {
            name: name.to_string(),
            value: value.to_str().unwrap_or("").to_string(),
            ..Field::default()
        })
        .collect();
    Ok(OpenedSocket {
        socket,
        status: response.status().as_u16(),
        reason: response.status().canonical_reason().unwrap_or("").to_string(),
        headers,
    })
}

fn emit_frame(events: u64, direction: &str, data: &str) {
    host::event(events, &serde_json::json!({
        "kind": "frame",
        "direction": direction,
        "event": "",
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

fn hop(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "connection" | "upgrade" | "host" | "sec-websocket-key" | "sec-websocket-version"
    )
}

fn tls_config(insecure: bool, ca_pem: Option<&[u8]>) -> Result<Arc<ClientConfig>, ApiError> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut roots = rustls::RootCertStore::empty();
    let native = rustls_native_certs::load_native_certs();
    for cert in native.certs {
        let _ = roots.add(cert);
    }
    if let Some(pem) = ca_pem {
        let mut cursor = std::io::Cursor::new(pem);
        for cert in rustls_pemfile::certs(&mut cursor) {
            let cert = cert.map_err(|_| ApiError::new("ca_invalid"))?;
            roots.add(cert).map_err(|_| ApiError::new("ca_invalid"))?;
        }
    }
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = if insecure {
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|_| ApiError::new("storage"))?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(SkipVerify))
            .with_no_client_auth()
    } else {
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|_| ApiError::new("storage"))?
            .with_root_certificates(roots)
            .with_no_client_auth()
    };
    Ok(Arc::new(config))
}

#[derive(Debug)]
struct SkipVerify;

impl rustls::client::danger::ServerCertVerifier for SkipVerify {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &rustls::crypto::ring::default_provider().signature_verification_algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &rustls::crypto::ring::default_provider().signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}
