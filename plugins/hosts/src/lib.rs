use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS ssh_hosts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  group_name TEXT,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 22,
  username TEXT NOT NULL,
  auth TEXT NOT NULL CHECK (auth IN ('password', 'key', 'agent')),
  key_path TEXT,
  remember INTEGER NOT NULL DEFAULT 0,
  start_dir TEXT,
  term TEXT NOT NULL DEFAULT 'xterm-256color',
  sort_order INTEGER NOT NULL DEFAULT 0,
  agent_forward INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  login_command TEXT,
  x11_forward INTEGER NOT NULL DEFAULT 0,
  compression INTEGER NOT NULL DEFAULT 0,
  encoding TEXT NOT NULL DEFAULT 'utf-8',
  remote_command TEXT,
  proxy_command TEXT,
  note TEXT,
  icon TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ssh_hosts_order ON ssh_hosts (group_name, sort_order, id);
CREATE TABLE IF NOT EXISTS catalog_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ssh_jumps (
  host_id INTEGER NOT NULL REFERENCES ssh_hosts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  jump_id INTEGER NOT NULL REFERENCES ssh_hosts(id) ON DELETE RESTRICT,
  PRIMARY KEY (host_id, position)
);
";

#[derive(Debug)]
pub struct Error {
    pub code: &'static str,
    pub params: serde_json::Value,
}

impl Error {
    fn new(code: &'static str) -> Self {
        Self {
            code,
            params: serde_json::json!({}),
        }
    }

    fn with_params(code: &'static str, params: serde_json::Value) -> Self {
        Self { code, params }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthKind {
    Password,
    Key,
    Agent,
}

impl AuthKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Password => "password",
            Self::Key => "key",
            Self::Agent => "agent",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "password" => Some(Self::Password),
            "key" => Some(Self::Key),
            "agent" => Some(Self::Agent),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: i64,
    pub name: String,
    pub group_name: Option<String>,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthKind,
    pub key_path: Option<String>,
    pub remember: bool,
    pub start_dir: Option<String>,
    pub term: String,
    pub sort_order: i64,
    #[serde(default)]
    pub jumps: Vec<i64>,
    #[serde(default)]
    pub agent_forward: bool,
    #[serde(default)]
    pub last_used_at: i64,
    #[serde(default)]
    pub login_command: Option<String>,
    #[serde(default)]
    pub x11_forward: bool,
    #[serde(default)]
    pub compression: bool,
    #[serde(default)]
    pub encoding: String,
    #[serde(default)]
    pub remote_command: Option<String>,
    #[serde(default)]
    pub proxy_command: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDraft {
    pub id: Option<i64>,
    pub name: String,
    pub group_name: Option<String>,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthKind,
    pub key_path: Option<String>,
    #[serde(default)]
    pub remember: bool,
    pub start_dir: Option<String>,
    pub term: Option<String>,
    #[serde(default)]
    pub jumps: Vec<i64>,
    #[serde(default)]
    pub agent_forward: bool,
    #[serde(default)]
    pub login_command: Option<String>,
    #[serde(default)]
    pub x11_forward: bool,
    #[serde(default)]
    pub compression: bool,
    #[serde(default)]
    pub encoding: Option<String>,
    #[serde(default)]
    pub remote_command: Option<String>,
    #[serde(default)]
    pub proxy_command: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NormalizedHost {
    pub id: Option<i64>,
    pub name: String,
    pub group_name: Option<String>,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthKind,
    pub key_path: Option<String>,
    pub remember: bool,
    pub start_dir: Option<String>,
    pub term: String,
    pub jumps: Vec<i64>,
    pub agent_forward: bool,
    pub login_command: Option<String>,
    pub x11_forward: bool,
    pub compression: bool,
    pub encoding: String,
    pub remote_command: Option<String>,
    pub proxy_command: Option<String>,
    pub note: Option<String>,
    pub icon: Option<String>,
}

pub struct Catalog {
    conn: Connection,
}

impl Catalog {
    pub fn open(path: &Path) -> Result<Self, Error> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|_| Error::new("storage"))?;
        }
        let conn = Connection::open(path).map_err(storage)?;
        conn.busy_timeout(std::time::Duration::from_millis(2_000)).map_err(storage)?;
        conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(())).map_err(storage)?;
        conn.execute_batch("PRAGMA foreign_keys = ON").map_err(storage)?;
        conn.execute_batch(SCHEMA).map_err(storage)?;
        ensure_column(&conn, "login_command", "ALTER TABLE ssh_hosts ADD COLUMN login_command TEXT")?;
        ensure_column(&conn, "x11_forward", "ALTER TABLE ssh_hosts ADD COLUMN x11_forward INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(&conn, "compression", "ALTER TABLE ssh_hosts ADD COLUMN compression INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(&conn, "encoding", "ALTER TABLE ssh_hosts ADD COLUMN encoding TEXT NOT NULL DEFAULT 'utf-8'")?;
        ensure_column(&conn, "remote_command", "ALTER TABLE ssh_hosts ADD COLUMN remote_command TEXT")?;
        ensure_column(&conn, "proxy_command", "ALTER TABLE ssh_hosts ADD COLUMN proxy_command TEXT")?;
        ensure_column(&conn, "note", "ALTER TABLE ssh_hosts ADD COLUMN note TEXT")?;
        ensure_column(&conn, "icon", "ALTER TABLE ssh_hosts ADD COLUMN icon TEXT")?;
        Ok(Self { conn })
    }

