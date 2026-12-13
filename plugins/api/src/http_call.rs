use std::time::{Duration, Instant};

use reqwest::header::{CONTENT_TYPE, COOKIE, HeaderName, HeaderValue, LOCATION};
use url::Url;

use super::check::has_header;
use super::error::{ApiError, map_transport};
use super::host;
use super::model::{Body, Field, HttpRequest, MAX_BODY, MAX_PREVIEW, MAX_REDIRECTS};
use super::origin::keeps_credentials;
use super::prepare::{PreparedBody, PreparedHttp, PreparedPart};

#[derive(Debug)]
pub struct HttpOutcome {
    pub status: u16,
    pub reason: String,
    pub headers: Vec<Field>,
    pub final_url: String,
    pub redirects: usize,
    pub time_ms: u128,
    pub size: usize,
    pub truncated: bool,
    pub body: Vec<u8>,
    pub body_kind: String,
    pub content_type: String,
}

pub async fn execute(
    prepared: PreparedHttp,
    events: u64,
    output: u64,
    ca_pem: Option<Vec<u8>>,
    cancel: tokio::sync::oneshot::Receiver<()>,
) -> Result<HttpOutcome, ApiError> {
    let started = Instant::now();
    let timeout = Duration::from_secs(prepared.timeout_seconds);
    let work = send_all(prepared, events, output, ca_pem);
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

pub(crate) async fn open_response(prepared: &PreparedHttp, ca_pem: Option<&[u8]>) -> Result<(reqwest::Response, Url, usize), ApiError> {
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(prepared.timeout_seconds))
        .danger_accept_invalid_certs(prepared.insecure_tls)
        .user_agent("Pixo/api");
    if let Some(pem) = ca_pem {
        let certificate = reqwest::Certificate::from_pem(pem).map_err(|_| ApiError::new("ca_invalid"))?;
        builder = builder.add_root_certificate(certificate);
    }
    let client = builder.build().map_err(|error| map_transport(&error))?;
    let mut method = prepared.method.clone();
    let mut url = Url::parse(&prepared.url).map_err(|_| ApiError::invalid())?;
    let mut headers = prepared.headers.clone();
    let mut body = prepared.body.clone();
    let mut redirects = 0usize;
    loop {
        let response = send_once(&client, &method, &url, &headers, &body).await?;
        let status = response.status();
        if prepared.follow_redirects && status.is_redirection() {
            if redirects >= MAX_REDIRECTS {
                return Err(ApiError::connect("other", Some("redirects".to_string())));
            }
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(ApiError::invalid)?;
            let next = url.join(location).map_err(|_| ApiError::invalid())?;
            if next.scheme() != "http" && next.scheme() != "https" {
                return Err(ApiError::new("unsupported_scheme"));
            }
            if !keeps_credentials(&url, &next) {
                headers.retain(|(name, _)| !name.eq_ignore_ascii_case("authorization") && !name.eq_ignore_ascii_case("cookie"));
            }
            let code = status.as_u16();
            if code == 301 || code == 302 || code == 303 {
                method = "GET".to_string();
                body = PreparedBody::Empty;
            }
            url = next;
            redirects += 1;
            continue;
        }
        return Ok((response, url, redirects));
    }
}

async fn send_all(prepared: PreparedHttp, events: u64, output: u64, ca_pem: Option<Vec<u8>>) -> Result<HttpOutcome, ApiError> {
    let (response, url, redirects) = open_response(&prepared, ca_pem.as_deref()).await?;
    read_response(response, url, redirects, output, events).await
}

async fn send_once(
    client: &reqwest::Client,
    method: &str,
    url: &Url,
    headers: &[(String, String)],
    body: &PreparedBody,
) -> Result<reqwest::Response, ApiError> {
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| ApiError::invalid())?;
    let mut builder = client.request(method, url.clone());
    for (name, value) in headers {
        let name = HeaderName::from_bytes(name.as_bytes()).map_err(|_| ApiError::invalid())?;
        let value = HeaderValue::from_str(value).map_err(|_| ApiError::invalid())?;
        builder = builder.header(name, value);
    }
    builder = match body {
        PreparedBody::Empty => builder,
        PreparedBody::Bytes(bytes) => builder.body(bytes.clone()),
        PreparedBody::Form(fields) => builder.form(fields),
        PreparedBody::File { path, content_type } => {
            let _ = content_type;
            let bytes = tokio::fs::read(path).await.map_err(|_| ApiError::with("file_missing", serde_json::json!({ "name": "file" })))?;
            if bytes.len() as u64 > MAX_BODY {
                return Err(ApiError::new("too_large"));
            }
            builder.body(bytes)
        }
        PreparedBody::Multipart(parts) => {
            let mut form = reqwest::multipart::Form::new();
            for part in parts {
                form = match part {
                    PreparedPart::Text { name, value } => form.text(name.clone(), value.clone()),
                    PreparedPart::File { name, path } => {
                        let file = reqwest::multipart::Part::file(path)
                            .await
                            .map_err(|_| ApiError::with("file_missing", serde_json::json!({ "name": name })))?;
                        form.part(name.clone(), file)
                    }
                };
            }
            builder.multipart(form)
        }
    };
    builder.send().await.map_err(|error| {
        if error.is_timeout() {
            ApiError::new("timeout")
        } else {
            map_transport(&error)
        }
    })
}

