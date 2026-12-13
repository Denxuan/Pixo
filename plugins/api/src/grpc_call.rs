use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper_util::rt::{TokioExecutor, TokioIo};
use rustls::ClientConfig;
use rustls::pki_types::{CertificateDer, ServerName};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

use super::error::{ApiError, map_transport};
use super::host;
use super::model::{MAX_BODY, MAX_GRPC_MESSAGES, MAX_PREVIEW};
use super::prepare::PreparedGrpc;
use super::proto::{self, decode_message};

#[derive(Debug)]
pub struct GrpcOutcome {
    pub status: i32,
    pub message: String,
    pub time_ms: u128,
    pub messages: Vec<serde_json::Value>,
    pub truncated: bool,
}

pub async fn execute(
    prepared: PreparedGrpc,
    output_descriptor: prost_reflect::MessageDescriptor,
    request_bytes: Vec<u8>,
    server_streaming: bool,
    events: u64,
    ca_pem: Option<Vec<u8>>,
    cancel: tokio::sync::oneshot::Receiver<()>,
) -> Result<GrpcOutcome, ApiError> {
    let started = Instant::now();
    let timeout = Duration::from_secs(prepared.timeout_seconds);
    let work = call(prepared, output_descriptor, request_bytes, server_streaming, events, ca_pem);
    tokio::pin!(work);
    tokio::select! {
        _ = cancel => Err(ApiError::new("cancelled")),
        result = tokio::time::timeout(timeout, &mut work) => {
            match result {
                Ok(inner) => inner.map(|mut outcome| {
                    outcome.time_ms = started.elapsed().as_millis();
                    outcome
                }),
                Err(_) => Err(ApiError::new("timeout")),
            }
        }
    }
}

async fn call(
    prepared: PreparedGrpc,
    output: prost_reflect::MessageDescriptor,
    request_bytes: Vec<u8>,
    _server_streaming: bool,
    events: u64,
    ca_pem: Option<Vec<u8>>,
) -> Result<GrpcOutcome, ApiError> {
    let tcp = TcpStream::connect((prepared.host.as_str(), prepared.port))
        .await
        .map_err(|error| map_transport(&error))?;
    if prepared.tls {
        let config = tls_config(prepared.insecure_tls, ca_pem.as_deref())?;
        let name = ServerName::try_from(prepared.host.clone()).map_err(|_| ApiError::invalid())?;
        let stream = TlsConnector::from(config).connect(name, tcp).await.map_err(|error| map_transport(&error))?;
        return exchange(TokioIo::new(stream), prepared, output, request_bytes, events).await;
    }
    exchange(TokioIo::new(tcp), prepared, output, request_bytes, events).await
}

async fn exchange<I>(
    io: I,
    prepared: PreparedGrpc,
    output: prost_reflect::MessageDescriptor,
    request_bytes: Vec<u8>,
    events: u64,
) -> Result<GrpcOutcome, ApiError>
where
    I: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
{
    let (mut sender, connection) = hyper::client::conn::http2::Builder::new(TokioExecutor::new())
        .handshake(io)
        .await
        .map_err(|error| map_transport(&error))?;
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let authority = if prepared.host.contains(':') {
        format!("[{}]:{}", prepared.host, prepared.port)
    } else {
        format!("{}:{}", prepared.host, prepared.port)
    };
    let mut request = hyper::Request::builder()
        .method(hyper::Method::POST)
        .uri(format!("http://{authority}/{}/{}", prepared.service, prepared.method))
        .header("content-type", "application/grpc")
        .header("te", "trailers")
        .header("user-agent", "Pixo/api")
        .header("grpc-timeout", format!("{}S", prepared.timeout_seconds.min(99_999_999)))
        .body(Full::new(Bytes::from(frame(&request_bytes))))
        .map_err(|_| ApiError::invalid())?;
    for (name, value) in &prepared.metadata {
        request.headers_mut().insert(
            hyper::header::HeaderName::from_bytes(name.as_bytes()).map_err(|_| ApiError::invalid())?,
            hyper::header::HeaderValue::from_str(value).map_err(|_| ApiError::invalid())?,
        );
    }
    let response = sender.send_request(request).await.map_err(|error| map_transport(&error))?;
    read_grpc(response, output, events).await
}