    /// Copies hosts out of an older SSH database once. Later deletions stay deleted.
    pub fn adopt_connection(&self, legacy: &Connection) -> Result<(), Error> {
        if !table_exists(legacy, "ssh_hosts") {
            return Ok(());
        }
        self.conn.execute_batch("BEGIN IMMEDIATE").map_err(storage)?;
        let copied = (|| {
            if adopted(self).map_err(storage)? {
                return Ok(());
            }
            let count: i64 = self
                .conn
                .query_row("SELECT COUNT(*) FROM ssh_hosts", [], |row| row.get(0))
                .map_err(storage)?;
            if count == 0 {
                let hosts = read_legacy_hosts(legacy)?;
                let jumps = read_legacy_jumps(legacy)?;
                for host in &hosts {
                    self.conn
                        .execute(
                            "INSERT INTO ssh_hosts
                             (id, name, group_name, host, port, username, auth, key_path, remember, start_dir, term, sort_order, agent_forward, last_used_at, created_at, updated_at)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                            params![
                                host.id,
                                host.name,
                                host.group_name,
                                host.host,
                                host.port,
                                host.username,
                                host.auth,
                                host.key_path,
                                host.remember,
                                host.start_dir,
                                host.term,
                                host.sort_order,
                                host.agent_forward,
                                host.last_used_at,
                                host.created_at,
                                host.updated_at,
                            ],
                        )
                        .map_err(storage)?;
                }
                for jump in &jumps {
                    self.conn
                        .execute(
                            "INSERT INTO ssh_jumps (host_id, position, jump_id) VALUES (?1, ?2, ?3)",
                            params![jump.0, jump.1, jump.2],
                        )
                        .map_err(storage)?;
                }
            }
            self.conn
                .execute(
                    "INSERT INTO catalog_meta (key, value) VALUES ('adopted', 'true')
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    [],
                )
                .map_err(storage)?;
            Ok(())
        })();
        if copied.is_ok() {
            self.conn.execute_batch("COMMIT").map_err(storage)?;
        } else {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        copied
    }

    pub fn adopt_file(&self, path: &Path) -> Result<(), Error> {
        if !path.is_file() {
            return Ok(());
        }
        let legacy = Connection::open(path).map_err(storage)?;
        self.adopt_connection(&legacy)
    }

    pub fn list(&self) -> Result<Vec<Host>, Error> {
        let mut statement = self
            .conn
            .prepare(
                "SELECT id, name, group_name, host, port, username, auth, key_path, remember, start_dir, term, sort_order, agent_forward, last_used_at, login_command, x11_forward, compression, encoding, remote_command, proxy_command, note, icon
                 FROM ssh_hosts
                 ORDER BY group_name IS NOT NULL, group_name, sort_order, id",
            )
            .map_err(storage)?;
        let rows = statement.query_map([], row_to_host).map_err(storage)?;
        let hosts = rows.collect::<Result<Vec<_>, _>>().map_err(storage)?;
        self.attach_jumps(hosts)
    }

    pub fn get(&self, id: i64) -> Result<Host, Error> {
        self.conn
            .query_row(
                "SELECT id, name, group_name, host, port, username, auth, key_path, remember, start_dir, term, sort_order, agent_forward, last_used_at, login_command, x11_forward, compression, encoding, remote_command, proxy_command, note, icon
                 FROM ssh_hosts WHERE id = ?1",
                params![id],
                row_to_host,
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| Error::new("not_found"))
            .and_then(|host| self.attach_jumps(vec![host]).map(|mut hosts| hosts.remove(0)))
    }

    pub fn touch_used(&self, id: i64, now: i64) -> Result<(), Error> {
        let changed = self
            .conn
            .execute("UPDATE ssh_hosts SET last_used_at = ?1 WHERE id = ?2", params![now, id])
            .map_err(storage)?;
        if changed == 0 {
            return Err(Error::new("not_found"));
        }
        Ok(())
    }

    pub fn reorder(&self, ids: &[i64]) -> Result<(), Error> {
        if ids.is_empty() || ids.len() > 500 {
            return Err(Error::new("invalid_input"));
        }
        let mut seen = HashSet::new();
        if ids.iter().any(|id| *id <= 0 || !seen.insert(*id)) {
            return Err(Error::new("invalid_input"));
        }
        self.conn.execute_batch("BEGIN IMMEDIATE").map_err(storage)?;
        let saved = (|| {
            for (index, id) in ids.iter().enumerate() {
                let changed = self
                    .conn
                    .execute(
                        "UPDATE ssh_hosts SET sort_order = ?1 WHERE id = ?2",
                        params![index as i64, id],
                    )
                    .map_err(storage)?;
                if changed == 0 {
                    return Err(Error::new("not_found"));
                }
            }
            Ok(())
        })();
        if saved.is_ok() {
            self.conn.execute_batch("COMMIT").map_err(storage)?;
        } else {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        saved
    }

    pub fn set_remember(&self, id: i64, remember: bool, now: i64) -> Result<(), Error> {
        let changed = self
            .conn
            .execute(
                "UPDATE ssh_hosts SET remember = ?1, updated_at = ?2 WHERE id = ?3",
                params![remember, now, id],
            )
            .map_err(storage)?;
        if changed == 0 {
            return Err(Error::new("not_found"));
        }
        Ok(())
    }

    pub fn save(&self, host: &NormalizedHost, now: i64) -> Result<Host, Error> {
        self.conn.execute_batch("BEGIN IMMEDIATE").map_err(storage)?;
        let saved = self.save_in_transaction(host, now);
        if saved.is_ok() {
            self.conn.execute_batch("COMMIT").map_err(storage)?;
        } else {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        saved
    }

    pub fn delete(&self, id: i64, detach: bool) -> Result<(), Error> {
        let names = self.dependent_names(id)?;
        if !names.is_empty() && !detach {
            return Err(Error::with_params(
                "jump_in_use",
                serde_json::json!({ "hosts": names.join("、") }),
            ));
        }
        self.conn.execute_batch("BEGIN IMMEDIATE").map_err(storage)?;
        let deleted = (|| {
            self.conn
                .execute("DELETE FROM ssh_jumps WHERE host_id = ?1 OR jump_id = ?1", params![id])
                .map_err(storage)?;
            let changed = self
                .conn
                .execute("DELETE FROM ssh_hosts WHERE id = ?1", params![id])
                .map_err(storage)?;
            if changed == 0 {
                return Err(Error::new("not_found"));
            }
            Ok(())
        })();
        if deleted.is_ok() {
            self.conn.execute_batch("COMMIT").map_err(storage)?;
        } else {
            let _ = self.conn.execute_batch("ROLLBACK");
        }
        deleted
    }

    pub fn dependent_names(&self, id: i64) -> Result<Vec<String>, Error> {
        let mut statement = self
            .conn
            .prepare(
                "SELECT h.name FROM ssh_jumps j JOIN ssh_hosts h ON h.id = j.host_id WHERE j.jump_id = ?1 ORDER BY h.name",
            )
            .map_err(storage)?;
        let rows = statement.query_map(params![id], |row| row.get(0)).map_err(storage)?;
        rows.collect::<Result<Vec<String>, _>>().map_err(storage)
    }

    fn save_in_transaction(&self, host: &NormalizedHost, now: i64) -> Result<Host, Error> {
        let auth = host.auth.as_str();
        if let Some(id) = host.id {
            let changed = self
                .conn
                .execute(
                    "UPDATE ssh_hosts
                     SET name = ?1, group_name = ?2, host = ?3, port = ?4, username = ?5,
                         auth = ?6, key_path = ?7, remember = ?8, start_dir = ?9, term = ?10,
                         agent_forward = ?11, login_command = ?12, x11_forward = ?13,
                         compression = ?14, encoding = ?15, remote_command = ?16,
                         proxy_command = ?17, note = ?18, icon = ?19, updated_at = ?20
                     WHERE id = ?21",
                    params![
                        host.name,
                        host.group_name,
                        host.host,
                        host.port,
                        host.username,
                        auth,
                        host.key_path,
                        host.remember,
                        host.start_dir,
                        host.term,
                        host.agent_forward,
                        host.login_command,
                        host.x11_forward,
                        host.compression,
                        host.encoding,
                        host.remote_command,
                        host.proxy_command,
                        host.note,
                        host.icon,
                        now,
                        id,
                    ],
                )
                .map_err(storage)?;
            if changed == 0 {
                return Err(Error::new("not_found"));
            }
            self.replace_jumps(id, &host.jumps)?;
            return self.get(id);
        }
        let sort_order: i64 = self
            .conn
            .query_row("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM ssh_hosts", [], |row| row.get(0))
            .map_err(storage)?;
        self.conn
            .execute(
                "INSERT INTO ssh_hosts
                 (name, group_name, host, port, username, auth, key_path, remember, start_dir, term, sort_order, agent_forward, login_command, x11_forward, compression, encoding, remote_command, proxy_command, note, icon, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?21)",
                params![
                    host.name,
                    host.group_name,
                    host.host,
                    host.port,
                    host.username,
                    auth,
                    host.key_path,
                    host.remember,
                    host.start_dir,
                    host.term,
                    sort_order,
                    host.agent_forward,
                    host.login_command,
                    host.x11_forward,
                    host.compression,
                    host.encoding,
                    host.remote_command,
                    host.proxy_command,
                    host.note,
                    host.icon,
                    now,
                ],
            )
            .map_err(storage)?;
        let id = self.conn.last_insert_rowid();
        self.replace_jumps(id, &host.jumps)?;
        self.get(id)
    }

    fn attach_jumps(&self, mut hosts: Vec<Host>) -> Result<Vec<Host>, Error> {
        let mut statement = self
            .conn
            .prepare("SELECT host_id, jump_id FROM ssh_jumps ORDER BY host_id, position")
            .map_err(storage)?;
        let rows = statement
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))
            .map_err(storage)?;
        let mut jumps = HashMap::<i64, Vec<i64>>::new();
        for row in rows {
            let (host_id, jump_id) = row.map_err(storage)?;
            jumps.entry(host_id).or_default().push(jump_id);
        }
        for host in &mut hosts {
            host.jumps = jumps.remove(&host.id).unwrap_or_default();
        }
        Ok(hosts)
    }

    fn replace_jumps(&self, host_id: i64, jumps: &[i64]) -> Result<(), Error> {
        self.ensure_jumps(host_id, jumps)?;
        self.conn
            .execute("DELETE FROM ssh_jumps WHERE host_id = ?1", params![host_id])
            .map_err(storage)?;
        for (position, jump_id) in jumps.iter().enumerate() {
            self.conn
                .execute(
                    "INSERT INTO ssh_jumps (host_id, position, jump_id) VALUES (?1, ?2, ?3)",
                    params![host_id, position as i64, jump_id],
                )
                .map_err(storage)?;
        }
        Ok(())
    }

    fn ensure_jumps(&self, host_id: i64, jumps: &[i64]) -> Result<(), Error> {
        for jump_id in jumps {
            let exists: i64 = self
                .conn
                .query_row("SELECT COUNT(*) FROM ssh_hosts WHERE id = ?1", params![jump_id], |row| row.get(0))
                .map_err(storage)?;
            if exists == 0 {
                return Err(Error::new("invalid_input"));
            }
        }
        if jumps.is_empty() {
            return Ok(());
        }
        let mut edges = HashMap::<i64, Vec<i64>>::new();
        let mut statement = self
            .conn
            .prepare("SELECT host_id, jump_id FROM ssh_jumps ORDER BY position")
            .map_err(storage)?;
        let rows = statement
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))
            .map_err(storage)?;
        for row in rows {
            let (from, to) = row.map_err(storage)?;
            if from != host_id {
                edges.entry(from).or_default().push(to);
            }
        }
        edges.insert(host_id, jumps.to_vec());
        let mut pending = jumps.to_vec();
        let mut seen = HashSet::new();
        while let Some(current) = pending.pop() {
            if current == host_id {
                return Err(Error::new("jump_cycle"));
            }
            if !seen.insert(current) {
                continue;
            }
            if let Some(next) = edges.get(&current) {
                pending.extend(next.iter().copied());
            }
        }
        Ok(())
    }
}

