use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::error::SshError;

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_DEPTH: usize = 8;

#[derive(Debug, Clone)]
pub struct ConfigForward {
    pub kind: String,
    pub listen_port: u16,
    pub target_host: String,
    pub target_port: u16,
}

#[derive(Debug, Clone)]
pub struct ConfigEntry {
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub key_path: Option<String>,
    pub jumps: Vec<String>,
    pub warnings: Vec<String>,
    pub agent_forward: bool,
    pub x11_forward: bool,
    pub compression: bool,
    pub proxy_command: Option<String>,
    pub remote_command: Option<String>,
    pub forwards: Vec<ConfigForward>,
}

struct Block {
    patterns: Vec<String>,
    host_name: Option<String>,
    port: Option<u16>,
    username: Option<String>,
    key_path: Option<String>,
    jumps: Option<Vec<String>>,
    agent_forward: Option<bool>,
    x11_forward: Option<bool>,
    compression: Option<bool>,
    proxy_command: Option<String>,
    remote_command: Option<String>,
    forwards: Vec<ConfigForward>,
    unsupported: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigPreview {
    pub index: u32,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: String,
    pub key_path: Option<String>,
    pub jump_names: Vec<String>,
    pub warnings: Vec<String>,
    pub selected: bool,
}

pub fn preview(entries: &[ConfigEntry], existing: &[(String, u16, String)]) -> Vec<ConfigPreview> {
    let known = existing
        .iter()
        .map(|(host, port, user)| (host.to_ascii_lowercase(), *port, user.clone()))
        .collect::<HashSet<_>>();
    entries
        .iter()
        .enumerate()
        .map(|(index, entry)| {
            let mut warnings = entry.warnings.clone();
            if known.contains(&(
                entry.host.to_ascii_lowercase(),
                entry.port,
                entry.username.clone(),
            )) {
                warnings.push("duplicate".to_string());
            }
            let selected = entry.username.trim().is_empty() == false
                && !warnings.iter().any(|warning| warning == "duplicate");
            ConfigPreview {
                index: index as u32,
                name: entry.alias.clone(),
                host: entry.host.clone(),
                port: entry.port,
                username: entry.username.clone(),
                auth: if entry.key_path.is_some() {
                    "key"
                } else {
                    "password"
                }
                .to_string(),
                key_path: entry.key_path.clone(),
                jump_names: entry.jumps.clone(),
                warnings,
                selected,
            }
        })
        .collect()
}

pub fn expand_selection(entries: &[ConfigEntry], selected: &[u32]) -> Vec<u32> {
    let by_alias = entries
        .iter()
        .enumerate()
        .map(|(index, entry)| (entry.alias.to_ascii_lowercase(), index as u32))
        .collect::<HashMap<_, _>>();
    let mut chosen = selected
        .iter()
        .copied()
        .filter(|index| (*index as usize) < entries.len())
        .collect::<HashSet<_>>();
    let mut pending = chosen.iter().copied().collect::<Vec<_>>();
    while let Some(index) = pending.pop() {
        for jump in &entries[index as usize].jumps {
            if let Some(target) = by_alias.get(&jump.to_ascii_lowercase()) {
                if chosen.insert(*target) {
                    pending.push(*target);
                }
            }
        }
    }
    let mut indexes = chosen.into_iter().collect::<Vec<_>>();
    indexes.sort_unstable();
    indexes
}

pub fn load_user_config() -> Result<Vec<ConfigEntry>, SshError> {
    let Some(home) = home_dir() else {
        return Err(SshError::new("config_unreadable"));
    };
    let path = home.join(".ssh").join("config");
    if !path.is_file() {
        return Err(SshError::new("config_missing"));
    }
    let user = local_user();
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    read_file(&path, &home, &user, 0, &mut seen, &mut entries)?;
    Ok(entries)
}

fn read_file(
    path: &Path,
    home: &Path,
    user: &str,
    depth: usize,
    seen: &mut HashSet<PathBuf>,
    entries: &mut Vec<ConfigEntry>,
) -> Result<(), SshError> {
    let mut blocks = Vec::new();
    read_blocks(path, home, depth, seen, &mut blocks)?;
    if depth == 0 {
        entries.extend(materialize(&blocks, home, user));
        resolve_jumps(entries);
    }
    Ok(())
}

fn read_blocks(
    path: &Path,
    home: &Path,
    depth: usize,
    seen: &mut HashSet<PathBuf>,
    blocks: &mut Vec<Block>,
) -> Result<(), SshError> {
    if depth > MAX_DEPTH || !seen.insert(path.to_path_buf()) {
        return Ok(());
    }
    let text = std::fs::read_to_string(path).map_err(|_| SshError::new("config_unreadable"))?;
    if text.len() as u64 > MAX_BYTES {
        return Err(SshError::new("config_unreadable"));
    }
    let mut current: Option<Block> = None;
    for raw in joined_lines(&text) {
        let line = strip_comment(&raw);
        if line.is_empty() {
            continue;
        }
        let Some((key, value)) = split_keyword(line) else {
            continue;
        };
        if key.eq_ignore_ascii_case("host") {
            if let Some(block) = current.take() {
                blocks.push(block);
            }
            let patterns = value.split_whitespace().map(str::to_string).collect::<Vec<_>>();
            if patterns.is_empty() {
                continue;
            }
            current = Some(empty_block(patterns));
            continue;
        }
        if key.eq_ignore_ascii_case("include") {
            if let Some(block) = current.take() {
                blocks.push(block);
            }
            if value.contains('*') || value.contains('?') {
                continue;
            }
            let included = include_path(path, home, value);
            read_blocks(&included, home, depth + 1, seen, blocks)?;
            continue;
        }
        let Some(block) = current.as_mut() else {
            continue;
        };
        apply_keyword(block, key, value);
    }
    if let Some(block) = current {
        blocks.push(block);
    }
    Ok(())
}

fn empty_block(patterns: Vec<String>) -> Block {
    Block {
        patterns,
        host_name: None,
        port: None,
        username: None,
        key_path: None,
        jumps: None,
        agent_forward: None,
        x11_forward: None,
        compression: None,
        proxy_command: None,
        remote_command: None,
        forwards: Vec::new(),
        unsupported: Vec::new(),
    }
}

fn apply_keyword(block: &mut Block, key: &str, value: &str) {
    if key.eq_ignore_ascii_case("hostname") && block.host_name.is_none() {
        block.host_name = Some(value.to_string());
    } else if key.eq_ignore_ascii_case("user") && block.username.is_none() {
        block.username = Some(value.to_string());
    } else if key.eq_ignore_ascii_case("port") && block.port.is_none() {
        if let Ok(port) = value.parse::<u16>() {
            if port > 0 {
                block.port = Some(port);
            }
        }
    } else if key.eq_ignore_ascii_case("identityfile") && block.key_path.is_none() {
        block.key_path = Some(value.to_string());
    } else if key.eq_ignore_ascii_case("proxyjump") && block.jumps.is_none() {
        block.jumps = Some(
            value
                .split(',')
                .map(str::trim)
                .filter(|part| !part.is_empty() && *part != "none")
                .map(strip_jump)
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect(),
        );
    } else if key.eq_ignore_ascii_case("forwardagent") && block.agent_forward.is_none() {
        block.agent_forward = yes_no(value);
    } else if key.eq_ignore_ascii_case("forwardx11") && block.x11_forward.is_none() {
        block.x11_forward = yes_no(value);
    } else if key.eq_ignore_ascii_case("compression") && block.compression.is_none() {
        block.compression = yes_no(value);
    } else if key.eq_ignore_ascii_case("proxycommand") && block.proxy_command.is_none() {
        block.proxy_command = Some(value.to_string());
    } else if key.eq_ignore_ascii_case("remotecommand") && block.remote_command.is_none() {
        block.remote_command = Some(value.to_string());
    } else if key.eq_ignore_ascii_case("localforward") {
        if let Some(forward) = parse_tunnel("local", value) {
            block.forwards.push(forward);
        }
    } else if key.eq_ignore_ascii_case("remoteforward") {
        if let Some(forward) = parse_tunnel("remote", value) {
            block.forwards.push(forward);
        }
    } else if key.eq_ignore_ascii_case("dynamicforward") {
        if let Some(port) = listen_port(value) {
            block.forwards.push(ConfigForward {
                kind: "dynamic".to_string(),
                listen_port: port,
                target_host: String::new(),
                target_port: 0,
            });
        }
    } else if !block.unsupported.iter().any(|item| item.eq_ignore_ascii_case(key)) {
        block.unsupported.push(key.to_string());
    }
}

fn materialize(blocks: &[Block], home: &Path, user: &str) -> Vec<ConfigEntry> {
    let mut entries: Vec<ConfigEntry> = Vec::new();
    for block in blocks {
        for alias in block.patterns.iter().filter(|pattern| is_literal(pattern)) {
            if entries.iter().any(|entry| entry.alias.eq_ignore_ascii_case(alias)) {
                continue;
            }
            entries.push(apply_blocks(blocks, alias, home, user));
        }
    }
    entries
}

fn apply_blocks(blocks: &[Block], alias: &str, home: &Path, user: &str) -> ConfigEntry {
    let mut entry = ConfigEntry {
        alias: alias.to_string(),
        host: alias.to_string(),
        port: 22,
        username: String::new(),
        key_path: None,
        jumps: Vec::new(),
        warnings: Vec::new(),
        agent_forward: false,
        x11_forward: false,
        compression: false,
        proxy_command: None,
        remote_command: None,
        forwards: Vec::new(),
    };
    let mut host_set = false;
    let mut port_set = false;
    let mut user_set = false;
    let mut key_set = false;
    let mut jumps_set = false;
    let mut agent_set = false;
    let mut x11_set = false;
    let mut compression_set = false;
    let mut proxy_set = false;
    let mut remote_set = false;
    for block in blocks {
        if !block_matches(block, alias, if host_set { Some(entry.host.as_str()) } else { None }) {
            continue;
        }
        if !host_set {
            if let Some(host) = block.host_name.clone() {
                entry.host = host;
                host_set = true;
            }
        }
        if !port_set {
            if let Some(port) = block.port {
                entry.port = port;
                port_set = true;
            }
        }
        if !user_set {
            if let Some(username) = block.username.clone() {
                entry.username = username;
                user_set = true;
            }
        }
        if !key_set {
            if let Some(path) = block.key_path.as_deref() {
                let expanded = expand_path(path, home, user, &entry.host);
                if !Path::new(&expanded).is_file() {
                    entry.warnings.push("identity_missing".to_string());
                }
                entry.key_path = Some(expanded);
                key_set = true;
            }
        }
        if !jumps_set {
            if let Some(jumps) = block.jumps.clone() {
                entry.jumps = jumps;
                jumps_set = true;
            }
        }
        if !agent_set {
            if let Some(value) = block.agent_forward {
                entry.agent_forward = value;
                agent_set = true;
            }
        }
        if !x11_set {
            if let Some(value) = block.x11_forward {
                entry.x11_forward = value;
                x11_set = true;
            }
        }
        if !compression_set {
            if let Some(value) = block.compression {
                entry.compression = value;
                compression_set = true;
            }
        }
        if !proxy_set {
            if let Some(command) = block.proxy_command.clone() {
                entry.proxy_command = Some(command);
                proxy_set = true;
            }
        }
        if !remote_set {
            if let Some(command) = block.remote_command.clone() {
                entry.remote_command = Some(command);
                remote_set = true;
            }
        }
        for forward in &block.forwards {
            if entry.forwards.iter().any(|item| item.kind == forward.kind && item.listen_port == forward.listen_port) {
                continue;
            }
            entry.forwards.push(forward.clone());
        }
        if block.patterns.iter().any(|pattern| pattern.eq_ignore_ascii_case(alias)) && !block.unsupported.is_empty() {
            let detail = block.unsupported.join(", ");
            let warning = format!("unsupported:{detail}");
            if !entry.warnings.contains(&warning) {
                entry.warnings.push(warning);
            }
        }
    }
    if entry.username.trim().is_empty() {
        entry.username = local_user();
    }
    entry
}

fn resolve_jumps(entries: &mut [ConfigEntry]) {
    let aliases = entries
        .iter()
        .map(|entry| entry.alias.to_ascii_lowercase())
        .collect::<HashSet<_>>();
    for entry in entries {
        if entry.jumps.is_empty() {
            continue;
        }
        if entry
            .jumps
            .iter()
            .any(|jump| !aliases.contains(&jump.to_ascii_lowercase()))
        {
            entry.jumps.clear();
            entry.warnings.push("jump_missing".to_string());
        }
    }
}

fn yes_no(value: &str) -> Option<bool> {
    match value.to_ascii_lowercase().as_str() {
        "yes" | "true" => Some(true),
        "no" | "false" => Some(false),
        _ => None,
    }
}

fn is_literal(pattern: &str) -> bool {
    !pattern.starts_with('!') && !pattern.contains('*') && !pattern.contains('?')
}

fn block_matches(block: &Block, alias: &str, host: Option<&str>) -> bool {
    patterns_match(&block.patterns, alias) || host.is_some_and(|host| !host.eq_ignore_ascii_case(alias) && patterns_match(&block.patterns, host))
}

fn patterns_match(patterns: &[String], name: &str) -> bool {
    let mut matched = false;
    for pattern in patterns {
        if let Some(negated) = pattern.strip_prefix('!') {
            if glob_match(negated, name) {
                return false;
            }
        } else if glob_match(pattern, name) {
            matched = true;
        }
    }
    matched
}

fn glob_match(pattern: &str, name: &str) -> bool {
    let pattern = pattern.as_bytes();
    let name = name.as_bytes();
    let mut pattern_index = 0;
    let mut name_index = 0;
    let mut star = None;
    let mut mark = 0;
    while name_index < name.len() {
        if pattern_index < pattern.len()
            && (pattern[pattern_index] == b'?' || pattern[pattern_index].eq_ignore_ascii_case(&name[name_index]))
        {
            pattern_index += 1;
            name_index += 1;
        } else if pattern_index < pattern.len() && pattern[pattern_index] == b'*' {
            star = Some(pattern_index);
            pattern_index += 1;
            mark = name_index;
        } else if let Some(star_at) = star {
            pattern_index = star_at + 1;
            mark += 1;
            name_index = mark;
        } else {
            return false;
        }
    }
    while pattern_index < pattern.len() && pattern[pattern_index] == b'*' {
        pattern_index += 1;
    }
    pattern_index == pattern.len()
}

fn parse_tunnel(kind: &str, value: &str) -> Option<ConfigForward> {
    let mut parts = value.split_whitespace();
    let listen = parts.next()?;
    let target = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let (target_host, target_port) = split_host_port(target)?;
    Some(ConfigForward {
        kind: kind.to_string(),
        listen_port: listen_port(listen)?,
        target_host,
        target_port,
    })
}

fn listen_port(value: &str) -> Option<u16> {
    if let Ok(port) = value.parse::<u16>() {
        return (port > 0).then_some(port);
    }
    split_host_port(value).map(|(_host, port)| port)
}

fn split_host_port(value: &str) -> Option<(String, u16)> {
    if let Some(rest) = value.strip_prefix('[') {
        let (host, port) = rest.split_once("]:")?;
        let port = port.parse::<u16>().ok()?;
        return (port > 0 && !host.is_empty()).then(|| (host.to_string(), port));
    }
    let (host, port) = value.rsplit_once(':')?;
    let port = port.parse::<u16>().ok()?;
    (port > 0 && !host.is_empty()).then(|| (host.to_string(), port))
}

fn joined_lines(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut pending = String::new();
    for line in text.lines() {
        let trimmed = line.trim_end();
        if let Some(prefix) = trimmed.strip_suffix('\\') {
            pending.push_str(prefix.trim_end());
            pending.push(' ');
            continue;
        }
        pending.push_str(trimmed);
        lines.push(std::mem::take(&mut pending));
    }
    if !pending.is_empty() {
        lines.push(pending);
    }
    lines
}

fn strip_comment(line: &str) -> &str {
    let mut quote = false;
    for (index, ch) in line.char_indices() {
        if ch == '"' {
            quote = !quote;
        } else if ch == '#' && !quote {
            return line[..index].trim();
        }
    }
    line.trim()
}

fn split_keyword(line: &str) -> Option<(&str, &str)> {
    let line = line.trim();
    let mut parts = line.splitn(2, char::is_whitespace);
    let key = parts.next()?.trim();
    let value = unquote(parts.next()?.trim());
    if key.is_empty() || value.is_empty() {
        return None;
    }
    Some((key, value))
}

fn unquote(value: &str) -> &str {
    value
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .unwrap_or(value)
}

fn strip_jump(value: &str) -> &str {
    let value = value.trim();
    if let Some(rest) = value.strip_prefix('[') {
        return rest.split(']').next().unwrap_or(value).trim();
    }
    let host = value
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(value);
    host.split(':').next().unwrap_or(host).trim()
}

fn expand_path(value: &str, home: &Path, user: &str, host: &str) -> String {
    let mut expanded = value.to_string();
    if let Some(rest) = expanded.strip_prefix("~/") {
        expanded = home.join(rest).to_string_lossy().into_owned();
    }
    expanded = expanded.replace("%%", "\u{1}");
    expanded = expanded.replace("%d", &home.to_string_lossy());
    expanded = expanded.replace("%u", user);
    expanded = expanded.replace("%h", host);
    expanded.replace('\u{1}', "%")
}

fn include_path(from: &Path, home: &Path, value: &str) -> PathBuf {
    let expanded = expand_path(value, home, &local_user(), "");
    let path = PathBuf::from(expanded);
    if path.is_absolute() {
        path
    } else {
        from.parent().unwrap_or(from).join(path)
    }
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(unix)]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
}