async fn read_grpc(response: hyper::Response<Incoming>, output: prost_reflect::MessageDescriptor, events: u64) -> Result<GrpcOutcome, ApiError> {
    let mut status = header_status(response.headers());
    let mut message = header_message(response.headers());
    let mut pending = Vec::new();
    let mut messages = Vec::new();
    let mut size = 0usize;
    let mut truncated = false;
    let mut body = response.into_body();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|error| map_transport(&error))?;
        if frame.is_data() {
            let data = frame.into_data().map_err(|_| ApiError::new("unknown"))?;
            pending.extend_from_slice(&data);
            loop {
                if pending.len() < 5 {
                    break;
                }
                let compressed = pending[0];
                let len = u32::from_be_bytes(pending[1..5].try_into().unwrap()) as usize;
                if pending.len() < 5 + len {
                    break;
                }
                if compressed != 0 {
                    return Err(ApiError::connect("other", Some("compressed grpc frame".to_string())));
                }
                let bytes: Vec<u8> = pending.drain(..5 + len).skip(5).collect();
                if messages.len() >= MAX_GRPC_MESSAGES || size + bytes.len() > MAX_BODY as usize {
                    truncated = true;
                    break;
                }
                size += bytes.len();
                let json = decode_message(&output, &bytes)?;
                host::event(events, &serde_json::json!({ "kind": "message", "json": json, "index": messages.len() }));
                messages.push(json);
            }
            if truncated {
                break;
            }
        } else if let Ok(trailers) = frame.into_trailers() {
            if let Some(value) = header_status(&trailers) {
                status = Some(value);
            }
            let trailer_message = header_message(&trailers);
            if !trailer_message.is_empty() {
                message = trailer_message;
            }
        }
    }
    let status = status.unwrap_or(0);
    host::event(events, &serde_json::json!({ "kind": "trailer", "grpcStatus": status, "grpcMessage": message }));
    Ok(GrpcOutcome {
        status,
        message,
        time_ms: 0,
        messages,
        truncated,
    })
}

pub fn frame(message: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + message.len());
    out.push(0);
    out.extend_from_slice(&(message.len() as u32).to_be_bytes());
    out.extend_from_slice(message);
    out
}

pub fn preview(messages: &[serde_json::Value]) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    let mut size = 0usize;
    for message in messages.iter().take(20) {
        let text = message.to_string();
        if size + text.len() > MAX_PREVIEW && !out.is_empty() {
            break;
        }
        size += text.len();
        out.push(message.clone());
    }
    out
}

fn header_status(headers: &hyper::HeaderMap) -> Option<i32> {
    headers
        .get("grpc-status")
        .and_then(|value| value.to_str().ok())
        .and_then(|text| text.parse().ok())
}

