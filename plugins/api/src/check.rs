use url::Url;

use super::error::ApiError;
use super::model::{Field, MAX_HEADER_NAME, MAX_HEADER_VALUE, MAX_HEADERS, MAX_URL};

const STANDARD_METHODS: &[&str] = &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const BLOCKED_HEADERS: &[&str] = &["host", "content-length", "transfer-encoding", "connection"];

pub fn normalize_method(method: &str) -> Result<String, ApiError> {
    let method = method.trim();
    if STANDARD_METHODS.iter().any(|item| item.eq_ignore_ascii_case(method)) {
        return Ok(method.to_ascii_uppercase());
    }
    if valid_custom_method(method) {
        return Ok(method.to_string());
    }
    Err(ApiError::invalid())
}

fn valid_custom_method(method: &str) -> bool {
    let mut chars = method.chars();
    let Some(first) = chars.next() else { return false };
    if !first.is_ascii_alphabetic() {
        return false;
    }
    let mut count = 1;
    for ch in chars {
        if !(ch.is_ascii_alphanumeric() || ch == '-') {
            return false;
        }
        count += 1;
        if count > 16 {
            return false;
        }
    }
    true
}

pub fn parse_http_url(text: &str) -> Result<Url, ApiError> {
    if text.chars().count() > MAX_URL {
        return Err(ApiError::invalid());
    }
    let url = Url::parse(text).map_err(|_| ApiError::invalid())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(ApiError::new("unsupported_scheme"));
    }
    if url.host_str().is_none() {
        return Err(ApiError::invalid());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ApiError::invalid());
    }
    Ok(url)
}

pub fn check_headers(fields: &[Field]) -> Result<(), ApiError> {
    check_pairs(fields, true)
}

pub fn check_pairs(fields: &[Field], block_transport: bool) -> Result<(), ApiError> {
    let enabled = fields.iter().filter(|field| field.enabled && !field.name.is_empty()).count();
    if enabled > MAX_HEADERS {
        return Err(ApiError::invalid());
    }
    for field in fields {
        if !field.enabled || field.name.is_empty() {
            continue;
        }
        if field.name.len() > MAX_HEADER_NAME || field.value.len() > MAX_HEADER_VALUE {
            return Err(ApiError::invalid());
        }
        if field.name.chars().any(|ch| ch == '\r' || ch == '\n' || ch == ':') || field.value.chars().any(|ch| ch == '\r' || ch == '\n') {
            return Err(ApiError::invalid());
        }
        if block_transport && BLOCKED_HEADERS.iter().any(|name| field.name.eq_ignore_ascii_case(name)) {
            return Err(ApiError::invalid());
        }
    }
    Ok(())
}

pub fn has_header(fields: &[Field], name: &str) -> bool {
    fields.iter().any(|field| field.enabled && field.name.eq_ignore_ascii_case(name))
}

pub fn parse_grpc_address(text: &str) -> Result<(String, u16), ApiError> {
    let text = text.trim();
    if text.is_empty() || text.contains("://") || text.contains('/') {
        return Err(ApiError::invalid());
    }
    let (host, port) = if let Some(rest) = text.strip_prefix('[') {
        let Some((host, port)) = rest.split_once("]:") else {
            return Err(ApiError::invalid());
        };
        (host.to_string(), port)
    } else {
        let Some((host, port)) = text.rsplit_once(':') else {
            return Err(ApiError::invalid());
        };
        if host.is_empty() || host.contains(':') {
            return Err(ApiError::invalid());
        }
        (host.to_string(), port)
    };
    let port: u16 = port.parse().map_err(|_| ApiError::invalid())?;
    if port == 0 || host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err(ApiError::invalid());
    }
    Ok((host, port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_schemes_userinfo_and_blocked_headers() {
        assert_eq!(parse_http_url("ftp://example.com").unwrap_err().code, "unsupported_scheme");
        assert_eq!(parse_http_url("https://user:pass@example.com").unwrap_err().code, "invalid_input");
        let headers = vec![Field {
            enabled: true,
            name: "Host".to_string(),
            value: "evil".to_string(),
            ..Field::default()
        }];
        assert_eq!(check_headers(&headers).unwrap_err().code, "invalid_input");
        let length = vec![Field {
            enabled: true,
            name: "Content-Length".to_string(),
            value: "1".to_string(),
            ..Field::default()
        }];
        assert_eq!(check_headers(&length).unwrap_err().code, "invalid_input");
        let broken = vec![Field {
            enabled: true,
            name: "X-Name".to_string(),
            value: "a\r\nb".to_string(),
            ..Field::default()
        }];
        assert_eq!(check_headers(&broken).unwrap_err().code, "invalid_input");
        assert!(parse_http_url("https://example.com/users").is_ok());
    }

    #[test]
    fn parses_grpc_addresses() {
        assert_eq!(parse_grpc_address("localhost:50051").unwrap(), ("localhost".to_string(), 50051));
        assert_eq!(parse_grpc_address("[::1]:50051").unwrap(), ("::1".to_string(), 50051));
        assert!(parse_grpc_address("https://localhost:50051").is_err());
    }
}
