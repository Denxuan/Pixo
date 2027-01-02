use std::{io::Read, path::Path, time::Duration};

use serde::Deserialize;
use serde_json::Value;

use super::{
    error::ApiError,
    model::{Document, MAX_REQUESTS},
};

const LIMIT: usize = 4 * 1024 * 1024;

fn invalid() -> ApiError {
    ApiError::new("import_invalid")
}

fn text(bytes: Vec<u8>) -> Result<Value, ApiError> {
    if bytes.len() > LIMIT {
        return Err(invalid());
    }
    String::from_utf8(bytes)
        .map(Value::String)
        .map_err(|_| invalid())
}

pub fn read_file(path: &Path) -> Result<Value, ApiError> {
    if !path.is_file() {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(LIMIT as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| invalid())?;
    text(bytes)
}

pub async fn download(url: &str) -> Result<Value, ApiError> {
    let address = super::check::parse_http_url(url)?;
    if !address.username().is_empty() || address.password().is_some() {
        return Err(invalid());
    }
    // Never attach workspace cookies, auth or variables to documentation requests.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| invalid())?;
    let mut response = client
        .get(address)
        .send()
        .await
        .map_err(|_| ApiError::new("spec_download"))?;
    if !response.status().is_success() {
        return Err(ApiError::new("spec_download"));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| invalid())? {
        if bytes.len() + chunk.len() > LIMIT {
            return Err(invalid());
        }
        bytes.extend_from_slice(&chunk);
    }
    text(bytes)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Import {
    pub name: String,
    pub collection_id: Option<i64>,
    pub items: Vec<Item>,
}

#[derive(Deserialize)]
pub struct Item {
    pub name: String,
    pub folder: String,
    pub document: Document,
}

pub fn parse(value: &Value) -> Result<Import, ApiError> {
    let input: Import = serde_json::from_value(value.clone()).map_err(|_| invalid())?;
    if input.items.is_empty() || input.items.len() > MAX_REQUESTS as usize {
        return Err(invalid());
    }
    for item in &input.items {
        let http = item.document.http.as_ref().ok_or_else(invalid)?;
        if item.document.protocol != "http"
            || http.url.is_empty()
            || http.url.len() > super::model::MAX_URL
            || !matches!(
                http.auth,
                super::model::Auth::Disabled | super::model::Auth::Inherit
            )
            || !http.extractions.is_empty()
            || http.insecure_tls
            || !matches!(
                http.body,
                super::model::Body::None
                    | super::model::Body::Json { .. }
                    | super::model::Body::Form { .. }
                    | super::model::Body::Text { .. }
            )
        {
            return Err(invalid());
        }
        super::check::normalize_method(&http.method)?;
    }
    Ok(input)
}

// Refresh schema metadata without overwriting local inputs, auth, examples or assertions.
pub fn merge(old: &mut super::model::HttpRequest, incoming: super::model::HttpRequest) {
    for (fields, updates) in [
        (&mut old.query, incoming.query),
        (&mut old.path, incoming.path),
        (&mut old.headers, incoming.headers),
        (&mut old.cookies, incoming.cookies),
    ] {
        for update in updates {
            if let Some(field) = fields.iter_mut().find(|field| field.name == update.name) {
                field.required = update.required;
                field.description = update.description;
                field.field_type = update.field_type;
            } else {
                fields.push(update);
            }
        }
    }
    if old.description.is_empty() {
        old.description = incoming.description;
    }
    if old.example.is_none() {
        old.example = incoming.example;
    }
    if matches!(old.body, super::model::Body::None) {
        old.body = incoming.body;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn reads_local_document_without_forwarding_credentials() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
            assert!(req.starts_with("get /v3/api-docs "));
            assert!(!req.contains("authorization:") && !req.contains("cookie:"));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                .unwrap();
        });
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let url = format!("http://{addr}/v3/api-docs");
        assert_eq!(runtime.block_on(download(&url)).unwrap(), "{}");
        server.join().unwrap();
        assert!(runtime.block_on(download("file:///tmp/spec.json")).is_err());
        assert!(text(vec![0; LIMIT + 1]).is_err());
    }
}
