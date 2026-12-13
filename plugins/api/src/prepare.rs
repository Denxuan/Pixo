use std::collections::BTreeMap;
use std::path::PathBuf;

use url::Url;

use super::check::{check_headers, check_pairs, has_header, normalize_method, parse_grpc_address, parse_http_url};
use super::error::ApiError;
use super::model::{Auth, Body, Document, Field, GrpcRequest, HttpRequest, MAX_BODY, Part, timeout_ok};
use super::vars::{self, Binding};

#[derive(Clone, Debug)]
pub struct PreparedHttp {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: PreparedBody,
    pub timeout_seconds: u64,
    pub follow_redirects: bool,
    pub insecure_tls: bool,
}

#[derive(Clone, Debug)]
pub enum PreparedBody {
    Empty,
    Bytes(Vec<u8>),
    Form(Vec<(String, String)>),
    Multipart(Vec<PreparedPart>),
    File { content_type: Option<String>, path: PathBuf },
}

#[derive(Clone, Debug)]
pub enum PreparedPart {
    Text { name: String, value: String },
    File { name: String, path: PathBuf },
}

#[derive(Clone, Debug)]
pub struct PreparedGrpc {
    pub host: String,
    pub port: u16,
    pub tls: bool,
    pub insecure_tls: bool,
    pub service: String,
    pub method: String,
    pub metadata: Vec<(String, String)>,
    pub json: String,
    pub proto_set_id: i64,
    pub timeout_seconds: u64,
}

pub fn prepare_http(request: &HttpRequest, vars: &BTreeMap<String, Binding>, auth_secret: &str) -> Result<(PreparedHttp, HttpRequest), ApiError> {
    if !timeout_ok(request.timeout_seconds) {
        return Err(ApiError::invalid());
    }
    let mut redacted = request.clone();
    redacted.url = vars::apply(&request.url, vars, true)?;
    let url_text = vars::apply(&request.url, vars, false)?;
    let mut url = parse_http_url(&url_text)?;
    redacted.query = redact_fields(&request.query, vars)?;
    let query = resolve_fields(&request.query, vars, false)?;
    append_query(&mut url, &query)?;
    check_pairs(&request.query, false)?;
    check_headers(&request.headers)?;
    redacted.headers = redact_fields(&request.headers, vars)?;
    let mut headers = resolve_fields(&request.headers, vars, false)?;
    if matches!(request.body, Body::Multipart { .. }) && has_header(&request.headers, "content-type") {
        return Err(ApiError::invalid());
    }
    let body = prepare_body(&request.body, vars, &mut redacted)?;
    apply_auth(&request.auth, auth_secret, &mut headers, &mut url)?;
    redact_sensitive_headers(&mut redacted.headers);
    redacted.url = redacted_url(request, vars)?;
    if url.as_str().len() > super::model::MAX_URL {
        return Err(ApiError::invalid());
    }
    Ok((
        PreparedHttp {
            method: normalize_method(&request.method)?,
            url: url.to_string(),
            headers,
            body,
            timeout_seconds: request.timeout_seconds,
            follow_redirects: request.follow_redirects,
            insecure_tls: request.insecure_tls,
        },
        redacted,
    ))
}

pub fn prepare_grpc(request: &GrpcRequest, vars: &BTreeMap<String, Binding>, auth_secret: &str) -> Result<(PreparedGrpc, GrpcRequest), ApiError> {
    if !timeout_ok(request.timeout_seconds) {
        return Err(ApiError::invalid());
    }
    let mut redacted = request.clone();
    redacted.address = vars::apply(&request.address, vars, true)?;
    let address = vars::apply(&request.address, vars, false)?;
    let (host, port) = parse_grpc_address(&address)?;
    check_headers(&request.metadata)?;
    redacted.metadata = redact_fields(&request.metadata, vars)?;
    let mut metadata = resolve_fields(&request.metadata, vars, false)?;
    redacted.json = vars::apply(&request.json, vars, true)?;
    let json = vars::apply(&request.json, vars, false)?;
    apply_metadata_auth(&request.auth, auth_secret, &mut metadata)?;
    redact_sensitive_headers(&mut redacted.metadata);
    if request.service.is_empty() || request.method.is_empty() || request.proto_set_id <= 0 {
        return Err(ApiError::invalid());
    }
    Ok((
        PreparedGrpc {
            host,
            port,
            tls: request.tls,
            insecure_tls: request.insecure_tls,
            service: request.service.clone(),
            method: request.method.clone(),
            metadata,
            json,
            proto_set_id: request.proto_set_id,
            timeout_seconds: request.timeout_seconds,
        },
        redacted,
    ))
}

