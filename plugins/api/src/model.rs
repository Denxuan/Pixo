use serde::{Deserialize, Serialize};

pub const MAX_BODY: u64 = 32 * 1024 * 1024;
pub const MAX_PREVIEW: usize = 256 * 1024;
pub const MAX_HISTORY: i64 = 200;
pub const MAX_COLLECTIONS: i64 = 200;
pub const MAX_FOLDERS: i64 = 500;
pub const MAX_REQUESTS: i64 = 2000;
pub const MAX_ENVIRONMENTS: i64 = 50;
pub const MAX_VARIABLES: i64 = 100;
pub const MAX_PROTO_SETS: i64 = 50;
pub const MAX_PROTO_FILES: usize = 200;
pub const MAX_PROTO_FILE: u64 = 1024 * 1024;
pub const MAX_PROTO_TOTAL: u64 = 8 * 1024 * 1024;
pub const MAX_FOLDER_DEPTH: i64 = 8;
pub const MAX_NAME: usize = 200;
pub const MAX_URL: usize = 8192;
pub const MAX_HEADERS: usize = 100;
pub const MAX_HEADER_NAME: usize = 128;
pub const MAX_HEADER_VALUE: usize = 8 * 1024;
pub const SECRET_MAX: usize = 8192;
pub const MAX_CA: u64 = 1024 * 1024;
pub const MAX_GRPC_MESSAGES: usize = 1000;
pub const MAX_REDIRECTS: usize = 10;

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub required: bool,
    #[serde(rename = "type", default = "string_type")]
    pub field_type: String,
}

