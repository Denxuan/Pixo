use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};

use super::error::ApiError;
use super::model::{
    Document, MAX_COLLECTIONS, MAX_ENVIRONMENTS, MAX_FOLDER_DEPTH, MAX_FOLDERS, MAX_HISTORY, MAX_PROTO_SETS, MAX_REQUESTS,
    MAX_VARIABLES, default_timeout, valid_name,
};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY,
  collection_id INTEGER NOT NULL,
  parent_id INTEGER,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  collection_id INTEGER NOT NULL,
  folder_id INTEGER,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  document TEXT NOT NULL,
  sort INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS variables (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  secret INTEGER NOT NULL,
  UNIQUE(scope, owner_id, name)
);
CREATE TABLE IF NOT EXISTS environments (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL,
  base_url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS proto_sets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  title TEXT NOT NULL,
  request_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  error_code TEXT,
  body_relpath TEXT
);
";

pub struct Store {
    conn: Connection,
    root: PathBuf,
}

#[derive(Clone, Debug)]
pub struct VariableRow {
    pub name: String,
    pub value: String,
    pub secret: bool,
}

#[derive(Clone, Debug)]
pub struct RequestRow {
    pub id: i64,
    pub collection_id: i64,
    pub folder_id: Option<i64>,
    pub name: String,
    pub document: Document,
}