pub fn prepare(draft: HostDraft) -> Result<NormalizedHost, &'static str> {
    let host = normalize_host(&draft.host)?;
    let username = draft.username.trim();
    if username.is_empty() || username.chars().count() > 128 || username.chars().any(char::is_whitespace) {
        return Err("invalid_input");
    }
    if draft.port == 0 {
        return Err("invalid_input");
    }
    let name = {
        let trimmed = draft.name.trim();
        let name = if trimmed.is_empty() { host.as_str() } else { trimmed };
        if name.chars().count() > 128 {
            return Err("invalid_input");
        }
        name.to_string()
    };
    let group_name = match draft.group_name.as_deref().map(str::trim) {
        Some(group) if !group.is_empty() => {
            if group.chars().count() > 64 {
                return Err("invalid_input");
            }
            Some(group.to_string())
        }
        _ => None,
    };
    let key_path = match draft.auth {
        AuthKind::Password | AuthKind::Agent => None,
        AuthKind::Key => {
            let path = draft.key_path.as_deref().map(str::trim).unwrap_or("");
            if path.is_empty() || path.len() > 1024 || path.chars().any(|char| char == '\0') {
                return Err("invalid_input");
            }
            Some(path.to_string())
        }
    };
    let mut jumps = Vec::new();
    for jump in draft.jumps {
        if jump <= 0 || Some(jump) == draft.id || jumps.contains(&jump) {
            return Err("invalid_input");
        }
        jumps.push(jump);
    }
    if jumps.len() > 8 {
        return Err("invalid_input");
    }
    let remember = matches!(draft.auth, AuthKind::Password | AuthKind::Key) && draft.remember;
    let start_dir = match draft.start_dir.as_deref().map(str::trim) {
        Some(dir) if !dir.is_empty() => {
            if dir.len() > 512 || dir.chars().any(|char| char == '\0' || char == '\n' || char == '\r') {
                return Err("invalid_input");
            }
            Some(dir.to_string())
        }
        _ => None,
    };
    let term = match draft.term.as_deref().map(str::trim) {
        Some(term) if !term.is_empty() => {
            if !is_term(term) {
                return Err("invalid_input");
            }
            term.to_string()
        }
        _ => "xterm-256color".to_string(),
    };
    Ok(NormalizedHost {
        id: draft.id,
        name,
        group_name,
        host,
        port: draft.port,
        username: username.to_string(),
        auth: draft.auth,
        key_path,
        remember,
        start_dir,
        term,
        jumps,
        agent_forward: draft.agent_forward,
        login_command: login_command(draft.login_command.as_deref())?,
        x11_forward: draft.x11_forward,
        compression: draft.compression,
        encoding: encoding(draft.encoding.as_deref())?,
        remote_command: single_line(draft.remote_command.as_deref(), 4096)?,
        proxy_command: single_line(draft.proxy_command.as_deref(), 1024)?,
        note: note(draft.note.as_deref())?,
        icon: icon_name(draft.icon.as_deref())?,
    })
}