async fn read_response(response: reqwest::Response, url: Url, redirects: usize, output: u64, events: u64) -> Result<HttpOutcome, ApiError> {
    let status = response.status().as_u16();
    let reason = response.status().canonical_reason().unwrap_or("").to_string();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| Field {
            enabled: true,
            name: name.to_string(),
            value: value.to_str().unwrap_or("").to_string(),
            ..Field::default()
        })
        .collect::<Vec<_>>();
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    host::event(events, &serde_json::json!({
        "kind": "status",
        "status": status,
        "reason": reason,
        "headers": headers,
        "finalUrl": url.as_str(),
    }));
    let mut body = Vec::new();
    let mut truncated = false;
    let mut stream = response;
    while let Some(chunk) = stream.chunk().await.map_err(|error| map_transport(&error))? {
        if body.len() as u64 + chunk.len() as u64 > MAX_BODY {
            truncated = true;
            break;
        }
        if !host::stream(output, 0, &chunk) && output != 0 {
            break;
        }
        body.extend_from_slice(&chunk);
    }
    let body_kind = if body.is_empty() {
        "empty"
    } else if std::str::from_utf8(&body).is_ok() {
        if content_type.to_ascii_lowercase().contains("json") || serde_json::from_slice::<serde_json::Value>(&body).is_ok() {
            "json"
        } else {
            "text"
        }
    } else {
        "binary"
    };
    Ok(HttpOutcome {
        status,
        reason,
        headers,
        final_url: url.to_string(),
        redirects,
        time_ms: 0,
        size: body.len(),
        truncated,
        body,
        body_kind: body_kind.to_string(),
        content_type,
    })
}

pub fn preview(body: &[u8], kind: &str) -> String {
    if kind == "binary" || kind == "empty" {
        return String::new();
    }
    let end = body.len().min(MAX_PREVIEW);
    String::from_utf8_lossy(&body[..end]).to_string()
}

pub fn content_type_for(request: &HttpRequest) -> Option<String> {
    if has_header(&request.headers, "content-type") {
        return None;
    }
    match &request.body {
        Body::Json { .. } => Some("application/json; charset=utf-8".to_string()),
        Body::Text { content_type, .. } => Some(if content_type.is_empty() {
            "text/plain; charset=utf-8".to_string()
        } else {
            content_type.clone()
        }),
        Body::File { content_type, .. } if !content_type.is_empty() => Some(content_type.clone()),
        Body::File { .. } => Some("application/octet-stream".to_string()),
        _ => None,
    }
}

pub fn history_headers(headers: &[Field]) -> Vec<Field> {
    headers
        .iter()
        .map(|field| {
            let mut field = field.clone();
            if field.name.eq_ignore_ascii_case(COOKIE.as_str()) || field.name.eq_ignore_ascii_case("set-cookie") {
                field.value = "•••".to_string();
            }
            field
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn serve(response: &'static str) -> std::net::SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let _ = stream.read(&mut buf).await;
            let _ = stream.write_all(response.as_bytes()).await;
        });
        addr
    }

    fn prepared(url: &str, header: Option<(&str, &str)>) -> PreparedHttp {
        PreparedHttp {
            method: "GET".to_string(),
            url: url.to_string(),
            headers: header.into_iter().map(|(name, value)| (name.to_string(), value.to_string())).collect(),
            body: PreparedBody::Empty,
            timeout_seconds: 5,
            follow_redirects: true,
            insecure_tls: false,
        }
    }

    #[tokio::test]
    async fn records_status_and_body_from_a_local_server() {
        let addr = serve("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}").await;
        let (_cancel_tx, cancel_rx) = tokio::sync::oneshot::channel();
        let outcome = execute(prepared(&format!("http://{addr}/users"), None), 0, 0, None, cancel_rx).await.unwrap();
        assert_eq!(outcome.status, 200);
        assert_eq!(outcome.body, br#"{"ok":true}"#);
        assert_eq!(outcome.body_kind, "json");
    }

    #[tokio::test]
    async fn drops_authorization_when_a_redirect_changes_port() {
        let land = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let land_addr = land.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = land.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap();
            let text = String::from_utf8_lossy(&buf[..n]);
            let auth = text.lines().find(|line| line.to_ascii_lowercase().starts_with("authorization:")).unwrap_or("Authorization: ");
            let body = auth.split_once(':').map(|(_, value)| value.trim()).unwrap_or("").to_string();
            let response = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = stream.write_all(response.as_bytes()).await;
        });
        let start = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let start_addr = start.local_addr().unwrap();
        let location = format!("http://{land_addr}/land");
        tokio::spawn(async move {
            let (mut stream, _) = start.accept().await.unwrap();
            let mut buf = vec![0u8; 1024];
            let _ = stream.read(&mut buf).await;
            let response = format!("HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(response.as_bytes()).await;
        });
        let (_cancel_tx, cancel_rx) = tokio::sync::oneshot::channel();
        let outcome = execute(prepared(&format!("http://{start_addr}/start"), Some(("Authorization", "Bearer secret"))), 0, 0, None, cancel_rx)
            .await
            .unwrap();
        assert_eq!(outcome.status, 200);
        assert_eq!(String::from_utf8(outcome.body).unwrap(), "");
    }
}