pub fn redacted_document(document: &Document, vars: &BTreeMap<String, Binding>, auth_secret: &str) -> Result<Document, ApiError> {
    match document.protocol.as_str() {
        "http" => {
            let http = document.http.clone().ok_or_else(ApiError::invalid)?;
            let (_, redacted) = prepare_http(&http, vars, auth_secret)?;
            Ok(Document {
                protocol: "http".to_string(),
                http: Some(redacted),
                grpc: None,
            })
        }
        "grpc" => {
            let grpc = document.grpc.clone().ok_or_else(ApiError::invalid)?;
            let (_, redacted) = prepare_grpc(&grpc, vars, auth_secret)?;
            Ok(Document {
                protocol: "grpc".to_string(),
                http: None,
                grpc: Some(redacted),
            })
        }
        _ => Err(ApiError::invalid()),
    }
}

fn prepare_body(body: &Body, vars: &BTreeMap<String, Binding>, redacted: &mut HttpRequest) -> Result<PreparedBody, ApiError> {
    match body {
        Body::None => Ok(PreparedBody::Empty),
        Body::Json { text } => {
            let live = vars::apply(text, vars, false)?;
            if let Body::Json { text } = &mut redacted.body {
                *text = vars::apply(text, vars, true)?;
            }
            check_len(live.len() as u64)?;
            Ok(PreparedBody::Bytes(live.into_bytes()))
        }
        Body::Text { text, .. } => {
            let live = vars::apply(text, vars, false)?;
            if let Body::Text { text, .. } = &mut redacted.body {
                *text = vars::apply(text, vars, true)?;
            }
            check_len(live.len() as u64)?;
            Ok(PreparedBody::Bytes(live.into_bytes()))
        }
        Body::Form { fields } => {
            check_pairs(fields, false)?;
            if let Body::Form { fields } = &mut redacted.body {
                *fields = redact_fields(fields, vars)?;
            }
            let live = resolve_fields(fields, vars, false)?;
            let size: usize = live.iter().map(|(name, value)| name.len() + value.len()).sum();
            check_len(size as u64)?;
            Ok(PreparedBody::Form(live))
        }
        Body::Multipart { fields } => {
            let mut parts = Vec::new();
            let mut redacted_parts = Vec::new();
            let mut size = 0u64;
            for field in fields {
                match field {
                    Part::Text { enabled, name, value } if *enabled && !name.is_empty() => {
                        let live = vars::apply(value, vars, false)?;
                        size += live.len() as u64;
                        parts.push(PreparedPart::Text { name: name.clone(), value: live });
                        redacted_parts.push(Part::Text {
                            enabled: true,
                            name: name.clone(),
                            value: vars::apply(value, vars, true)?,
                        });
                    }
                    Part::File { enabled, name, path } if *enabled && !name.is_empty() => {
                        size += file_len(path, name)?;
                        parts.push(PreparedPart::File {
                            name: name.clone(),
                            path: PathBuf::from(path),
                        });
                        redacted_parts.push(field.clone());
                    }
                    other => redacted_parts.push(other.clone()),
                }
            }
            check_len(size)?;
            redacted.body = Body::Multipart { fields: redacted_parts };
            Ok(PreparedBody::Multipart(parts))
        }
        Body::File { path, content_type } => {
            let size = file_len(path, "file")?;
            check_len(size)?;
            Ok(PreparedBody::File {
                content_type: if content_type.is_empty() { None } else { Some(content_type.clone()) },
                path: PathBuf::from(path),
            })
        }
    }
}

fn file_len(path: &str, name: &str) -> Result<u64, ApiError> {
    let meta = std::fs::metadata(path).map_err(|_| ApiError::with("file_missing", serde_json::json!({ "name": name })))?;
    if !meta.is_file() {
        return Err(ApiError::with("file_missing", serde_json::json!({ "name": name })));
    }
    Ok(meta.len())
}

fn check_len(size: u64) -> Result<(), ApiError> {
    if size > MAX_BODY { Err(ApiError::new("too_large")) } else { Ok(()) }
}

fn resolve_fields(fields: &[Field], vars: &BTreeMap<String, Binding>, redact: bool) -> Result<Vec<(String, String)>, ApiError> {
    let mut out = Vec::new();
    for field in fields {
        if !field.enabled || field.name.is_empty() {
            continue;
        }
        out.push((field.name.clone(), vars::apply(&field.value, vars, redact)?));
    }
    Ok(out)
}

fn redact_fields(fields: &[Field], vars: &BTreeMap<String, Binding>) -> Result<Vec<Field>, ApiError> {
    let mut out = Vec::new();
    for field in fields {
        let mut next = field.clone();
        if field.enabled && !field.name.is_empty() {
            next.value = vars::apply(&field.value, vars, true)?;
        }
        out.push(next);
    }
    Ok(out)
}