fn login_command(value: Option<&str>) -> Result<Option<String>, &'static str> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.len() > 4096 || text.contains('\0') {
        return Err("invalid_input");
    }
    Ok(Some(text.to_string()))
}

fn single_line(value: Option<&str>, limit: usize) -> Result<Option<String>, &'static str> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.len() > limit || text.chars().any(|char| char == '\0' || char == '\n' || char == '\r') {
        return Err("invalid_input");
    }
    Ok(Some(text.to_string()))
}

fn note(value: Option<&str>) -> Result<Option<String>, &'static str> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.len() > 2000 || text.contains('\0') {
        return Err("invalid_input");
    }
    Ok(Some(text.to_string()))
}

fn encoding(value: Option<&str>) -> Result<String, &'static str> {
    match value.map(str::trim).filter(|text| !text.is_empty()).unwrap_or("utf-8") {
        "utf-8" | "UTF-8" => Ok("utf-8".to_string()),
        "gbk" | "GBK" | "gb2312" | "GB2312" => Ok("gbk".to_string()),
        _ => Err("invalid_input"),
    }
}

fn icon_name(value: Option<&str>) -> Result<Option<String>, &'static str> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    match text {
        "server" | "cloud" | "database" | "code" | "desktop" => Ok(Some(text.to_string())),
        _ => Err("invalid_input"),
    }
}

