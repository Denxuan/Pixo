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
        #[serde(default)]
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
        #[serde(default)]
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
        !matches!(self, Self::None)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    #[serde(default = "get_method")]
    pub method: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub query: Vec<Field>,
    #[serde(default)]
    pub headers: Vec<Field>,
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
}

fn get_method() -> String {
    "GET".to_string()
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
