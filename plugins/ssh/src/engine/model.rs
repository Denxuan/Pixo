pub use pixo_hosts::{AuthKind, Host, HostDraft, NormalizedHost};

use serde::{Deserialize, Serialize};

use super::error::SshError;

pub fn normalize(draft: HostDraft) -> Result<NormalizedHost, SshError> {
    pixo_hosts::prepare(draft).map_err(SshError::new)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: i64,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetDraft {
    pub id: Option<i64>,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardView {
    pub id: u64,
    pub session_id: u64,
    pub kind: String,
    pub listen_port: u16,
    pub target_host: String,
    pub target_port: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedForwardView {
    pub id: i64,
    pub kind: String,
    pub listen_port: u16,
    pub target_host: String,
    pub target_port: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshStatus {
    pub enabled: bool,
    pub keyring_available: bool,
    pub agent_available: bool,
    pub keepalive_secs: u32,
    pub sessions: usize,
    pub db_path: String,
}


#[cfg(test)]
mod tests {
    use super::{AuthKind, HostDraft, normalize};

    fn draft() -> HostDraft {
        HostDraft {
            id: None,
            name: "  ".into(),
            group_name: Some("  ".into()),
            host: " [example.com] ".into(),
            port: 22,
            username: "root".into(),
            auth: AuthKind::Password,
            key_path: None,
            remember: false,
            start_dir: Some(" /var/tmp ".into()),
            term: None,
            jumps: Vec::new(),
            agent_forward: false,
            login_command: None,
            x11_forward: false,
            compression: false,
            encoding: None,
            remote_command: None,
            proxy_command: None,
            note: None,
            icon: None,
        }
    }

    #[test]
    fn defaults_name_term_and_strips_brackets() {
        let host = normalize(draft()).unwrap();
        assert_eq!(host.name, "example.com");
        assert_eq!(host.host, "example.com");
        assert_eq!(host.term, "xterm-256color");
        assert_eq!(host.group_name, None);
        assert_eq!(host.start_dir.as_deref(), Some("/var/tmp"));
        assert!(!host.remember);
        assert!(!host.agent_forward);
    }

    #[test]
    fn key_auth_requires_a_path() {
        let mut draft = draft();
        draft.auth = AuthKind::Key;
        assert!(normalize(draft).is_err());
    }
}
