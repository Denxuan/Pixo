use serde::Serialize;

#[derive(Debug, Clone)]
pub struct DockerError {
    pub code: &'static str,
    pub params: serde_json::Value,
}

impl DockerError {
    pub fn new(code: &'static str) -> Self {
        Self {
            code,
            params: serde_json::json!({}),
        }
    }

    pub fn with_params(code: &'static str, params: serde_json::Value) -> Self {
        Self { code, params }
    }
}

impl std::fmt::Display for DockerError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.code)
    }
}

impl std::error::Error for DockerError {}

impl Serialize for DockerError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("DockerError", 2)?;
        state.serialize_field("code", self.code)?;
        state.serialize_field("params", &self.params)?;
        state.end()
    }
}

pub(crate) fn from_value(value: &serde_json::Value) -> DockerError {
    let code = value
        .get("code")
        .and_then(|item| item.as_str())
        .unwrap_or("unknown");
    let params = value
        .get("params")
        .cloned()
        .filter(|item| item.is_object())
        .unwrap_or(serde_json::json!({}));
    DockerError::with_params(reported_code(code), params)
}

/// Keeps SSH and Docker failures that already have interface copy.
pub(crate) fn reported_code(code: &str) -> &'static str {
    match code {
        "not_loaded" | "disabled" => "ssh_disabled",
        "ssh_disabled" => "ssh_disabled",
        "invalid_input" => "invalid_input",
        "not_found" => "not_found",
        "timeout" => "timeout",
        "unreachable" => "unreachable",
        "cancelled" => "cancelled",
        "disconnected" => "disconnected",
        "permission_denied" => "permission_denied",
        "storage" => "storage",
        "dir_missing" => "dir_missing",
        "dir_denied" => "dir_denied",
        "sftp_unavailable" => "sftp_unavailable",
        "compose_file_missing" => "compose_file_missing",
        "compose_cli" => "compose_cli",
        "auth_failed" => "auth_failed",
        "connect_failed" => "connect_failed",
        "resolve_failed" => "resolve_failed",
        "hostkey_changed" => "hostkey_changed",
        "hostkey_rejected" => "hostkey_rejected",
        "key_unreadable" => "key_unreadable",
        "keyring_unavailable" => "keyring_unavailable",
        "agent_unavailable" => "agent_unavailable",
        "forward_denied" => "forward_denied",
        "jump_cycle" => "jump_cycle",
        "unknown_command" => "unknown_command",
        "host_command" => "host_command",
        "port_in_use" => "port_in_use",
        _ => "unknown",
    }
}

/// A tunnel that closed without a known reason is a dropped connection.
pub(crate) fn tunnel_code(code: &str) -> &'static str {
    match reported_code(code) {
        "unknown" => "disconnected",
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::{reported_code, tunnel_code};

    #[test]
    fn ssh_failures_keep_their_reason() {
        assert_eq!(reported_code("auth_failed"), "auth_failed");
        assert_eq!(reported_code("connect_failed"), "connect_failed");
        assert_eq!(reported_code("agent_unavailable"), "agent_unavailable");
        assert_eq!(reported_code("not_loaded"), "ssh_disabled");
        assert_eq!(reported_code("disabled"), "ssh_disabled");
        assert_eq!(reported_code("mystery"), "unknown");
    }

    #[test]
    fn closed_tunnel_without_a_known_reason_is_disconnected() {
        assert_eq!(tunnel_code("connect_failed"), "connect_failed");
        assert_eq!(tunnel_code("auth_failed"), "auth_failed");
        assert_eq!(tunnel_code("mystery"), "disconnected");
    }
}