impl Store {
    pub fn open(root: &Path) -> Result<Self, ApiError> {
        std::fs::create_dir_all(root).map_err(storage)?;
        let conn = Connection::open(root.join("api.db")).map_err(storage)?;
        conn.busy_timeout(std::time::Duration::from_millis(2_000)).map_err(storage)?;
        conn.execute_batch("PRAGMA journal_mode = WAL;").map_err(storage)?;
        conn.execute_batch(SCHEMA).map_err(storage)?;
        let _ = conn.execute("ALTER TABLE environments ADD COLUMN base_url TEXT NOT NULL DEFAULT ''", []);
        Ok(Self {
            conn,
            root: root.to_path_buf(),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn enabled(&self) -> Result<bool, ApiError> {
        Ok(self.setting("enabled")?.as_deref() != Some("false"))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), ApiError> {
        self.put_setting("enabled", if enabled { "true" } else { "false" })
    }

    pub fn timeout_seconds(&self) -> Result<u64, ApiError> {
        Ok(self.setting("timeout")?.and_then(|text| text.parse().ok()).unwrap_or(default_timeout()))
    }

    pub fn set_timeout(&self, seconds: u64) -> Result<(), ApiError> {
        self.put_setting("timeout", &seconds.to_string())
    }

    pub fn follow_redirects(&self) -> Result<bool, ApiError> {
        Ok(self.setting("follow")?.as_deref() != Some("false"))
    }

    pub fn set_follow(&self, follow: bool) -> Result<(), ApiError> {
        self.put_setting("follow", if follow { "true" } else { "false" })
    }

    pub fn active_environment(&self) -> Result<Option<i64>, ApiError> {
        Ok(self.setting("environment")?.and_then(|text| text.parse().ok()))
    }

    pub fn set_active_environment(&self, id: Option<i64>) -> Result<(), ApiError> {
        match id {
            Some(id) => self.put_setting("environment", &id.to_string()),
            None => self.put_setting("environment", ""),
        }
    }

    pub fn globals(&self) -> Result<super::model::Globals, ApiError> {
        let Some(text) = self.setting("globals")? else {
            return Ok(super::model::Globals::default());
        };
        if text.is_empty() {
            return Ok(super::model::Globals::default());
        }
        serde_json::from_str(&text).map_err(|_| ApiError::invalid())
    }

    pub fn save_globals(&self, globals: &super::model::Globals) -> Result<(), ApiError> {
        let text = serde_json::to_string(globals).map_err(|_| ApiError::invalid())?;
        if text.len() > 256 * 1024 {
            return Err(ApiError::invalid());
        }
        self.put_setting("globals", &text)
    }

    pub fn db_path(&self) -> PathBuf {
        self.root.join("api.db")
    }

    pub fn search_requests(&self, query: &str) -> Result<serde_json::Value, ApiError> {
        let query = query.trim();
        if query.is_empty() || query.len() > 512 {
            return Ok(serde_json::json!({ "items": [] }));
        }
        let mut stmt = self.conn.prepare(
            "SELECT id, name, protocol FROM requests WHERE instr(lower(name), lower(?1)) > 0 ORDER BY name, id LIMIT 6"
        ).map_err(storage)?;
        let rows = stmt.query_map([query], |row| {
            let id = row.get::<_, i64>(0)?.to_string();
            Ok(serde_json::json!({
                "id": id, "focus": id, "title": row.get::<_, String>(1)?,
                "subtitle": row.get::<_, String>(2)?.to_uppercase()
            }))
        }).map_err(storage)?;
        let items = rows.collect::<Result<Vec<_>, _>>().map_err(storage)?;
        Ok(serde_json::json!({ "items": items }))
    }

    fn scope_auth(&self, collection: i64) -> Result<serde_json::Value, ApiError> {
        let raw = self.setting(&format!("auth:{collection}"))?.unwrap_or_else(|| "{}".into());
        serde_json::from_str(&raw).map_err(storage)
    }

    pub fn save_scope_auth(&self, collection: i64, folder: Option<i64>, value: &serde_json::Value) -> Result<(), ApiError> {
        use super::model::{Auth, valid_var_name};
        self.must_collection(collection)?;
        if let Some(id) = folder { self.folder_in_collection(id, collection)?; }
        let auth: Auth = serde_json::from_value(value["auth"].clone()).map_err(|_| ApiError::invalid())?;
        match &auth {
            Auth::Basic { username } if username.len() > super::model::MAX_NAME => return Err(ApiError::invalid()),
            Auth::Apikey { location, name } if !matches!(location.as_str(), "header" | "query")
                || name.trim().is_empty() || name.len() > super::model::MAX_HEADER_NAME => return Err(ApiError::invalid()),
            _ => {}
        }
        let variable = value["variable"].as_str().unwrap_or("");
        if (auth.needs_secret() && !valid_var_name(variable)) || value.to_string().len() > 1024 {
            return Err(ApiError::invalid());
        }
        let mut scopes = self.scope_auth(collection)?;
        let key = folder.unwrap_or(0).to_string();
        if matches!(auth, Auth::Inherit | Auth::None) {
            scopes.as_object_mut().ok_or_else(ApiError::invalid)?.remove(&key);
        } else {
            scopes[key] = serde_json::json!({"auth":auth,"variable":variable});
        }
        self.put_setting(&format!("auth:{collection}"), &scopes.to_string())
    }

    pub fn collections(&self) -> Result<Vec<serde_json::Value>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, sort FROM collections ORDER BY sort, id")
            .map_err(storage)?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?)))
            .map_err(storage)?;
        let mut out = Vec::new();
        for row in rows {
            let (id, name, sort) = row.map_err(storage)?;
            let variables = self.variables("collection", id)?;
            let folders = self.folders(id)?;
            let requests = self.request_nodes(id)?;
            out.push(serde_json::json!({
                "id": id,
                "name": name,
                "sort": sort,
                "scopeAuth": self.scope_auth(id)?,
                "variables": variable_json(&variables, true),
                "folders": folders,
                "requests": requests,
            }));
        }
        Ok(out)
    }

    pub fn save_collection(&self, id: Option<i64>, name: &str) -> Result<i64, ApiError> {
        require_name(name)?;
        if let Some(id) = id {
            self.must_collection(id)?;
            self.conn.execute("UPDATE collections SET name = ?1 WHERE id = ?2", params![name, id]).map_err(storage)?;
            return Ok(id);
        }
        self.ensure_room("SELECT COUNT(*) FROM collections", MAX_COLLECTIONS)?;
        let sort = self.next_sort("SELECT COALESCE(MAX(sort), -1) + 1 FROM collections", [])?;
        self.conn
            .execute("INSERT INTO collections (name, sort) VALUES (?1, ?2)", params![name, sort])
            .map_err(storage)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn collection_request_ids(&self, id: i64) -> Result<Vec<i64>, ApiError> {
        self.ids("SELECT id FROM requests WHERE collection_id = ?1", [id])
    }

    pub fn secret_variables(&self, scope: &str, owner: i64) -> Result<Vec<String>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT name FROM variables WHERE scope = ?1 AND owner_id = ?2 AND secret = 1")
            .map_err(storage)?;
        let rows = stmt.query_map(params![scope, owner], |row| row.get(0)).map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn delete_collection(&self, id: i64) -> Result<(), ApiError> {
        self.must_collection(id)?;
        self.conn.execute("DELETE FROM requests WHERE collection_id = ?1", params![id]).map_err(storage)?;
        self.conn.execute("DELETE FROM folders WHERE collection_id = ?1", params![id]).map_err(storage)?;
        self.conn.execute("DELETE FROM variables WHERE scope = 'collection' AND owner_id = ?1", params![id]).map_err(storage)?;
        self.conn.execute("DELETE FROM settings WHERE key = ?1", [format!("auth:{id}")]).map_err(storage)?;
        self.conn.execute("DELETE FROM collections WHERE id = ?1", params![id]).map_err(storage)?;
        Ok(())
    }

    pub fn save_folder(&self, id: Option<i64>, collection_id: i64, parent_id: Option<i64>, name: &str) -> Result<i64, ApiError> {
        require_name(name)?;
        self.must_collection(collection_id)?;
        if let Some(parent) = parent_id {
            self.folder_in_collection(parent, collection_id)?;
        }
        self.ensure_folder_link(id, parent_id)?;
        if let Some(id) = id {
            let folder_collection = self.folder_collection(id)?;
            if folder_collection != collection_id {
                return Err(ApiError::invalid());
            }
            self.conn
                .execute(
                    "UPDATE folders SET parent_id = ?1, name = ?2 WHERE id = ?3",
                    params![parent_id, name, id],
                )
                .map_err(storage)?;
            return Ok(id);
        }
        self.ensure_room("SELECT COUNT(*) FROM folders", MAX_FOLDERS)?;
        let sort = self.next_sort(
            "SELECT COALESCE(MAX(sort), -1) + 1 FROM folders WHERE collection_id = ?1 AND parent_id IS ?2",
            rusqlite::params_from_iter(std::iter::once(rusqlite::types::Value::from(collection_id)).chain(std::iter::once(match parent_id {
                Some(parent) => rusqlite::types::Value::from(parent),
                None => rusqlite::types::Value::Null,
            }))),
        )?;
        self.conn
            .execute(
                "INSERT INTO folders (collection_id, parent_id, name, sort) VALUES (?1, ?2, ?3, ?4)",
                params![collection_id, parent_id, name, sort],
            )
            .map_err(storage)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn delete_folder(&self, id: i64) -> Result<Vec<i64>, ApiError> {
        let collection = self.folder_collection(id)?;
        let mut doomed = Vec::new();
        self.collect_folders(id, &mut doomed)?;
        let mut requests = Vec::new();
        let mut scopes = self.scope_auth(collection)?;
        for folder in &doomed {
            scopes.as_object_mut().ok_or_else(ApiError::invalid)?.remove(&folder.to_string());
        }
        self.put_setting(&format!("auth:{collection}"), &scopes.to_string())?;
        for folder in &doomed {
            let mut more = self.ids("SELECT id FROM requests WHERE folder_id = ?1", [*folder])?;
            requests.append(&mut more);
            self.conn.execute("DELETE FROM requests WHERE folder_id = ?1", params![folder]).map_err(storage)?;
            self.conn.execute("DELETE FROM folders WHERE id = ?1", params![folder]).map_err(storage)?;
        }
        Ok(requests)
    }

    pub fn import_spec(&self, value: &serde_json::Value) -> Result<serde_json::Value, ApiError> {
        use std::collections::HashMap;
        let input = super::spec::parse(value)?;
        let transaction = self.conn.unchecked_transaction().map_err(storage)?;
        let collection = match input.collection_id {
            Some(id) => { self.must_collection(id)?; id }
            None => self.save_collection(None, &input.name)?,
        };
        let mut folders = HashMap::new();
        for folder in self.folders(collection)? {
            if folder["parentId"].is_null() {
                folders.insert(folder["name"].as_str().unwrap_or_default().to_owned(), folder["id"].as_i64().ok_or_else(ApiError::invalid)?);
            }
        }
        let mut existing = HashMap::new();
        for id in self.collection_request_ids(collection)? {
            let row = self.request(id)?;
            if row.document.protocol == "http" {
                if let Some(http) = row.document.http {
                    existing.entry((http.method, http.url)).and_modify(|entry| *entry = None).or_insert(Some(id));
                }
            }
        }
        let mut added = 0;
        let mut updated = 0;
        for item in input.items {
            let http = item.document.http.as_ref().ok_or_else(ApiError::invalid)?;
            let key = (http.method.clone(), http.url.clone());
            if let Some(id) = existing.get(&key) {
                let id = id.ok_or_else(|| ApiError::new("spec_ambiguous"))?;
                let mut old = self.request(id)?;
                super::spec::merge(old.document.http.as_mut().ok_or_else(ApiError::invalid)?, item.document.http.ok_or_else(ApiError::invalid)?);
                self.save_request(Some(id), collection, old.folder_id, &old.name, &old.document)?;
                updated += 1;
            } else {
                let folder = if item.folder.is_empty() { None }
                    else if let Some(id) = folders.get(&item.folder) { Some(*id) }
                    else {
                        let id = self.save_folder(None, collection, None, &item.folder)?;
                        folders.insert(item.folder, id);
                        Some(id)
                    };
                self.save_request(None, collection, folder, &item.name, &item.document)?;
                added += 1;
            }
            existing.insert(key, None);
        }
        transaction.commit().map_err(storage)?;
        Ok(serde_json::json!({"id": collection, "added": added, "updated": updated}))
    }

    pub fn save_request(
        &self,
        id: Option<i64>,
        collection_id: i64,
        folder_id: Option<i64>,
        name: &str,
        document: &Document,
    ) -> Result<i64, ApiError> {
        require_name(name)?;
        self.must_collection(collection_id)?;
        if let Some(folder) = folder_id {
            self.folder_in_collection(folder, collection_id)?;
        }
        let protocol = document.protocol.clone();
        if !matches!(protocol.as_str(), "http" | "grpc" | "sse" | "websocket" | "socketio") {
            return Err(ApiError::invalid());
        }
        let body = serde_json::to_string(document).map_err(|_| ApiError::invalid())?;
        let now = now_ms();
        if let Some(id) = id {
            self.must_request(id)?;
            self.conn
                .execute(
                    "UPDATE requests SET collection_id = ?1, folder_id = ?2, name = ?3, protocol = ?4, document = ?5, updated = ?6 WHERE id = ?7",
                    params![collection_id, folder_id, name, protocol, body, now, id],
                )
                .map_err(storage)?;
            return Ok(id);
        }
        self.ensure_room("SELECT COUNT(*) FROM requests", MAX_REQUESTS)?;
        let sort = self.next_sort(
            "SELECT COALESCE(MAX(sort), -1) + 1 FROM requests WHERE collection_id = ?1 AND folder_id IS ?2",
            rusqlite::params_from_iter([
                rusqlite::types::Value::from(collection_id),
                match folder_id {
                    Some(folder) => rusqlite::types::Value::from(folder),
                    None => rusqlite::types::Value::Null,
                },
            ]),
        )?;
        self.conn
            .execute(
                "INSERT INTO requests (collection_id, folder_id, name, protocol, document, sort, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![collection_id, folder_id, name, protocol, body, sort, now],
            )
            .map_err(storage)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn request(&self, id: i64) -> Result<RequestRow, ApiError> {
        self.conn
            .query_row(
                "SELECT id, collection_id, folder_id, name, document FROM requests WHERE id = ?1",
                params![id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(storage)?
            .map(|(id, collection_id, folder_id, name, document)| {
                let document = serde_json::from_str(&document).map_err(|_| ApiError::new("storage"))?;
                Ok(RequestRow {
                    id,
                    collection_id,
                    folder_id,
                    name,
                    document,
                })
            })
            .transpose()?
            .ok_or_else(|| ApiError::new("not_found"))
    }

    pub fn delete_request(&self, id: i64) -> Result<(), ApiError> {
        self.must_request(id)?;
        self.conn.execute("DELETE FROM requests WHERE id = ?1", params![id]).map_err(storage)?;
        Ok(())
    }

    pub fn reorder(&self, kind: &str, collection_id: Option<i64>, parent_id: Option<i64>, ids: &[i64]) -> Result<(), ApiError> {
        let existing = match kind {
            "collection" => self.ids("SELECT id FROM collections ORDER BY sort, id", [])?,
            "folder" => {
                let collection_id = collection_id.ok_or_else(ApiError::invalid)?;
                self.folder_children(collection_id, parent_id)?
            }
            "request" => {
                let collection_id = collection_id.ok_or_else(ApiError::invalid)?;
                self.request_children(collection_id, parent_id)?
            }
            _ => return Err(ApiError::invalid()),
        };
        if existing.len() != ids.len() || !existing.iter().all(|id| ids.contains(id)) {
            return Err(ApiError::invalid());
        }
        let sql = match kind {
            "collection" => "UPDATE collections SET sort = ?1 WHERE id = ?2",
            "folder" => "UPDATE folders SET sort = ?1 WHERE id = ?2",
            "request" => "UPDATE requests SET sort = ?1 WHERE id = ?2",
            _ => return Err(ApiError::invalid()),
        };
        for (index, id) in ids.iter().enumerate() {
            self.conn.execute(sql, params![index as i64, id]).map_err(storage)?;
        }
        Ok(())
    }

    pub fn environments(&self) -> Result<serde_json::Value, ApiError> {
        let active = self.active_environment()?;
        let mut stmt = self.conn.prepare("SELECT id, name, sort, base_url FROM environments ORDER BY sort, id").map_err(storage)?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?, row.get::<_, String>(3)?)))
            .map_err(storage)?;
        let mut environments = Vec::new();
        for row in rows {
            let (id, name, sort, base_url) = row.map_err(storage)?;
            environments.push(serde_json::json!({
                "id": id,
                "name": name,
                "sort": sort,
                "baseUrl": base_url,
                "variables": variable_json(&self.variables("environment", id)?, true),
            }));
        }
        Ok(serde_json::json!({ "activeId": active, "environments": environments }))
    }

    pub fn save_environment(&self, id: Option<i64>, name: &str, base_url: &str) -> Result<i64, ApiError> {
        require_name(name)?;
        valid_base_url(base_url)?;
        if let Some(id) = id {
            self.must_environment(id)?;
            self.conn.execute("UPDATE environments SET name = ?1, base_url = ?2 WHERE id = ?3", params![name, base_url, id]).map_err(storage)?;
            return Ok(id);
        }
        self.ensure_room("SELECT COUNT(*) FROM environments", MAX_ENVIRONMENTS)?;
        let sort = self.next_sort("SELECT COALESCE(MAX(sort), -1) + 1 FROM environments", [])?;
        self.conn
            .execute("INSERT INTO environments (name, sort, base_url) VALUES (?1, ?2, ?3)", params![name, sort, base_url])
            .map_err(storage)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn active_base_url(&self) -> Result<String, ApiError> {
        let Some(id) = self.active_environment()? else {
            return Ok(String::new());
        };
        self.conn
            .query_row("SELECT base_url FROM environments WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(ApiError::invalid)
    }

    pub fn delete_environment(&self, id: i64) -> Result<(), ApiError> {
        self.must_environment(id)?;
        self.conn.execute("DELETE FROM variables WHERE scope = 'environment' AND owner_id = ?1", params![id]).map_err(storage)?;
        self.conn.execute("DELETE FROM environments WHERE id = ?1", params![id]).map_err(storage)?;
        if self.active_environment()? == Some(id) {
            self.set_active_environment(None)?;
        }
        Ok(())
    }

    pub fn activate_environment(&self, id: Option<i64>) -> Result<(), ApiError> {
        if let Some(id) = id {
            self.must_environment(id)?;
        }
        self.set_active_environment(id)
    }

    pub fn save_variable(&self, scope: &str, owner: i64, name: &str, value: &str, secret: bool) -> Result<(), ApiError> {
        if scope != "collection" && scope != "environment" && scope != "global" {
            return Err(ApiError::invalid());
        }
        if !super::model::valid_var_name(name) {
            return Err(ApiError::invalid());
        }
        if scope == "collection" {
            self.must_collection(owner)?;
        } else if scope == "environment" {
            self.must_environment(owner)?;
        } else if owner != 0 {
            return Err(ApiError::invalid());
        }
        let exists = self
            .conn
            .query_row(
                "SELECT 1 FROM variables WHERE scope = ?1 AND owner_id = ?2 AND name = ?3",
                params![scope, owner, name],
                |_| Ok(()),
            )
            .optional()
            .map_err(storage)?
            .is_some();
        if !exists {
            let count: i64 = self
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM variables WHERE scope = ?1 AND owner_id = ?2",
                    params![scope, owner],
                    |row| row.get(0),
                )
                .map_err(storage)?;
            if count >= MAX_VARIABLES {
                return Err(ApiError::new("too_many"));
            }
        }
        let stored = if secret { "" } else { value };
        self.conn
            .execute(
                "INSERT INTO variables (scope, owner_id, name, value, secret) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(scope, owner_id, name) DO UPDATE SET value = excluded.value, secret = excluded.secret",
                params![scope, owner, name, stored, secret as i64],
            )
            .map_err(storage)?;
        Ok(())
    }

    pub fn delete_variable(&self, scope: &str, owner: i64, name: &str) -> Result<bool, ApiError> {
        let secret = self
            .conn
            .query_row(
                "SELECT secret FROM variables WHERE scope = ?1 AND owner_id = ?2 AND name = ?3",
                params![scope, owner, name],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(storage)?;
        let Some(secret) = secret else { return Err(ApiError::new("not_found")) };
        self.conn
            .execute("DELETE FROM variables WHERE scope = ?1 AND owner_id = ?2 AND name = ?3", params![scope, owner, name])
            .map_err(storage)?;
        Ok(secret == 1)
    }

    pub fn variables(&self, scope: &str, owner: i64) -> Result<Vec<VariableRow>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT name, value, secret FROM variables WHERE scope = ?1 AND owner_id = ?2 ORDER BY name")
            .map_err(storage)?;
        let rows = stmt
            .query_map(params![scope, owner], |row| {
                Ok(VariableRow {
                    name: row.get(0)?,
                    value: row.get(1)?,
                    secret: row.get::<_, i64>(2)? == 1,
                })
            })
            .map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn save_proto_set(&self, name: &str) -> Result<i64, ApiError> {
        require_name(name)?;
        self.ensure_room("SELECT COUNT(*) FROM proto_sets", MAX_PROTO_SETS)?;
        self.conn.execute("INSERT INTO proto_sets (name) VALUES (?1)", params![name]).map_err(storage)?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn proto_sets(&self) -> Result<Vec<serde_json::Value>, ApiError> {
        let mut stmt = self.conn.prepare("SELECT id, name FROM proto_sets ORDER BY id").map_err(storage)?;
        let rows = stmt.query_map([], |row| Ok(serde_json::json!({ "id": row.get::<_, i64>(0)?, "name": row.get::<_, String>(1)? }))).map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn proto_name(&self, id: i64) -> Result<String, ApiError> {
        self.conn
            .query_row("SELECT name FROM proto_sets WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ApiError::new("proto_missing"))
    }

    pub fn delete_proto_set(&self, id: i64) -> Result<(), ApiError> {
        let changed = self.conn.execute("DELETE FROM proto_sets WHERE id = ?1", params![id]).map_err(storage)?;
        if changed == 0 {
            return Err(ApiError::new("not_found"));
        }
        Ok(())
    }

    pub fn insert_history(
        &self,
        protocol: &str,
        title: &str,
        request_json: &str,
        summary_json: &str,
        error_code: Option<&str>,
        body: Option<&[u8]>,
    ) -> Result<i64, ApiError> {
        let at = now_ms();
        self.conn
            .execute(
                "INSERT INTO history (at, protocol, title, request_json, summary_json, error_code, body_relpath) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
                params![at, protocol, title, request_json, summary_json, error_code],
            )
            .map_err(storage)?;
        let id = self.conn.last_insert_rowid();
        let rel = if body.is_some() {
            let rel = format!("bodies/{id}");
            let path = self.root.join(&rel);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(storage)?;
            }
            std::fs::write(&path, body.unwrap_or_default()).map_err(storage)?;
            self.conn.execute("UPDATE history SET body_relpath = ?1 WHERE id = ?2", params![rel, id]).map_err(storage)?;
            Some(rel)
        } else {
            None
        };
        let _ = rel;
        self.trim_history()?;
        Ok(id)
    }

    pub fn history(&self) -> Result<Vec<serde_json::Value>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, at, protocol, title, request_json, summary_json, error_code FROM history ORDER BY id DESC")
            .map_err(storage)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, Option<String>>(6)?,
                ))
            })
            .map_err(storage)?;
        let mut out = Vec::new();
        for row in rows {
            let (id, at, protocol, title, request_json, summary_json, error_code) = row.map_err(storage)?;
            let request = serde_json::from_str::<serde_json::Value>(&request_json).unwrap_or(serde_json::Value::Null);
            let summary = serde_json::from_str::<serde_json::Value>(&summary_json).unwrap_or(serde_json::Value::Null);
            out.push(serde_json::json!({
                "id": id,
                "at": at,
                "protocol": protocol,
                "title": title,
                "request": request,
                "summary": summary,
                "error": error_code,
            }));
        }
        Ok(out)
    }

    pub fn delete_history(&self, id: i64) -> Result<(), ApiError> {
        let rel: Option<String> = self
            .conn
            .query_row("SELECT body_relpath FROM history WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ApiError::new("not_found"))?;
        self.conn.execute("DELETE FROM history WHERE id = ?1", params![id]).map_err(storage)?;
        if let Some(rel) = rel {
            let _ = std::fs::remove_file(self.root.join(rel));
        }
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), ApiError> {
        let ids = self.ids("SELECT id FROM history", [])?;
        for id in ids {
            self.delete_history(id)?;
        }
        Ok(())
    }

    pub fn body_file(&self, id: i64) -> Result<PathBuf, ApiError> {
        let rel: Option<String> = self
            .conn
            .query_row("SELECT body_relpath FROM history WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ApiError::new("not_found"))?;
        let Some(rel) = rel else { return Err(ApiError::new("not_found")) };
        let path = self.root.join(rel);
        if !path.is_file() {
            return Err(ApiError::new("not_found"));
        }
        Ok(path)
    }

    fn trim_history(&self) -> Result<(), ApiError> {
        let ids = self.ids("SELECT id FROM history ORDER BY id DESC", [])?;
        for id in ids.into_iter().skip(MAX_HISTORY as usize) {
            self.delete_history(id)?;
        }
        Ok(())
    }

    fn ensure_folder_link(&self, folder_id: Option<i64>, parent_id: Option<i64>) -> Result<(), ApiError> {
        let mut depth = 1;
        let mut current = parent_id;
        let mut seen = Vec::new();
        while let Some(id) = current {
            if Some(id) == folder_id || seen.contains(&id) {
                return Err(ApiError::invalid());
            }
            seen.push(id);
            depth += 1;
            if depth > MAX_FOLDER_DEPTH {
                return Err(ApiError::invalid());
            }
            current = self.folder_parent(id)?;
        }
        Ok(())
    }

    fn collect_folders(&self, id: i64, into: &mut Vec<i64>) -> Result<(), ApiError> {
        into.push(id);
        for child in self.ids("SELECT id FROM folders WHERE parent_id = ?1", [id])? {
            self.collect_folders(child, into)?;
        }
        Ok(())
    }

    fn folders(&self, collection_id: i64) -> Result<Vec<serde_json::Value>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, parent_id, name, sort FROM folders WHERE collection_id = ?1 ORDER BY sort, id")
            .map_err(storage)?;
        let rows = stmt
            .query_map(params![collection_id], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, i64>(0)?,
                    "parentId": row.get::<_, Option<i64>>(1)?,
                    "name": row.get::<_, String>(2)?,
                    "sort": row.get::<_, i64>(3)?,
                }))
            })
            .map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    fn request_nodes(&self, collection_id: i64) -> Result<Vec<serde_json::Value>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, folder_id, name, protocol, sort, document FROM requests WHERE collection_id = ?1 ORDER BY sort, id")
            .map_err(storage)?;
        let rows = stmt
            .query_map(params![collection_id], |row| {
                let id = row.get::<_, i64>(0)?;
                let folder_id = row.get::<_, Option<i64>>(1)?;
                let name = row.get::<_, String>(2)?;
                let protocol = row.get::<_, String>(3)?;
                let sort = row.get::<_, i64>(4)?;
                let document = row.get::<_, String>(5)?;
                let method = crate::model::listed_method(&protocol, &document);
                Ok(serde_json::json!({
                    "id": id,
                    "folderId": folder_id,
                    "name": name,
                    "protocol": protocol,
                    "method": method,
                    "sort": sort,
                }))
            })
            .map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    fn folder_children(&self, collection_id: i64, parent_id: Option<i64>) -> Result<Vec<i64>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM folders WHERE collection_id = ?1 AND parent_id IS ?2 ORDER BY sort, id")
            .map_err(storage)?;
        let parent = match parent_id {
            Some(id) => rusqlite::types::Value::from(id),
            None => rusqlite::types::Value::Null,
        };
        let rows = stmt.query_map(params![collection_id, parent], |row| row.get(0)).map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    fn request_children(&self, collection_id: i64, parent_id: Option<i64>) -> Result<Vec<i64>, ApiError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM requests WHERE collection_id = ?1 AND folder_id IS ?2 ORDER BY sort, id")
            .map_err(storage)?;
        let parent = match parent_id {
            Some(id) => rusqlite::types::Value::from(id),
            None => rusqlite::types::Value::Null,
        };
        let rows = stmt.query_map(params![collection_id, parent], |row| row.get(0)).map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    fn folder_parent(&self, id: i64) -> Result<Option<i64>, ApiError> {
        self.conn
            .query_row("SELECT parent_id FROM folders WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ApiError::new("not_found"))
    }

    fn folder_collection(&self, id: i64) -> Result<i64, ApiError> {
        self.conn
            .query_row("SELECT collection_id FROM folders WHERE id = ?1", params![id], |row| row.get(0))
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ApiError::new("not_found"))
    }

    fn folder_in_collection(&self, id: i64, collection_id: i64) -> Result<(), ApiError> {
        if self.folder_collection(id)? != collection_id {
            return Err(ApiError::invalid());
        }
        Ok(())
    }

    fn must_collection(&self, id: i64) -> Result<(), ApiError> {
        self.must("SELECT 1 FROM collections WHERE id = ?1", id)
    }

    fn must_request(&self, id: i64) -> Result<(), ApiError> {
        self.must("SELECT 1 FROM requests WHERE id = ?1", id)
    }

    fn must_environment(&self, id: i64) -> Result<(), ApiError> {
        self.must("SELECT 1 FROM environments WHERE id = ?1", id)
    }

    fn must(&self, sql: &str, id: i64) -> Result<(), ApiError> {
        let found = self.conn.query_row(sql, params![id], |_| Ok(())).optional().map_err(storage)?;
        if found.is_some() { Ok(()) } else { Err(ApiError::new("not_found")) }
    }

    fn ensure_room(&self, sql: &str, limit: i64) -> Result<(), ApiError> {
        let count: i64 = self.conn.query_row(sql, [], |row| row.get(0)).map_err(storage)?;
        if count >= limit { Err(ApiError::new("too_many")) } else { Ok(()) }
    }

    fn next_sort(&self, sql: &str, params: impl rusqlite::Params) -> Result<i64, ApiError> {
        self.conn.query_row(sql, params, |row| row.get(0)).map_err(storage)
    }

    fn ids(&self, sql: &str, ids: impl rusqlite::Params) -> Result<Vec<i64>, ApiError> {
        let mut stmt = self.conn.prepare(sql).map_err(storage)?;
        let rows = stmt.query_map(ids, |row| row.get(0)).map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    fn setting(&self, key: &str) -> Result<Option<String>, ApiError> {
        self.conn
            .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |row| row.get(0))
            .optional()
            .map_err(storage)
    }

    fn put_setting(&self, key: &str, value: &str) -> Result<(), ApiError> {
        self.conn
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map(|_| ())
            .map_err(storage)
    }
}

