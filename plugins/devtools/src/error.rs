use serde::Serialize;

#[derive(Debug, Clone)]
pub struct DevtoolsError {
    pub code: &'static str,
    pub params: serde_json::Value,
}

impl DevtoolsError {
    pub fn new(code: &'static str) -> Self {
        Self {
            code,
            params: serde_json::json!({}),
        }
    }
}

impl std::fmt::Display for DevtoolsError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.code)
    }
}

impl std::error::Error for DevtoolsError {}

impl Serialize for DevtoolsError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("DevtoolsError", 2)?;
        state.serialize_field("code", self.code)?;
        state.serialize_field("params", &self.params)?;
        state.end()
    }
}