fn header_message(headers: &hyper::HeaderMap) -> String {
    headers
        .get("grpc-message")
        .and_then(|value| value.to_str().ok())
        .map(percent_decode)
        .unwrap_or_default()
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or(""), 16) {
                out.push(value);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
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
    let mut config = config;
    config.alpn_protocols = vec![b"h2".to_vec()];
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::{compile, encode_request, install_well_known};
    use http_body::Frame;
    use hyper::service::service_fn;
    use std::convert::Infallible;
    use std::pin::Pin;
    use std::task::{Context, Poll};

    struct GrpcBody {
        chunks: Vec<Bytes>,
        trailers: hyper::HeaderMap,
    }

    impl http_body::Body for GrpcBody {
        type Data = Bytes;
        type Error = Infallible;

        fn poll_frame(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
            let this = self.get_mut();
            if !this.chunks.is_empty() {
                return Poll::Ready(Some(Ok(Frame::data(this.chunks.remove(0)))));
            }
            if !this.trailers.is_empty() {
                return Poll::Ready(Some(Ok(Frame::trailers(std::mem::take(&mut this.trailers)))));
            }
            Poll::Ready(None)
        }
    }

    fn proto_pool() -> (prost_reflect::DescriptorPool, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("pixo-api-grpc-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let _ = std::fs::remove_dir_all(&dir);
        let well_known = install_well_known(&dir).unwrap();
        let proto = dir.join("echo.proto");
        std::fs::write(
            &proto,
            "syntax = \"proto3\";\npackage demo;\nservice Echo {\n  rpc Once(Note) returns (Note);\n  rpc Many(Note) returns (stream Note);\n}\nmessage Note { string text = 1; }\n",
        )
        .unwrap();
        let pool = compile(&[proto], &[well_known, dir.clone()]).unwrap();
        (pool, dir)
    }

    async fn serve(body: GrpcBody) -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let io = TokioIo::new(stream);
            let service = service_fn(move |request: hyper::Request<Incoming>| {
                let body = GrpcBody {
                    chunks: body_chunks(&body),
                    trailers: body.trailers.clone(),
                };
                async move {
                    let _ = request.into_body().collect().await;
                    let response = hyper::Response::builder()
                        .header("content-type", "application/grpc")
                        .body(body)
                        .unwrap();
                    Ok::<_, Infallible>(response)
                }
            });
            let _ = hyper::server::conn::http2::Builder::new(TokioExecutor::new())
                .serve_connection(io, service)
                .await;
        });
        port
    }

    fn body_chunks(body: &GrpcBody) -> Vec<Bytes> {
        body.chunks.clone()
    }

    fn note(text: &str) -> Vec<u8> {
        let (pool, dir) = proto_pool();
        let method = proto::find_method(&pool, "demo.Echo", "Once").unwrap();
        let bytes = encode_request(&method, &format!("{{\"text\":\"{text}\"}}")).unwrap();
        let _ = std::fs::remove_dir_all(dir);
        frame(&bytes)
    }

    #[tokio::test]
    async fn unary_call_returns_one_message() {
        let payload = note("hi");
        let mut trailers = hyper::HeaderMap::new();
        trailers.insert("grpc-status", "0".parse().unwrap());
        let port = serve(GrpcBody {
            chunks: vec![Bytes::from(payload.clone())],
            trailers,
        })
        .await;
        let (pool, dir) = proto_pool();
        let method = proto::find_method(&pool, "demo.Echo", "Once").unwrap();
        let request = encode_request(&method, "{\"text\":\"hi\"}").unwrap();
        let (_tx, rx) = tokio::sync::oneshot::channel();
        let outcome = execute(
            PreparedGrpc {
                host: "127.0.0.1".to_string(),
                port,
                tls: false,
                insecure_tls: false,
                service: "demo.Echo".to_string(),
                method: "Once".to_string(),
                metadata: Vec::new(),
                json: "{}".to_string(),
                proto_set_id: 1,
                timeout_seconds: 5,
            },
            method.output(),
            request,
            false,
            0,
            None,
            rx,
        )
        .await
        .unwrap();
        assert_eq!(outcome.status, 0);
        assert_eq!(outcome.messages.len(), 1);
        assert_eq!(outcome.messages[0]["text"], "hi");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn server_stream_returns_two_messages() {
        let first = note("one");
        let second = note("two");
        let mut trailers = hyper::HeaderMap::new();
        trailers.insert("grpc-status", "0".parse().unwrap());
        let port = serve(GrpcBody {
            chunks: vec![Bytes::from(first), Bytes::from(second)],
            trailers,
        })
        .await;
        let (pool, dir) = proto_pool();
        let method = proto::find_method(&pool, "demo.Echo", "Many").unwrap();
        let request = encode_request(&method, "{\"text\":\"hi\"}").unwrap();
        let (_tx, rx) = tokio::sync::oneshot::channel();
        let outcome = execute(
            PreparedGrpc {
                host: "127.0.0.1".to_string(),
                port,
                tls: false,
                insecure_tls: false,
                service: "demo.Echo".to_string(),
                method: "Many".to_string(),
                metadata: Vec::new(),
                json: "{}".to_string(),
                proto_set_id: 1,
                timeout_seconds: 5,
            },
            method.output(),
            request,
            true,
            0,
            None,
            rx,
        )
        .await
        .unwrap();
        assert_eq!(outcome.messages.len(), 2);
        assert_eq!(outcome.messages[0]["text"], "one");
        assert_eq!(outcome.messages[1]["text"], "two");
        let _ = std::fs::remove_dir_all(dir);
    }
}