fn append_query(url: &mut Url, query: &[(String, String)]) -> Result<(), ApiError> {
    if query.is_empty() {
        return Ok(());
    }
    let mut pairs: Vec<(String, String)> = url.query_pairs().map(|(key, value)| (key.into_owned(), value.into_owned())).collect();
    pairs.extend(query.iter().cloned());
    if pairs.len() > super::model::MAX_HEADERS {
        return Err(ApiError::invalid());
    }
    let mut serializer = url.query_pairs_mut();
    serializer.clear();
    for (key, value) in pairs {
        serializer.append_pair(&key, &value);
    }
    Ok(())
}

fn apply_auth(auth: &Auth, secret: &str, headers: &mut Vec<(String, String)>, url: &mut Url) -> Result<(), ApiError> {
    if !auth.needs_secret() {
        return Ok(());
    }
    if secret.is_empty() {
        return Err(ApiError::with("secret_missing", serde_json::json!({ "name": "auth" })));
    }
    if secret.len() > super::model::SECRET_MAX {
        return Err(ApiError::invalid());
    }
    match auth {
        Auth::None => Ok(()),
        Auth::Basic { username } => {
            let token = base64_encode(format!("{username}:{secret}").as_bytes());
            replace_header(headers, "authorization", &format!("Basic {token}"));
            Ok(())
        }
        Auth::Bearer => {
            replace_header(headers, "authorization", &format!("Bearer {secret}"));
            Ok(())
        }
        Auth::Apikey { location, name } => {
            if name.is_empty() {
                return Err(ApiError::invalid());
            }
            if location == "query" {
                append_query(url, &[(name.clone(), secret.to_string())])?;
            } else if location == "header" {
                replace_header(headers, name, secret);
            } else {
                return Err(ApiError::invalid());
            }
            Ok(())
        }
    }
}

fn apply_metadata_auth(auth: &Auth, secret: &str, metadata: &mut Vec<(String, String)>) -> Result<(), ApiError> {
    if !auth.needs_secret() {
        return Ok(());
    }
    if secret.is_empty() {
        return Err(ApiError::with("secret_missing", serde_json::json!({ "name": "auth" })));
    }
    match auth {
        Auth::Basic { username } => {
            let token = base64_encode(format!("{username}:{secret}").as_bytes());
            replace_header(metadata, "authorization", &format!("Basic {token}"));
        }
        Auth::Bearer => replace_header(metadata, "authorization", &format!("Bearer {secret}")),
        Auth::Apikey { location, name } => {
            if location != "header" || name.is_empty() {
                return Err(ApiError::invalid());
            }
            replace_header(metadata, name, secret);
        }
        Auth::None => {}
    }
    Ok(())
}

fn replace_header(headers: &mut Vec<(String, String)>, name: &str, value: &str) {
    headers.retain(|(existing, _)| !existing.eq_ignore_ascii_case(name));
    headers.push((name.to_string(), value.to_string()));
}

fn redact_sensitive_headers(fields: &mut [Field]) {
    for field in fields {
        if field.name.eq_ignore_ascii_case("authorization") || field.name.eq_ignore_ascii_case("cookie") {
            field.value = "•••".to_string();
        }
    }
}

fn redacted_url(request: &HttpRequest, vars: &BTreeMap<String, Binding>) -> Result<String, ApiError> {
    let text = vars::apply(&request.url, vars, true)?;
    let Ok(mut url) = parse_http_url(&text) else {
        return Ok(text);
    };
    append_query(&mut url, &resolve_fields(&request.query, vars, true)?)?;
    if let Auth::Apikey { location, name } = &request.auth {
        if location == "query" && !name.is_empty() {
            append_query(&mut url, &[(name.clone(), "•••".to_string())])?;
        }
    }
    Ok(url.to_string())
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut index = 0;
    while index + 3 <= bytes.len() {
        let chunk = ((bytes[index] as u32) << 16) | ((bytes[index + 1] as u32) << 8) | bytes[index + 2] as u32;
        out.push(TABLE[((chunk >> 18) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 12) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 6) & 63) as usize] as char);
        out.push(TABLE[(chunk & 63) as usize] as char);
        index += 3;
    }
    if index < bytes.len() {
        let remain = bytes.len() - index;
        let mut chunk = (bytes[index] as u32) << 16;
        if remain == 2 {
            chunk |= (bytes[index + 1] as u32) << 8;
        }
        out.push(TABLE[((chunk >> 18) & 63) as usize] as char);
        out.push(TABLE[((chunk >> 12) & 63) as usize] as char);
        if remain == 2 {
            out.push(TABLE[((chunk >> 6) & 63) as usize] as char);
            out.push('=');
        } else {
            out.push('=');
            out.push('=');
        }
    }
    out
}