impl Default for Field {
    fn default() -> Self {
        Self {
            enabled: true,
            name: String::new(),
            value: String::new(),
            description: String::new(),
            required: false,
            field_type: string_type(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Part {
    Text {
        #[serde(default = "yes")]
        enabled: bool,
        #[serde(default)]
        name: String,
        #[serde(default)]
        value: String,
    },
    File {
        #[serde(default = "yes")]
        enabled: bool,
        #[serde(default)]
        name: String,
        #[serde(default)]
        path: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Body {
    None,
    Json {
        #[serde(default)]
        text: String,
    },
    Text {
        #[serde(default, rename = "contentType", alias = "content_type")]
        content_type: String,
        #[serde(default)]
        text: String,
    },
    Form {
        #[serde(default)]
        fields: Vec<Field>,
    },
    Multipart {
        #[serde(default)]
        fields: Vec<Part>,
    },
    File {
        #[serde(default)]
        path: String,
        #[serde(default, rename = "contentType", alias = "content_type")]
        content_type: String,
    },
}

impl Default for Body {
    fn default() -> Self {
        Self::None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Auth {
    Inherit,
    Disabled,
    None,
    Basic {
        #[serde(default)]
        username: String,
    },
    Bearer,
    Apikey {
        #[serde(rename = "in", default = "header_in")]
        location: String,
        #[serde(default)]
        name: String,
    },
}

fn header_in() -> String {
    "header".to_string()
}

impl Default for Auth {
    fn default() -> Self {
        Self::None
    }
}

impl Auth {
    pub fn needs_secret(&self) -> bool {
        !matches!(self, Self::None | Self::Disabled | Self::Inherit)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Globals {
    #[serde(default)]
    pub headers: Vec<Field>,
    #[serde(default)]
    pub query: Vec<Field>,
    #[serde(default)]
    pub body: Vec<Field>,
    #[serde(default)]
    pub cookies: Vec<Field>,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub pre_script: String,
    #[serde(default)]
    pub post_script: String,
    #[serde(default)]
    pub jar: Vec<JarCookie>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JarCookie {
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub domain: String,
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Extraction {
    pub path: String,
    pub name: String,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extractions: Vec<Extraction>,
    #[serde(default = "get_method")]
    pub method: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub query: Vec<Field>,
    #[serde(default)]
    pub headers: Vec<Field>,
    #[serde(default)]
    pub path: Vec<Field>,
    #[serde(default)]
    pub cookies: Vec<Field>,
    #[serde(default)]
    pub body: Body,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default = "default_timeout")]
    pub timeout_seconds: u64,
    #[serde(default = "yes")]
    pub follow_redirects: bool,
    #[serde(default)]
    pub insecure_tls: bool,
    #[serde(default)]
    pub description: String,
    #[serde(default = "developing")]
    pub status: String,
    #[serde(default)]
    pub example: Option<ResponseExample>,
    #[serde(default)]
    pub pre_script: String,
    #[serde(default)]
    pub post_script: String,
}

fn get_method() -> String {
    "GET".to_string()
}

fn string_type() -> String {
    "string".to_string()
}

fn developing() -> String {
    "developing".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ResponseExample {
    #[serde(default)]
    pub status: i64,
    #[serde(default)]
    pub content_type: String,
    #[serde(default)]
    pub body: String,
}

pub fn default_timeout() -> u64 {
    30
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GrpcRequest {
    #[serde(default)]
    pub address: String,
    #[serde(default = "yes")]
    pub tls: bool,
    #[serde(default)]
    pub insecure_tls: bool,
    #[serde(default)]
    pub proto_set_id: i64,
    #[serde(default)]
    pub service: String,
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub metadata: Vec<Field>,
    #[serde(default = "empty_object")]
    pub json: String,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default = "default_timeout")]
    pub timeout_seconds: u64,
}

fn empty_object() -> String {
    "{}".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub protocol: String,
    #[serde(default)]
    pub http: Option<HttpRequest>,
    #[serde(default)]
    pub grpc: Option<GrpcRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecretInput {
    #[serde(default)]
    pub auth: Option<String>,
    #[serde(default)]
    pub variables: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendPayload {
    #[serde(default)]
    pub events: u64,
    #[serde(default)]
    pub output: u64,
    #[serde(default)]
    pub request_id: Option<i64>,
    #[serde(default)]
    pub collection_id: Option<i64>,
    pub document: Document,
    #[serde(default)]
    pub secrets: SecretInput,
    #[serde(default)]
    pub title: String,
}

pub fn valid_name(name: &str) -> bool {
    let chars = name.chars().count();
    (1..=MAX_NAME).contains(&chars) && !name.chars().any(|ch| ch.is_control())
}

pub fn valid_var_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else { return false };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    let mut count = 1;
    for ch in chars {
        if !(ch.is_ascii_alphanumeric() || ch == '_') {
            return false;
        }
        count += 1;
        if count > 64 {
            return false;
        }
    }
    true
}

pub fn timeout_ok(seconds: u64) -> bool {
    (1..=600).contains(&seconds)
}

pub fn listed_method(protocol: &str, document: &str) -> String {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(document) else {
        return if protocol == "grpc" { String::new() } else { "GET".to_string() };
    };
    if protocol == "grpc" {
        return text_at(&value, &["grpc", "method"]);
    }
    if protocol == "sse" {
        return "SSE".to_string();
    }
    if protocol == "websocket" {
        return "WS".to_string();
    }
    if protocol == "socketio" {
        return "IO".to_string();
    }
    let method = text_at(&value, &["http", "method"]);
    if method.is_empty() { "GET".to_string() } else { method }
}

fn text_at(value: &serde_json::Value, path: &[&str]) -> String {
    let mut current = value;
    for key in path {
        current = match current.get(*key) {
            Some(next) => next,
            None => return String::new(),
        };
    }
    current.as_str().unwrap_or("").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::listed_method;

    #[test]
    fn listed_method_reads_http_and_grpc_names() {
        assert_eq!(listed_method("http", r#"{"protocol":"http","http":{"method":"POST"}}"#), "POST");
        assert_eq!(listed_method("http", r#"{"protocol":"http","http":{}}"#), "GET");
        assert_eq!(listed_method("http", "not-json"), "GET");
        assert_eq!(listed_method("grpc", r#"{"protocol":"grpc","grpc":{"method":"Once"}}"#), "Once");
        assert_eq!(listed_method("grpc", r#"{"protocol":"grpc"}"#), "");
        assert_eq!(listed_method("sse", r#"{"protocol":"sse","http":{"method":"POST"}}"#), "SSE");
        assert_eq!(listed_method("websocket", r#"{"protocol":"websocket","http":{"method":"GET"}}"#), "WS");
        assert_eq!(listed_method("socketio", r#"{"protocol":"socketio","http":{"url":"http://localhost:3000"}}"#), "IO");
    }
}
