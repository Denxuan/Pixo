use std::collections::BTreeMap;
use std::path::PathBuf;

use url::Url;

use super::check::{check_headers, check_pairs, has_header, normalize_method, parse_grpc_address, parse_http_url};
use super::error::ApiError;
use super::model::{Auth, Body, Document, Field, Globals, GrpcRequest, HttpRequest, JarCookie, MAX_BODY, Part, timeout_ok};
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

pub fn prepare_http(request: &HttpRequest, vars: &BTreeMap<String, Binding>, auth_secret: &str, base_url: &str) -> Result<(PreparedHttp, HttpRequest), ApiError> {
    if !timeout_ok(request.timeout_seconds) {
        return Err(ApiError::invalid());
    }
    let mut redacted = request.clone();
    let live_url = apply_path_fields(&vars::apply(&request.url, vars, false)?, &request.path, vars, false)?;
    let hidden_url = apply_path_fields(&vars::apply(&request.url, vars, true)?, &request.path, vars, true)?;
    let url_text = join_base(&vars::apply(base_url, vars, false)?, &live_url)?;
    let hidden = join_base(&vars::apply(base_url, vars, true)?, &hidden_url).unwrap_or(hidden_url);
    let mut url = parse_http_url(&url_text)?;
    redacted.query = redact_fields(&request.query, vars)?;
    let query = resolve_fields(&request.query, vars, false)?;
    append_query(&mut url, &query)?;
    check_pairs(&request.query, false)?;
    check_headers(&request.headers)?;
    redacted.headers = redact_fields(&request.headers, vars)?;
    redacted.path = redact_fields(&request.path, vars)?;
    let mut headers = resolve_fields(&request.headers, vars, false)?;
    apply_cookies(&request.cookies, vars, &mut headers, &mut redacted)?;
    if matches!(request.body, Body::Multipart { .. }) && has_header(&request.headers, "content-type") {
        return Err(ApiError::invalid());
    }
    let body = prepare_body(&request.body, vars, &mut redacted)?;
    apply_auth(&request.auth, auth_secret, &mut headers, &mut url)?;
    redact_sensitive_headers(&mut redacted.headers);
    redacted.url = redacted_url(&hidden, request, vars)?;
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

pub fn prepare_websocket(request: &HttpRequest, vars: &BTreeMap<String, Binding>, auth_secret: &str, base_url: &str) -> Result<(PreparedHttp, HttpRequest), ApiError> {
    let secure = socket_secure(&request.url)?;
    let mut request = request.clone();
    request.method = "GET".to_string();
    request.body = Body::None;
    request.follow_redirects = false;
    request.url = to_http_scheme(&request.url)?;
    let (mut prepared, mut redacted) = prepare_http(&request, vars, auth_secret, base_url)?;
    prepared.url = to_socket_scheme(&prepared.url, secure)?;
    redacted.url = to_socket_scheme(&redacted.url, secure)?;
    Ok((prepared, redacted))
}

pub fn prepare_socketio(request: &HttpRequest, vars: &BTreeMap<String, Binding>, auth_secret: &str, base_url: &str) -> Result<(PreparedHttp, HttpRequest, String), ApiError> {
    let mut request = request.clone();
    request.method = "GET".to_string();
    request.body = Body::None;
    request.follow_redirects = false;
    request.url = to_http_any(&request.url)?;
    let (mut prepared, mut redacted) = prepare_http(&request, vars, auth_secret, base_url)?;
    let (url, namespace) = engine_endpoint(&prepared.url)?;
    prepared.url = url.clone();
    redacted.url = url;
    Ok((prepared, redacted, namespace))
}

fn to_http_any(url: &str) -> Result<String, ApiError> {
    let trimmed = url.trim();
    if scheme_rest(trimmed, "wss://").is_some() || scheme_rest(trimmed, "ws://").is_some() {
        return to_http_scheme(trimmed);
    }
    if scheme_rest(trimmed, "https://").is_some() || scheme_rest(trimmed, "http://").is_some() || !trimmed.contains("://") {
        return Ok(trimmed.to_string());
    }
    Err(ApiError::new("socketio_scheme"))
}

fn engine_endpoint(url: &str) -> Result<(String, String), ApiError> {
    let secure = scheme_rest(url, "https://").is_some();
    let rest = scheme_rest(url, "https://").or_else(|| scheme_rest(url, "http://")).ok_or_else(ApiError::invalid)?;
    let (before_query, query) = match rest.split_once('?') {
        Some((path, query)) => (path, Some(query.split('#').next().unwrap_or(query))),
        None => (rest.split('#').next().unwrap_or(rest), None),
    };
    let (host, path) = match before_query.find('/') {
        Some(index) => (&before_query[..index], &before_query[index..]),
        None => (before_query, "/"),
    };
    let (connect_path, namespace) = if path.contains("socket.io") {
        (path, "/")
    } else if path == "/" || path.is_empty() {
        ("/socket.io/", "/")
    } else {
        ("/socket.io/", path.trim_end_matches('/'))
    };
    let query = engine_query(query);
    let scheme = if secure { "wss" } else { "ws" };
    Ok((format!("{scheme}://{host}{connect_path}?{query}"), namespace.to_string()))
}

fn engine_query(query: Option<&str>) -> String {
    let mut pairs = Vec::new();
    if let Some(query) = query {
        for part in query.split('&') {
            if part.is_empty() {
                continue;
            }
            let (name, value) = part.split_once('=').unwrap_or((part, ""));
            if name.eq_ignore_ascii_case("EIO") || name.eq_ignore_ascii_case("transport") {
                continue;
            }
            pairs.push(if value.is_empty() { name.to_string() } else { format!("{name}={value}") });
        }
    }
    pairs.push("EIO=4".to_string());
    pairs.push("transport=websocket".to_string());
    pairs.join("&")
}

fn socket_secure(url: &str) -> Result<bool, ApiError> {
    if scheme_rest(url, "wss://").is_some() {
        return Ok(true);
    }
    if scheme_rest(url, "ws://").is_some() {
        return Ok(false);
    }
    Err(ApiError::new("socket_scheme"))
}

fn to_http_scheme(url: &str) -> Result<String, ApiError> {
    if let Some(rest) = scheme_rest(url, "wss://") {
        return Ok(format!("https://{rest}"));
    }
    if let Some(rest) = scheme_rest(url, "ws://") {
        return Ok(format!("http://{rest}"));
    }
    Err(ApiError::new("socket_scheme"))
}

fn to_socket_scheme(url: &str, secure: bool) -> Result<String, ApiError> {
    if let Some(rest) = scheme_rest(url, "https://") {
        return Ok(format!("wss://{rest}"));
    }
    if let Some(rest) = scheme_rest(url, "http://") {
        return Ok(format!("{}://{rest}", if secure { "wss" } else { "ws" }));
    }
    Err(ApiError::invalid())
}

fn scheme_rest<'a>(url: &'a str, prefix: &str) -> Option<&'a str> {
    let trimmed = url.trim();
    if trimmed.len() >= prefix.len() && trimmed[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(&trimmed[prefix.len()..])
    } else {
        None
    }
}