fn variable_json(rows: &[VariableRow], include_secret_values: bool) -> Vec<serde_json::Value> {
    rows.iter()
        .map(|row| {
            serde_json::json!({
                "name": row.name,
                "secret": row.secret,
                "value": if row.secret && !include_secret_values { serde_json::Value::String(String::new()) } else { serde_json::Value::String(row.value.clone()) },
            })
        })
        .collect()
}

fn valid_base_url(text: &str) -> Result<(), ApiError> {
    if text.is_empty() {
        return Ok(());
    }
    if text.chars().count() > super::model::MAX_URL {
        return Err(ApiError::invalid());
    }
    let url = super::check::parse_http_url(text)?;
    if url.query().is_some() || url.fragment().is_some() {
        return Err(ApiError::invalid());
    }
    Ok(())
}

fn require_name(name: &str) -> Result<(), ApiError> {
    if valid_name(name.trim()) && name == name.trim() { Ok(()) } else { Err(ApiError::invalid()) }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn storage(error: impl std::fmt::Display) -> ApiError {
    eprintln!("api storage: {error}");
    ApiError::new("storage")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Auth, Body, Document, HttpRequest};

    fn scratch() -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "pixo-api-store-{}-{}-{}",
            std::process::id(),
            now_ms(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&path);
        path
    }

    fn http_doc() -> Document {
        Document {
            protocol: "http".to_string(),
            http: Some(HttpRequest {
                extractions: Vec::new(),
                method: "GET".to_string(),
                url: "https://example.com".to_string(),
                query: Vec::new(),
                headers: Vec::new(),
                path: Vec::new(),
                cookies: Vec::new(),
                body: Body::None,
                auth: Auth::None,
                timeout_seconds: 30,
                follow_redirects: true,
                insecure_tls: false,
                description: String::new(),
                status: "developing".to_string(),
                example: None,
                pre_script: String::new(),
                post_script: String::new(),
            }),
            grpc: None,
        }
    }

    #[test]
    fn spec_sync_preserves_local_inputs_and_rolls_back_conflicts() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        let mut doc = http_doc();
        doc.http.as_mut().unwrap().auth = Auth::Disabled;
        doc.http.as_mut().unwrap().query.push(super::super::model::Field {
            name: "q".into(), value: "mine".into(), ..Default::default()
        });
        let item = |doc: &Document| serde_json::json!({"name":"Users","folder":"Admin","document":doc});
        let created = store.import_spec(&serde_json::json!({"name":"Local","items":[item(&doc)]})).unwrap();
        let id = created["id"].as_i64().unwrap();
        let request = store.collection_request_ids(id).unwrap()[0];
        let field = &mut doc.http.as_mut().unwrap().query[0];
        field.value = "remote".into();
        field.required = true;
        let updated = store.import_spec(&serde_json::json!({"name":"Local","collectionId":id,"items":[item(&doc)]})).unwrap();
        assert_eq!(updated["updated"], 1);
        let saved = store.request(request).unwrap().document.http.unwrap();
        assert_eq!(saved.query[0].value, "mine");
        assert!(saved.query[0].required);
        assert!(store.import_spec(&serde_json::json!({"name":"Rollback","items":[item(&doc),item(&doc)]})).is_err());
        assert_eq!(store.collections().unwrap().len(), 1);
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn shared_auth_is_scoped_and_deleted_with_the_folder() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        let c = store.save_collection(None,"Local").unwrap();
        let other = store.save_collection(None,"Other").unwrap();
        let folder = store.save_folder(None,c,None,"Private").unwrap();
        let auth = serde_json::json!({"auth":{"kind":"bearer"},"variable":"token","secret":"ignored"});
        assert!(store.save_scope_auth(other,Some(folder),&auth).is_err());
        store.save_scope_auth(c,Some(folder),&auth).unwrap();
        assert!(!store.scope_auth(c).unwrap().to_string().contains("ignored"));
        assert_eq!(store.scope_auth(c).unwrap()[folder.to_string()]["variable"], "token");
        store.delete_folder(folder).unwrap();
        assert_eq!(store.scope_auth(c).unwrap(), serde_json::json!({}));
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn folder_depth_and_cycles_are_rejected() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        let collection = store.save_collection(None, "main").unwrap();
        let mut parent = None;
        let mut last = 0;
        for index in 0..8 {
            last = store.save_folder(None, collection, parent, &format!("f{index}")).unwrap();
            parent = Some(last);
        }
        assert_eq!(store.save_folder(None, collection, parent, "too deep").unwrap_err().code, "invalid_input");
        let child = store.save_folder(None, collection, Some(last), "nope");
        assert!(child.is_err());
        let root = store.folder_children(collection, None).unwrap()[0];
        assert_eq!(store.save_folder(Some(root), collection, Some(last), "cycle").unwrap_err().code, "invalid_input");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn history_keeps_the_newest_two_hundred_and_deletes_body_files() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        let mut first = 0;
        for index in 0..201 {
            let id = store
                .insert_history("http", &format!("item {index}"), "{}", "{}", None, Some(b"body"))
                .unwrap();
            if index == 0 {
                first = id;
            }
        }
        let rows = store.history().unwrap();
        assert_eq!(rows.len(), 200);
        assert!(store.body_file(first).is_err());
        assert!(!dir.join(format!("bodies/{first}")).exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn global_variables_and_parameters_round_trip() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        store.save_variable("global", 0, "token", "abc", false).unwrap();
        assert_eq!(store.save_variable("global", 1, "token", "no", false).unwrap_err().code, "invalid_input");
        assert_eq!(store.save_variable("other", 0, "token", "no", false).unwrap_err().code, "invalid_input");
        assert_eq!(store.variables("global", 0).unwrap()[0].value, "abc");
        let mut globals = crate::model::Globals::default();
        globals.headers.push(crate::model::Field { name: "X-Trace".to_string(), value: "1".to_string(), ..crate::model::Field::default() });
        store.save_globals(&globals).unwrap();
        assert_eq!(store.globals().unwrap().headers[0].name, "X-Trace");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn search_only_returns_request_metadata() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        let collection = store.save_collection(None, "demo").unwrap();
        let id = store.save_request(None, collection, None, "Lookup", &http_doc()).unwrap();
        let result = store.search_requests("look").unwrap();
        assert_eq!(result["items"][0]["focus"], id.to_string());
        assert_eq!(result["items"][0].as_object().unwrap().len(), 4);
        assert_eq!(store.search_requests("%").unwrap()["items"], serde_json::json!([]));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn enabled_defaults_to_true() {
        let dir = scratch();
        let store = Store::open(&dir).unwrap();
        assert!(store.enabled().unwrap());
        store.set_enabled(false).unwrap();
        assert!(!store.enabled().unwrap());
        let _ = store.save_request(None, 1, None, "missing", &http_doc());
        let _ = std::fs::remove_dir_all(dir);
    }
}