pub fn normalize_host(value: &str) -> Result<String, &'static str> {
    let host = value.trim().trim_matches(|char| char == '[' || char == ']');
    if host.is_empty()
        || host.len() > 255
        || host.chars().any(|char| char.is_whitespace() || matches!(char, '/' | ',' | '@' | '#' | '\\'))
    {
        return Err("invalid_input");
    }
    Ok(host.to_string())
}

/// Shared catalog next to plugin data directories: `{app data}/hosts/hosts.db`.
pub fn shared_database(plugin_data_dir: &Path) -> std::path::PathBuf {
    plugin_data_dir
        .parent()
        .unwrap_or(plugin_data_dir)
        .join("hosts")
        .join("hosts.db")
}

/// Opens the shared catalog and, when it is still empty, copies hosts saved by an older SSH plugin.
pub fn open_shared(plugin_data_dir: &Path) -> Result<Catalog, Error> {
    let catalog = Catalog::open(&shared_database(plugin_data_dir))?;
    let legacy = plugin_data_dir
        .parent()
        .unwrap_or(plugin_data_dir)
        .join("ssh")
        .join("hosts.db");
    catalog.adopt_file(&legacy)?;
    Ok(catalog)
}

fn is_term(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    value.len() <= 64
        && first.is_ascii_alphanumeric()
        && chars.all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.' | '+'))
}

