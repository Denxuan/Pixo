use std::collections::{HashMap, HashSet};

use serde::Deserialize;

use super::error::SshError;
use super::model::{AuthKind, HostDraft, normalize};

const MAX_HOSTS: usize = 500;

#[derive(Debug, Clone)]
pub struct PreparedHost {
    pub old_id: i64,
    pub username: String,
    pub host: String,
    pub port: u16,
    pub draft: HostDraft,
    pub jumps: Vec<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImportCounts {
    pub imported: u32,
    pub skipped: u32,
    pub unmatched: u32,
    pub dropped: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostFile {
    id: i64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    group_name: Option<String>,
    host: String,
    port: u16,
    username: String,
    auth: AuthKind,
    #[serde(default)]
    key_path: Option<String>,
    #[serde(default)]
    start_dir: Option<String>,
    #[serde(default)]
    term: Option<String>,
    #[serde(default)]
    jumps: Vec<i64>,
    #[serde(default)]
    agent_forward: bool,
    #[serde(default)]
    login_command: Option<String>,
    #[serde(default)]
    x11_forward: bool,
    #[serde(default)]
    compression: bool,
    #[serde(default)]
    encoding: Option<String>,
    #[serde(default)]
    remote_command: Option<String>,
    #[serde(default)]
    proxy_command: Option<String>,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    icon: Option<String>,
}

pub fn prepare_hosts(body: &str) -> Result<Vec<PreparedHost>, SshError> {
    let files: Vec<HostFile> =
        serde_json::from_str(body).map_err(|_| SshError::new("invalid_input"))?;
    if files.len() > MAX_HOSTS {
        return Err(SshError::new("too_large"));
    }
    let mut seen = HashSet::new();
    let mut prepared = Vec::with_capacity(files.len());
    for file in files {
        if file.id <= 0 || !seen.insert(file.id) {
            return Err(SshError::new("invalid_input"));
        }
        if file.jumps.len() > 8 || file.jumps.iter().any(|jump| *jump <= 0 || *jump == file.id) {
            return Err(SshError::new("invalid_input"));
        }
        let mut jump_seen = HashSet::new();
        if file.jumps.iter().any(|jump| !jump_seen.insert(*jump)) {
            return Err(SshError::new("invalid_input"));
        }
        let draft = HostDraft {
            id: None,
            name: file.name,
            group_name: file.group_name,
            host: file.host,
            port: file.port,
            username: file.username,
            auth: file.auth,
            key_path: file.key_path,
            remember: false,
            start_dir: file.start_dir,
            term: file.term,
            jumps: Vec::new(),
            agent_forward: file.agent_forward,
            login_command: file.login_command,
            x11_forward: file.x11_forward,
            compression: file.compression,
            encoding: file.encoding,
            remote_command: file.remote_command,
            proxy_command: file.proxy_command,
            note: file.note,
            icon: file.icon,
        };
        let normalized = normalize(draft.clone())?;
        prepared.push(PreparedHost {
            old_id: file.id,
            username: normalized.username,
            host: normalized.host,
            port: normalized.port,
            draft,
            jumps: file.jumps,
        });
    }
    Ok(prepared)
}

pub fn resolve_jumps(old_to_new: &HashMap<i64, i64>, jumps: &[i64]) -> (Vec<i64>, u32) {
    let mut resolved = Vec::new();
    let mut dropped = 0u32;
    for jump in jumps {
        match old_to_new.get(jump) {
            Some(id) if !resolved.contains(id) => resolved.push(*id),
            _ => dropped += 1,
        }
    }
    (resolved, dropped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(id: i64, name: &str, jumps: Vec<i64>) -> String {
        format!(
            r#"{{"id":{id},"name":"{name}","host":"10.0.0.{id}","port":22,"username":"dev","auth":"key","keyPath":"/tmp/id_ed25519","remember":true,"jumps":{jumps},"agentForward":false,"sortOrder":1,"groupName":"lab","term":"xterm-256color"}}"#,
            jumps = serde_json::to_string(&jumps).unwrap()
        )
    }

    #[test]
    fn import_keeps_the_path_and_drops_the_remembered_secret() {
        let prepared = prepare_hosts(&format!("[{}]", host(4, "edge", vec![1]))).unwrap();
        assert_eq!(prepared.len(), 1);
        assert!(!prepared[0].draft.remember);
        assert_eq!(
            prepared[0].draft.key_path.as_deref(),
            Some("/tmp/id_ed25519")
        );
        assert_eq!(prepared[0].jumps, vec![1]);
        assert_eq!(prepared[0].draft.group_name.as_deref(), Some("lab"));
    }

    #[test]
    fn a_jump_uses_the_new_id_and_a_missing_jump_is_counted() {
        let mut map = HashMap::new();
        map.insert(1, 9);
        map.insert(2, 8);
        let (jumps, dropped) = resolve_jumps(&map, &[2, 1, 7]);
        assert_eq!(jumps, vec![8, 9]);
        assert_eq!(dropped, 1);
    }

    #[test]
    fn a_file_with_a_repeated_id_is_rejected() {
        let body = format!("[{},{}]", host(1, "a", vec![]), host(1, "b", vec![]));
        assert_eq!(prepare_hosts(&body).unwrap_err().code, "invalid_input");
    }
}
