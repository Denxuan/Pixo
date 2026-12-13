use serde::Serialize;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub code: &'static str,
    pub params: serde_json::Value,
}

impl ApiError {
    pub fn new(code: &'static str) -> Self {
        Self {
            code,
            params: serde_json::json!({}),
        }
    }

    pub fn with(code: &'static str, params: serde_json::Value) -> Self {
        Self { code, params }
    }

    pub fn invalid() -> Self {
        Self::new("invalid_input")
    }

    pub fn connect(reason: &str, detail: Option<String>) -> Self {
        let mut params = serde_json::json!({ "reason": reason });
        if let Some(detail) = detail {
            params["detail"] = serde_json::Value::String(sanitize_detail(&detail));
        }
        Self::with("connect", params)
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.code)
    }
}

impl std::error::Error for ApiError {}

impl Serialize for ApiError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("ApiError", 2)?;
        state.serialize_field("code", self.code)?;
        state.serialize_field("params", &self.params)?;
        state.end()
    }
}

pub fn sanitize_detail(text: &str) -> String {
    let flat: String = text
        .chars()
        .map(|ch| if ch == '\n' || ch == '\r' { ' ' } else { ch })
        .take(200)
        .collect();
    flat.trim().to_string()
}

pub fn map_transport(err: &dyn std::error::Error) -> ApiError {
    let mut parts = Vec::new();
    let mut current = Some(err);
    while let Some(item) = current {
        parts.push(item.to_string());
        current = item.source();
    }
    let text = parts.join(" ");
    let lower = text.to_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        return ApiError::new("timeout");
    }
    if lower.contains("dns") || lower.contains("lookup") || lower.contains("name or service") {
        return ApiError::connect("dns", None);
    }
    if lower.contains("connection refused") || lower.contains("refused") {
        return ApiError::connect("refused", None);
    }
    if lower.contains("reset") {
        return ApiError::connect("reset", None);
    }
    if lower.contains("certificate") || lower.contains("tls") || lower.contains("ssl") {
        return ApiError::connect("tls", None);
    }
    ApiError::connect("other", Some(text))
}