fn storage(error: impl std::fmt::Display) -> Error {
    eprintln!("shared hosts: {error}");
    Error::new("storage")
}

fn adopted(catalog: &Catalog) -> Result<bool, rusqlite::Error> {
    let value: Option<String> = catalog
        .conn
        .query_row(
            "SELECT value FROM catalog_meta WHERE key = 'adopted'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(value.as_deref() == Some("true"))
}

fn table_exists(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        params![name],
        |row| row.get::<_, i64>(0),
    )
    .unwrap_or(0)
        > 0
}

struct LegacyHost {
    id: i64,
    name: String,
    group_name: Option<String>,
    host: String,
    port: u16,
    username: String,
    auth: String,
    key_path: Option<String>,
    remember: i64,
    start_dir: Option<String>,
    term: String,
    sort_order: i64,
    agent_forward: i64,
    last_used_at: i64,
    created_at: i64,
    updated_at: i64,
}

fn column_names(conn: &Connection) -> Result<HashSet<String>, Error> {
    let mut statement = conn.prepare("SELECT name FROM pragma_table_info('ssh_hosts')").map_err(storage)?;
    let rows = statement.query_map([], |row| row.get::<_, String>(0)).map_err(storage)?;
    rows.collect::<Result<HashSet<_>, _>>().map_err(storage)
}