fn local_user() -> String {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "user".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_wildcards_and_links_jumps() {
        let home = std::env::temp_dir().join(format!("pixo-ssh-config-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        std::fs::write(home.join(".ssh/id_ed25519"), "key").unwrap();
        std::fs::write(
            home.join(".ssh/config"),
            "\
Host *
  ForwardAgent yes
Host bastion
  HostName 10.0.0.1
  User root
  IdentityFile ~/.ssh/id_ed25519
Host app
  HostName app.internal
  User deploy
  Port 2200
  ProxyJump bastion
  LocalForward 8080 localhost:80
Host other
  ProxyJump missing
",
        )
        .unwrap();
        let mut seen = HashSet::new();
        let mut entries = Vec::new();
        read_file(
            &home.join(".ssh/config"),
            &home,
            "denxuan",
            0,
            &mut seen,
            &mut entries,
        )
        .unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].alias, "bastion");
        assert!(
            entries[0]
                .key_path
                .as_deref()
                .unwrap()
                .ends_with("id_ed25519")
        );
        assert_eq!(entries[1].jumps, vec!["bastion".to_string()]);
        assert!(entries[0].agent_forward);
        assert!(entries[1].agent_forward);
        assert_eq!(entries[1].forwards.len(), 1);
        assert_eq!(entries[1].forwards[0].kind, "local");
        assert_eq!(entries[1].forwards[0].listen_port, 8080);
        assert_eq!(entries[1].forwards[0].target_host, "localhost");
        assert_eq!(entries[1].forwards[0].target_port, 80);
        assert!(entries[1].warnings.is_empty());
        assert!(
            entries[2]
                .warnings
                .iter()
                .any(|warning| warning == "jump_missing")
        );
        assert!(entries[2].jumps.is_empty());
        let selected = expand_selection(&entries, &[1]);
        assert_eq!(selected, vec![0, 1]);
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn a_later_wildcard_fills_fields_the_host_left_empty() {
        let home = std::env::temp_dir().join(format!("pixo-ssh-config-wild-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        std::fs::write(
            home.join(".ssh/config"),
            "\
Host db
  HostName db.internal
  ProxyCommand nc %h %p
  RemoteCommand top
Host *.internal
  User ops
  Compression yes
  ForwardX11 yes
",
        )
        .unwrap();
        let mut seen = HashSet::new();
        let mut entries = Vec::new();
        read_file(&home.join(".ssh/config"), &home, "denxuan", 0, &mut seen, &mut entries).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].host, "db.internal");
        assert_eq!(entries[0].username, "ops");
        assert!(entries[0].compression);
        assert!(entries[0].x11_forward);
        assert_eq!(entries[0].proxy_command.as_deref(), Some("nc %h %p"));
        assert_eq!(entries[0].remote_command.as_deref(), Some("top"));
        let _ = std::fs::remove_dir_all(home);
    }
}