pub fn redacted_document(document: &Document, vars: &BTreeMap<String, Binding>, auth_secret: &str) -> Result<Document, ApiError> {
    match document.protocol.as_str() {
        "http" | "sse" => {
            let http = document.http.clone().ok_or_else(ApiError::invalid)?;
            let (_, redacted) = prepare_http(&http, vars, auth_secret, "")?;
            Ok(Document {
                protocol: document.protocol.clone(),
                http: Some(redacted),
                grpc: None,
            })
        }
        "websocket" => {
            let http = document.http.clone().ok_or_else(ApiError::invalid)?;
            let (_, redacted) = prepare_websocket(&http, vars, auth_secret, "")?;
            Ok(Document {
                protocol: "websocket".to_string(),
                http: Some(redacted),
                grpc: None,
            })
        }
        "socketio" => {
            let http = document.http.clone().ok_or_else(ApiError::invalid)?;
            let (_, redacted, _) = prepare_socketio(&http, vars, auth_secret, "")?;
            Ok(Document {
                protocol: "socketio".to_string(),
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
        Auth::None | Auth::Disabled | Auth::Inherit => Ok(()),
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
        Auth::None | Auth::Disabled | Auth::Inherit => {}
    }
    Ok(())
}

fn replace_header(headers: &mut Vec<(String, String)>, name: &str, value: &str) {
    headers.retain(|(existing, _)| !existing.eq_ignore_ascii_case(name));
    headers.push((name.to_string(), value.to_string()));
}

fn apply_path_fields(url: &str, fields: &[Field], vars: &BTreeMap<String, Binding>, redact: bool) -> Result<String, ApiError> {
    let (prefix, path, suffix) = split_url_path(url);
    let mut next = path.to_string();
    for field in fields {
        if !field.enabled || field.name.is_empty() || field.value.is_empty() {
            continue;
        }
        let value = vars::apply(&field.value, vars, redact)?;
        let encoded = if redact { value } else { encode_path_segment(&value) };
        next = replace_path_token(&next, &field.name, &encoded);
    }
    Ok(format!("{prefix}{next}{suffix}"))
}

fn split_url_path(url: &str) -> (&str, &str, &str) {
    let hash = url.find('#').unwrap_or(url.len());
    let query = url[..hash].find('?').unwrap_or(hash);
    let before = &url[..query];
    let suffix = &url[query..];
    let path_at = if let Some(scheme) = before.find("://") {
        before[scheme + 3..].find('/').map(|at| scheme + 3 + at).unwrap_or(before.len())
    } else {
        0
    };
    (&before[..path_at], &before[path_at..], suffix)
}

fn replace_path_token(path: &str, name: &str, value: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = String::new();
    let mut index = 0;
    let braced = format!("{{{name}}}");
    let braced_bytes = braced.as_bytes();
    let name_bytes = name.as_bytes();
    while index < bytes.len() {
        if bytes[index] == b'{' && bytes.get(index + 1) == Some(&b'{') {
            out.push('{');
            index += 1;
            continue;
        }
        if bytes[index..].starts_with(braced_bytes) && (index == 0 || bytes[index - 1] != b'{') {
            out.push_str(value);
            index += braced_bytes.len();
            continue;
        }
        if bytes[index] == b':'
            && (index == 0 || bytes[index - 1] == b'/')
            && bytes.get(index + 1..).is_some_and(|rest| rest.starts_with(name_bytes))
        {
            let after = index + 1 + name_bytes.len();
            let boundary = after >= bytes.len() || matches!(bytes[after], b'/' | b'?' | b'#');
            if boundary {
                out.push_str(value);
                index = after;
                continue;
            }
        }
        let ch = path[index..].chars().next().unwrap_or('?');
        out.push(ch);
        index += ch.len_utf8();
    }
    out
}

fn encode_path_segment(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn apply_cookies(fields: &[Field], vars: &BTreeMap<String, Binding>, headers: &mut Vec<(String, String)>, redacted: &mut HttpRequest) -> Result<(), ApiError> {
    check_pairs(fields, false)?;
    redacted.cookies = redact_fields(fields, vars)?;
    for field in &mut redacted.cookies {
        if field.enabled && !field.name.is_empty() {
            field.value = "•••".to_string();
        }
    }
    let pairs = resolve_fields(fields, vars, false)?;
    if pairs.is_empty() {
        return Ok(());
    }
    for (name, value) in &pairs {
        if name.contains(';') || name.contains('=') || value.contains(';') {
            return Err(ApiError::invalid());
        }
    }
    let joined = pairs.iter().map(|(name, value)| format!("{name}={value}")).collect::<Vec<_>>().join("; ");
    if let Some((_, existing)) = headers.iter_mut().find(|(name, _)| name.eq_ignore_ascii_case("cookie")) {
        if !existing.is_empty() {
            existing.push_str("; ");
        }
        existing.push_str(&joined);
    } else {
        headers.push(("cookie".to_string(), joined));
        redacted.headers.push(Field {
            enabled: true,
            name: "cookie".to_string(),
            value: "•••".to_string(),
            description: String::new(),
            required: false,
            field_type: "string".to_string(),
        });
    }
    Ok(())
}

fn redact_sensitive_headers(fields: &mut [Field]) {
    for field in fields {
        if field.name.eq_ignore_ascii_case("authorization") || field.name.eq_ignore_ascii_case("cookie") {
            field.value = "•••".to_string();
        }
    }
}

pub fn join_base(base: &str, url: &str) -> Result<String, ApiError> {
    let url = url.trim();
    if url.is_empty() {
        return Err(ApiError::invalid());
    }
    if absolute_url(url) {
        return Ok(url.to_string());
    }
    let base = base.trim();
    if base.is_empty() {
        return Err(ApiError::new("missing_base_url"));
    }
    let parsed = parse_http_url(base)?;
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(ApiError::invalid());
    }
    Ok(format!("{}/{}", base.trim_end_matches('/'), url.trim_start_matches('/')))
}

fn absolute_url(url: &str) -> bool {
    let Some((scheme, _)) = url.split_once("://") else {
        return false;
    };
    !scheme.is_empty() && scheme.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '+' || ch == '-' || ch == '.')
}

fn redacted_url(text: &str, request: &HttpRequest, vars: &BTreeMap<String, Binding>) -> Result<String, ApiError> {
    let Ok(mut url) = parse_http_url(text) else {
        return Ok(text.to_string());
    };
    append_query(&mut url, &resolve_fields(&request.query, vars, true)?)?;
    if let Auth::Apikey { location, name } = &request.auth {
        if location == "query" && !name.is_empty() {
            append_query(&mut url, &[(name.clone(), "•••".to_string())])?;
        }
    }
    Ok(url.to_string())
}

pub fn merge_globals(request: &mut HttpRequest, globals: &Globals, request_secret: &str, global_secret: &str, absolute_url: &str) -> String {
    let mut headers = globals.headers.clone();
    if !matches!(request.body, Body::None) {
        headers.retain(|field| !field.name.eq_ignore_ascii_case("content-type"));
    }
    merge_fields(&mut request.headers, &headers);
    merge_fields(&mut request.query, &globals.query);
    merge_fields(&mut request.cookies, &globals.cookies);
    merge_jar(&mut request.cookies, &request.headers, &globals.jar, absolute_url);
    match &request.body {
        Body::Form { fields } => {
            let mut next = fields.clone();
            merge_fields(&mut next, &globals.body);
            request.body = Body::Form { fields: next };
        }
        Body::Multipart { fields } => {
            let mut next = fields.clone();
            for field in &globals.body {
                if !field.enabled || field.name.is_empty() {
                    continue;
                }
                if next.iter().any(|part| part_enabled(part) && part_name(part).eq_ignore_ascii_case(&field.name)) {
                    continue;
                }
                next.push(Part::Text {
                    enabled: true,
                    name: field.name.clone(),
                    value: field.value.clone(),
                });
            }
            request.body = Body::Multipart { fields: next };
        }
        _ => {}
    }
    if matches!(request.auth, Auth::None) && !matches!(globals.auth, Auth::None) {
        request.auth = globals.auth.clone();
        global_secret.to_string()
    } else {
        request_secret.to_string()
    }
}

fn merge_fields(target: &mut Vec<Field>, extra: &[Field]) {
    for field in extra {
        if !field.enabled || field.name.is_empty() {
            continue;
        }
        if target.iter().any(|item| item.enabled && item.name.eq_ignore_ascii_case(&field.name)) {
            continue;
        }
        target.push(field.clone());
    }
}

fn merge_jar(cookies: &mut Vec<Field>, headers: &[Field], jar: &[JarCookie], absolute_url: &str) {
    let parsed = Url::parse(absolute_url).ok();
    let host = parsed.as_ref().and_then(|url| url.host_str()).map(|value| value.to_ascii_lowercase());
    let path = parsed.as_ref().map(|url| url.path().to_string()).unwrap_or_else(|| "/".to_string());
    let header_names = cookie_header_names(headers);
    for cookie in jar {
        let name = cookie.name.trim();
        if !cookie.enabled || name.is_empty() {
            continue;
        }
        if !domain_matches(host.as_deref(), &cookie.domain) || !path_matches(&path, &cookie.path) {
            continue;
        }
        if cookies.iter().any(|field| field.enabled && field.name.eq_ignore_ascii_case(name)) || header_names.iter().any(|item| item.eq_ignore_ascii_case(name)) {
            continue;
        }
        cookies.push(Field {
            enabled: true,
            name: name.to_string(),
            value: cookie.value.clone(),
            description: String::new(),
            required: false,
            field_type: "string".to_string(),
        });
    }
}

fn cookie_header_names(headers: &[Field]) -> Vec<String> {
    headers
        .iter()
        .filter(|field| field.enabled && field.name.eq_ignore_ascii_case("cookie"))
        .flat_map(|field| field.value.split(';'))
        .filter_map(|part| {
            let name = part.split('=').next()?.trim();
            if name.is_empty() { None } else { Some(name.to_string()) }
        })
        .collect()
}

fn domain_matches(host: Option<&str>, domain: &str) -> bool {
    let domain = domain.trim().trim_start_matches('.').to_ascii_lowercase();
    if domain.is_empty() {
        return true;
    }
    let Some(host) = host else {
        return false;
    };
    host == domain || host.ends_with(&format!(".{domain}"))
}

fn path_matches(request_path: &str, cookie_path: &str) -> bool {
    let cookie_path = cookie_path.trim();
    if cookie_path.is_empty() || cookie_path == "/" {
        return true;
    }
    if request_path == cookie_path {
        return true;
    }
    let prefix = if cookie_path.ends_with('/') { cookie_path.to_string() } else { format!("{cookie_path}/") };
    request_path.starts_with(&prefix)
}

fn part_enabled(part: &Part) -> bool {
    match part {
        Part::Text { enabled, .. } | Part::File { enabled, .. } => *enabled,
    }
}

fn part_name(part: &Part) -> &str {
    match part {
        Part::Text { name, .. } | Part::File { name, .. } => name,
    }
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

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::super::model::{Auth, Body, Field, Globals, HttpRequest, JarCookie, Part};
    use super::{join_base, merge_globals, prepare_http, prepare_socketio, prepare_websocket};

    #[test]
    fn joins_a_service_prefix_and_keeps_absolute_urls() {
        assert_eq!(join_base("https://api.example.com/v1/", "/users").unwrap(), "https://api.example.com/v1/users");
        assert_eq!(join_base("https://api.example.com", "users?id=1").unwrap(), "https://api.example.com/users?id=1");
        assert_eq!(join_base("https://api.example.com", "https://other.example/a").unwrap(), "https://other.example/a");
        assert_eq!(join_base("", "/users").unwrap_err().code, "missing_base_url");
        assert!(join_base("https://api.example.com?x=1", "/users").is_err());
    }

    #[test]
    fn websocket_urls_keep_the_socket_scheme() {
        let (prepared, redacted) = prepare_websocket(&http("wss://example.com/chat"), &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "wss://example.com/chat");
        assert_eq!(redacted.url, "wss://example.com/chat");
        assert_eq!(prepared.method, "GET");
        let mut request = http("ws://example.com/chat");
        request.query = vec![named("room", "1")];
        let (prepared, _) = prepare_websocket(&request, &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "ws://example.com/chat?room=1");
        assert_eq!(prepare_websocket(&http("https://example.com"), &BTreeMap::new(), "", "").unwrap_err().code, "socket_scheme");
    }

    #[test]
    fn socketio_urls_use_the_engine_path_and_keep_a_namespace() {
        let (prepared, _, namespace) = prepare_socketio(&http("http://localhost:3000"), &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "ws://localhost:3000/socket.io/?EIO=4&transport=websocket");
        assert_eq!(namespace, "/");
        let (prepared, _, namespace) = prepare_socketio(&http("https://example.com/admin"), &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "wss://example.com/socket.io/?EIO=4&transport=websocket");
        assert_eq!(namespace, "/admin");
        let (prepared, _, namespace) = prepare_socketio(&http("ws://localhost:3000/chat"), &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "ws://localhost:3000/socket.io/?EIO=4&transport=websocket");
        assert_eq!(namespace, "/chat");
        let (prepared, _, namespace) = prepare_socketio(&http("http://localhost:3000/socket.io/?token=1"), &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "ws://localhost:3000/socket.io/?token=1&EIO=4&transport=websocket");
        assert_eq!(namespace, "/");
        assert_eq!(prepare_socketio(&http("ftp://example.com"), &BTreeMap::new(), "", "").unwrap_err().code, "socketio_scheme");
    }

    #[test]
    fn path_tokens_and_cookies_are_applied_without_touching_the_port() {
        let mut request = http("http://localhost:8080/users/:id/files/{file}");
        request.path = vec![named("id", "42"), named("file", "a b")];
        request.cookies = vec![named("sid", "secret")];
        let (prepared, redacted) = prepare_http(&request, &BTreeMap::new(), "", "").unwrap();
        assert_eq!(prepared.url, "http://localhost:8080/users/42/files/a%20b");
        assert_eq!(prepared.headers.iter().find(|(name, _)| name == "cookie").map(|(_, value)| value.as_str()), Some("sid=secret"));
        assert_eq!(redacted.cookies[0].value, "•••");
        assert!(redacted.headers.iter().any(|field| field.name == "cookie" && field.value == "•••"));
    }

    #[test]
    fn global_parameters_fill_gaps_and_leave_request_values() {
        let mut request = http("https://api.example.com/v1/users");
        request.headers = vec![named("Accept", "application/json")];
        request.query = vec![named("q", "mine")];
        request.cookies = vec![named("sid", "request")];
        request.body = Body::Form { fields: vec![named("user", "ada")] };
        let mut globals = Globals::default();
        let mut disabled = named("X-Off", "no");
        disabled.enabled = false;
        globals.headers = vec![named("Accept", "text/plain"), named("X-Trace", "1"), disabled];
        globals.query = vec![named("q", "other"), named("lang", "zh")];
        globals.body = vec![named("user", "other"), named("token", "abc")];
        globals.cookies = vec![named("sid", "global"), named("theme", "dark")];
        globals.jar = vec![
            jar("theme", "jar", "example.com", "/v1"),
            jar("seen", "yes", "example.com", "/v1"),
            jar("skip", "no", "other.test", "/"),
            jar("wide", "all", "", "/nope"),
            jar("guest", "1", "", ""),
            jar("not-host", "no", "notexample.com", "/"),
        ];
        globals.auth = Auth::Bearer;
        let secret = merge_globals(&mut request, &globals, "", "global-secret", "https://api.example.com/v1/users");
        assert_eq!(secret, "global-secret");
        assert!(matches!(request.auth, Auth::Bearer));
        assert_eq!(value_of(&request.headers, "Accept"), "application/json");
        assert_eq!(value_of(&request.headers, "X-Trace"), "1");
        assert!(request.headers.iter().all(|field| field.name != "X-Off"));
        assert_eq!(value_of(&request.query, "q"), "mine");
        assert_eq!(value_of(&request.query, "lang"), "zh");
        let Body::Form { fields } = &request.body else { panic!("form") };
        assert_eq!(value_of(fields, "user"), "ada");
        assert_eq!(value_of(fields, "token"), "abc");
        assert_eq!(value_of(&request.cookies, "sid"), "request");
        assert_eq!(value_of(&request.cookies, "theme"), "dark");
        assert_eq!(value_of(&request.cookies, "seen"), "yes");
        assert_eq!(value_of(&request.cookies, "guest"), "1");
        assert!(request.cookies.iter().all(|field| field.name != "skip" && field.name != "wide" && field.name != "not-host"));
    }

    #[test]
    fn global_body_stays_off_json_and_request_auth_wins() {
        let mut request = http("https://api.example.com/users");
        request.body = Body::Json { text: "{}".to_string() };
        request.auth = Auth::Basic { username: "ada".to_string() };
        request.headers = vec![named("Cookie", "seen=from-header")];
        let mut globals = Globals::default();
        globals.body = vec![named("token", "abc")];
        globals.auth = Auth::Bearer;
        globals.headers = vec![named("Content-Type", "text/plain"), named("X-Trace", "1")];
        globals.jar = vec![jar("seen", "jar", "example.com", "/")];
        let secret = merge_globals(&mut request, &globals, "request-secret", "global-secret", "https://api.example.com/users");
        assert_eq!(secret, "request-secret");
        assert!(matches!(request.auth, Auth::Basic { .. }));
        assert!(matches!(request.body, Body::Json { .. }));
        assert!(request.headers.iter().all(|field| !field.name.eq_ignore_ascii_case("content-type")));
        assert_eq!(value_of(&request.headers, "X-Trace"), "1");
        assert!(request.cookies.iter().all(|field| field.name != "seen"));
    }

    #[test]
    fn global_body_fields_fill_multipart_gaps() {
        let mut request = http("https://api.example.com/upload");
        request.body = Body::Multipart {
            fields: vec![Part::Text { enabled: true, name: "user".to_string(), value: "ada".to_string() }],
        };
        let mut globals = Globals::default();
        globals.body = vec![named("user", "other"), named("note", "hi")];
        let _ = merge_globals(&mut request, &globals, "", "", "https://api.example.com/upload");
        let Body::Multipart { fields } = &request.body else { panic!("multipart") };
        assert_eq!(fields.len(), 2);
        assert!(matches!(&fields[0], Part::Text { name, value, .. } if name == "user" && value == "ada"));
        assert!(matches!(&fields[1], Part::Text { name, value, .. } if name == "note" && value == "hi"));
    }

    fn value_of(fields: &[Field], name: &str) -> String {
        fields.iter().find(|field| field.name == name).map(|field| field.value.clone()).unwrap_or_default()
    }

    fn jar(name: &str, value: &str, domain: &str, path: &str) -> JarCookie {
        JarCookie {
            enabled: true,
            name: name.to_string(),
            value: value.to_string(),
            domain: domain.to_string(),
            path: path.to_string(),
        }
    }

    fn http(url: &str) -> HttpRequest {
        HttpRequest {
            extractions: Vec::new(),
            method: "GET".to_string(),
            url: url.to_string(),
            query: Vec::new(),
            headers: Vec::new(),
            path: Vec::new(),
            cookies: Vec::new(),
            body: Body::None,
            auth: Auth::None,
            timeout_seconds: 30,
            follow_redirects: true,
            insecure_tls: false,
            description: String::new(),
            status: "developing".to_string(),
            example: None,
            pre_script: String::new(),
            post_script: String::new(),
        }
    }

    fn named(name: &str, value: &str) -> Field {
        Field {
            enabled: true,
            name: name.to_string(),
            value: value.to_string(),
            description: String::new(),
            required: false,
            field_type: "string".to_string(),
        }
    }
}