fn read_legacy_hosts(conn: &Connection) -> Result<Vec<LegacyHost>, Error> {
    let columns = column_names(conn)?;
    let mut statement = conn
        .prepare(
            "SELECT id, name, group_name, host, port, username, auth, key_path, start_dir, term, sort_order, created_at, updated_at FROM ssh_hosts",
        )
        .map_err(storage)?;
    let rows = statement
        .query_map([], |row| {
            Ok(LegacyHost {
                id: row.get(0)?,
                name: row.get(1)?,
                group_name: row.get(2)?,
                host: row.get(3)?,
                port: row.get(4)?,
                username: row.get(5)?,
                auth: row.get(6)?,
                key_path: row.get(7)?,
                remember: 0,
                start_dir: row.get(8)?,
                term: row.get(9)?,
                sort_order: row.get(10)?,
                agent_forward: 0,
                last_used_at: 0,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })
        .map_err(storage)?;
    let mut hosts = rows.collect::<Result<Vec<_>, _>>().map_err(storage)?;
    if columns.contains("remember") || columns.contains("agent_forward") || columns.contains("last_used_at") {
        for host in &mut hosts {
            if columns.contains("remember") {
                host.remember = optional_i64(conn, "remember", host.id)?;
            }
            if columns.contains("agent_forward") {
                host.agent_forward = optional_i64(conn, "agent_forward", host.id)?;
            }
            if columns.contains("last_used_at") {
                host.last_used_at = optional_i64(conn, "last_used_at", host.id)?;
            }
        }
    }
    Ok(hosts)
}

fn optional_i64(conn: &Connection, column: &str, id: i64) -> Result<i64, Error> {
    let sql = format!("SELECT {column} FROM ssh_hosts WHERE id = ?1");
    conn.query_row(&sql, params![id], |row| row.get(0)).map_err(storage)
}

fn read_legacy_jumps(conn: &Connection) -> Result<Vec<(i64, i64, i64)>, Error> {
    if !table_exists(conn, "ssh_jumps") {
        return Ok(Vec::new());
    }
    let mut statement = conn
        .prepare("SELECT host_id, position, jump_id FROM ssh_jumps ORDER BY host_id, position")
        .map_err(storage)?;
    let rows = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .map_err(storage)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(storage)
}

fn row_to_host(row: &rusqlite::Row<'_>) -> rusqlite::Result<Host> {
    let auth: String = row.get(6)?;
    Ok(Host {
        id: row.get(0)?,
        name: row.get(1)?,
        group_name: row.get(2)?,
        host: row.get(3)?,
        port: row.get(4)?,
        username: row.get(5)?,
        auth: AuthKind::parse(&auth).ok_or_else(|| {
            rusqlite::Error::InvalidColumnType(6, "auth".into(), rusqlite::types::Type::Text)
        })?,
        key_path: row.get(7)?,
        remember: row.get::<_, i64>(8)? != 0,
        start_dir: row.get(9)?,
        term: row.get(10)?,
        sort_order: row.get(11)?,
        jumps: Vec::new(),
        agent_forward: row.get::<_, i64>(12)? != 0,
        last_used_at: row.get(13)?,
        login_command: row.get(14)?,
        x11_forward: row.get::<_, i64>(15)? != 0,
        compression: row.get::<_, i64>(16)? != 0,
        encoding: {
            let value: String = row.get(17)?;
            if value == "gbk" { "gbk".to_string() } else { "utf-8".to_string() }
        },
        remote_command: row.get(18)?,
        proxy_command: row.get(19)?,
        note: row.get(20)?,
        icon: row.get(21)?,
    })
}

fn ensure_column(conn: &Connection, name: &str, sql: &str) -> Result<(), Error> {
    if column_names(conn)?.contains(name) {
        return Ok(());
    }
    conn.execute_batch(sql).map_err(storage)
}

#[cfg(test)]
mod tests {
    use super::{AuthKind, Catalog, HostDraft, prepare};

    #[test]
    fn a_host_saved_by_one_catalog_is_visible_to_another() {
        let dir = std::env::temp_dir().join(format!(
            "pixo-hosts-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()
        ));
        let path = dir.join("hosts.db");
        let first = Catalog::open(&path).unwrap();
        let draft = prepare(HostDraft {
            id: None,
            name: "build".into(),
            group_name: None,
            host: "example.com".into(),
            port: 22,
            username: "dev".into(),
            auth: AuthKind::Password,
            key_path: None,
            remember: false,
            start_dir: None,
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
        })
        .unwrap();
        let saved = first.save(&draft, 1).unwrap();
        let second = Catalog::open(&path).unwrap();
        let listed = second.list().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, saved.id);
        assert_eq!(listed[0].name, "build");
        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_older_catalog_stores_a_login_command() {
        let dir = std::env::temp_dir().join(format!(
            "pixo-hosts-login-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()
        ));
        let path = dir.join("hosts.db");
        std::fs::create_dir_all(&dir).unwrap();
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE ssh_hosts (
              id INTEGER PRIMARY KEY,
              name TEXT NOT NULL,
              group_name TEXT,
              host TEXT NOT NULL,
              port INTEGER NOT NULL DEFAULT 22,
              username TEXT NOT NULL,
              auth TEXT NOT NULL,
              key_path TEXT,
              remember INTEGER NOT NULL DEFAULT 0,
              start_dir TEXT,
              term TEXT NOT NULL DEFAULT 'xterm-256color',
              sort_order INTEGER NOT NULL DEFAULT 0,
              agent_forward INTEGER NOT NULL DEFAULT 0,
              last_used_at INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );",
        )
        .unwrap();
        drop(conn);
        let catalog = Catalog::open(&path).unwrap();
        let mut draft = HostDraft {
            id: None,
            name: "build".into(),
            group_name: None,
            host: "example.com".into(),
            port: 22,
            username: "dev".into(),
            auth: AuthKind::Agent,
            key_path: None,
            remember: false,
            start_dir: None,
            term: None,
            jumps: Vec::new(),
            agent_forward: false,
            login_command: Some("  uptime\n".into()),
            x11_forward: false,
            compression: false,
            encoding: None,
            remote_command: None,
            proxy_command: None,
            note: Some("  lab  ".into()),
            icon: None,
        };
        let saved = catalog.save(&prepare(draft.clone()).unwrap(), 1).unwrap();
        assert_eq!(saved.login_command.as_deref(), Some("uptime"));
        assert!(!saved.x11_forward);
        assert_eq!(saved.encoding, "utf-8");
        assert_eq!(saved.note.as_deref(), Some("lab"));
        draft.id = Some(saved.id);
        draft.x11_forward = true;
        draft.compression = true;
        draft.encoding = Some("gbk".into());
        draft.remote_command = Some(" top ".into());
        draft.proxy_command = Some(" nc %h %p ".into());
        draft.icon = Some("cloud".into());
        let updated = catalog.save(&prepare(draft.clone()).unwrap(), 2).unwrap();
        assert!(updated.x11_forward);
        assert!(updated.compression);
        assert_eq!(updated.encoding, "gbk");
        assert_eq!(updated.remote_command.as_deref(), Some("top"));
        assert_eq!(updated.proxy_command.as_deref(), Some("nc %h %p"));
        assert_eq!(updated.icon.as_deref(), Some("cloud"));
        draft.encoding = Some("latin1".into());
        assert!(prepare(draft.clone()).is_err());
        draft.encoding = Some("utf-8".into());
        draft.icon = Some("rocket".into());
        assert!(prepare(draft.clone()).is_err());
        draft.icon = None;
        draft.login_command = Some("   ".into());
        assert_eq!(catalog.save(&prepare(draft.clone()).unwrap(), 2).unwrap().login_command, None);
        draft.login_command = Some("\0".into());
        assert!(prepare(draft).is_err());
        drop(catalog);
        let _ = std::fs::remove_dir_all(dir);
    }
}
