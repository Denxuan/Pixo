use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};

use super::error::{ClipboardError, log_clipboard};
use super::model::{ClipKind, Detail, ListPage, Settings, Summary};
use super::util::{hash_text, kind_preview, next_pin_key};

const SAVED_TEXT_LIMIT: i64 = 100;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS clip_items (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image', 'files')),
  content_hash TEXT NOT NULL UNIQUE,
  text TEXT,
  files_json TEXT,
  image_width INTEGER,
  image_height INTEGER,
  size_bytes INTEGER NOT NULL,
  source_app TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  pin_key TEXT,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_copied_at INTEGER NOT NULL,
  copy_count INTEGER NOT NULL DEFAULT 1,
  html TEXT,
  rtf BLOB
);
CREATE INDEX IF NOT EXISTS idx_clip_items_order ON clip_items (pinned DESC, last_copied_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clip_items_pin_key ON clip_items (pin_key) WHERE pin_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS clip_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
";

const SELECT_COLUMNS: &str = "id, kind, content_hash, text, files_json, image_width, image_height, size_bytes, source_app, pinned, created_at, last_copied_at, copy_count, CASE WHEN (html IS NOT NULL AND length(html) > 0) OR (rtf IS NOT NULL AND length(rtf) > 0) THEN 1 ELSE 0 END, pin_key, label";

#[derive(Debug, Clone)]
struct ItemRow {
    id: i64,
    kind: String,
    text: Option<String>,
    files_json: Option<String>,
    image_width: Option<i64>,
    image_height: Option<i64>,
    size_bytes: i64,
    source_app: Option<String>,
    pinned: i64,
    created_at: i64,
    last_copied_at: i64,
    copy_count: i64,
    formatted: i64,
    pin_key: Option<String>,
    label: Option<String>,
}

#[derive(Debug)]
pub struct UpsertRequest<'a> {
    pub kind: ClipKind,
    pub hash: &'a str,
    pub text: Option<String>,
    pub files_json: Option<String>,
    pub image_width: Option<u32>,
    pub image_height: Option<u32>,
    pub size_bytes: i64,
    pub source_app: Option<String>,
    pub html: Option<String>,
    pub rtf: Option<Vec<u8>>,
    pub now: i64,
    pub self_write: bool,
}

#[derive(Debug)]
pub enum UpsertResult {
    Added(Summary),
    Updated { summary: Summary },
    Ignored,
}

#[derive(Debug, Default)]
pub struct Removal {
    pub count: u64,
    pub image_hashes: Vec<String>,
}

#[path = "groups.rs"]
pub(crate) mod groups;

pub struct Store {
    conn: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, ClipboardError> {
        let mut conn = Connection::open(path).map_err(storage)?;
        conn.busy_timeout(std::time::Duration::from_millis(2_000))
            .map_err(storage)?;
        conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))
            .map_err(storage)?;
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(storage)?;
        if version < 1 {
            conn.execute_batch(SCHEMA).map_err(storage)?;
        } else {
            if version < 2 {
                conn.execute_batch(
                    "ALTER TABLE clip_items ADD COLUMN html TEXT;
                     ALTER TABLE clip_items ADD COLUMN rtf BLOB;",
                )
                .map_err(storage)?;
            }
            if version < 3 {
                conn.execute_batch("ALTER TABLE clip_items ADD COLUMN pin_key TEXT;")
                    .map_err(storage)?;
            }
            if version < 4 {
                conn.execute_batch("ALTER TABLE clip_items ADD COLUMN label TEXT;")
                    .map_err(storage)?;
            }
        }
        if version < 3 {
            backfill_pin_keys(&conn).map_err(storage)?;
            conn.execute_batch(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_clip_items_pin_key ON clip_items (pin_key) WHERE pin_key IS NOT NULL;",
            )
            .map_err(storage)?;
        }
        if version < 4 {
            conn.pragma_update(None, "user_version", 4)
                .map_err(storage)?;
        }
        if version < 5 {
            // Older keys used trimmed text and shared a namespace with file paths.
            let tx = conn.transaction().map_err(storage)?;
            let keys = tx
                .prepare(
                    "SELECT id, text FROM clip_items WHERE kind = 'text' AND text IS NOT NULL
                     ORDER BY pinned DESC, last_copied_at DESC, id DESC",
                )
                .map_err(storage)?
                .query_map([], |row| {
                    let text: String = row.get(1)?;
                    Ok((row.get::<_, i64>(0)?, hash_text(&text)))
                })
                .map_err(storage)?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(storage)?;
            for (id, hash) in keys {
                // Keep duplicate legacy rows intact, including their labels and shortcuts.
                tx.execute(
                    "UPDATE OR IGNORE clip_items SET content_hash = ?1 WHERE id = ?2",
                    params![hash, id],
                )
                .map_err(storage)?;
            }
            tx.pragma_update(None, "user_version", 5).map_err(storage)?;
            tx.commit().map_err(storage)?;
        }
        groups::initialize(&conn)?;
        Ok(Self { conn })
    }

    pub fn load_settings(&self) -> Result<Settings, ClipboardError> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM clip_settings WHERE key = 'settings'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage)?;
        match raw {
            Some(raw) => match serde_json::from_str::<Settings>(&raw) {
                Ok(settings) => Ok(settings.normalized()),
                Err(error) => {
                    log_clipboard("storage", "settings", 0);
                    eprintln!("clipboard settings reset: {error}");
                    Ok(Settings::default())
                }
            },
            None => Ok(Settings::default()),
        }
    }

    pub fn save_settings(&mut self, settings: &Settings) -> Result<(), ClipboardError> {
        let value = serde_json::to_string(settings).map_err(|error| {
            log_clipboard("storage", "settings", 0);
            eprintln!("clipboard settings encode: {error}");
            ClipboardError::new("storage")
        })?;
        self.conn
            .execute(
                "INSERT INTO clip_settings (key, value) VALUES ('settings', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![value],
            )
            .map_err(storage)?;
        Ok(())
    }

    pub fn upsert(&mut self, request: UpsertRequest<'_>) -> Result<UpsertResult, ClipboardError> {
        let transaction = self.conn.transaction().map_err(storage)?;
        let existing = existing_item(&transaction, request.hash, request.kind)?;
        if let Some(id) = existing {
            let self_write = i64::from(request.self_write);
            transaction
                .execute(
                    "UPDATE clip_items SET
                        last_copied_at = ?1,
                        copy_count = copy_count + CASE WHEN ?2 = 1 THEN 0 ELSE 1 END,
                        source_app = CASE WHEN ?2 = 1 OR source_app = 'saved' THEN source_app ELSE ?3 END,
                        html = CASE WHEN ?4 AND pinned = 0 AND source_app IS NOT 'saved' THEN ?5 ELSE html END,
                        rtf = CASE WHEN ?4 AND pinned = 0 AND source_app IS NOT 'saved' THEN ?6 ELSE rtf END,
                        size_bytes = CASE WHEN (?4 AND pinned = 0 AND source_app IS NOT 'saved') OR kind != 'text' THEN ?7 ELSE size_bytes END
                     WHERE id = ?8",
                    params![
                        request.now,
                        self_write,
                        request.source_app,
                        !request.self_write && (request.html.is_some() || request.rtf.is_some()),
                        request.html,
                        request.rtf,
                        request.size_bytes,
                        id,
                    ],
                )
                .map_err(storage)?;
            let summary = load_summary(&transaction, id)?;
            transaction.commit().map_err(storage)?;
            return Ok(UpsertResult::Updated { summary });
        }
        if request.self_write {
            transaction.commit().map_err(storage)?;
            return Ok(UpsertResult::Ignored);
        }
        transaction
            .execute(
                "INSERT INTO clip_items (
                    kind, content_hash, text, files_json, image_width, image_height,
                    size_bytes, source_app, pinned, created_at, last_copied_at, copy_count,
                    html, rtf
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?9, 1, ?10, ?11)",
                params![
                    request.kind.as_str(),
                    request.hash,
                    request.text,
                    request.files_json,
                    request.image_width,
                    request.image_height,
                    request.size_bytes,
                    request.source_app,
                    request.now,
                    request.html,
                    request.rtf,
                ],
            )
            .map_err(storage)?;
        let id = transaction.last_insert_rowid();
        let summary = load_summary(&transaction, id)?;
        transaction.commit().map_err(storage)?;
        Ok(UpsertResult::Added(summary))
    }

    pub fn touch_copied(&mut self, id: i64, now: i64) -> Result<(), ClipboardError> {
        let changed = self
            .conn
            .execute(
                "UPDATE clip_items SET last_copied_at = ?1 WHERE id = ?2",
                params![now, id],
            )
            .map_err(storage)?;
        if changed == 0 {
            return Err(ClipboardError::new("not_found"));
        }
        Ok(())
    }

    pub fn file_paths(&self) -> Result<Vec<String>, ClipboardError> {
        let mut statement = self
            .conn
            .prepare("SELECT files_json FROM clip_items WHERE kind = 'files'")
            .map_err(storage)?;
        let rows = statement
            .query_map([], |row| row.get::<_, Option<String>>(0))
            .map_err(storage)?;
        let mut paths = Vec::new();
        for row in rows {
            let Some(json) = row.map_err(storage)? else {
                continue;
            };
            if let Ok(files) = serde_json::from_str::<Vec<String>>(&json) {
                paths.extend(files);
            }
        }
        Ok(paths)
    }

    pub fn list(
        &self,
        query: Option<&str>,
        kind: Option<ClipKind>,
        pinned_only: bool,
        cursor: Option<&str>,
        limit: u32,
    ) -> Result<ListPage, ClipboardError> {
        let (cursor_pinned, cursor_time, cursor_id) = match cursor {
            Some(cursor) => {
                let parsed =
                    parse_cursor(cursor).ok_or_else(|| ClipboardError::new("invalid_input"))?;
                (Some(parsed.0), Some(parsed.1), Some(parsed.2))
            }
            None => (None, None, None),
        };
        let search = Search::parse(query.unwrap_or_default());
        let pattern = (!search.words.is_empty()).then(|| like_owned(&search.words));
        let mut statement = self
            .conn
            .prepare(&format!(
                "SELECT {SELECT_COLUMNS} FROM clip_items
                 WHERE (?1 IS NULL OR kind = ?1)
                   AND (?2 = 0 OR pinned = 1)
                   AND (?3 IS NULL OR IFNULL(text, '') LIKE ?3 ESCAPE '\\' OR IFNULL(files_json, '') LIKE ?3 ESCAPE '\\' OR IFNULL(label, '') LIKE ?3 ESCAPE '\\')
                   AND (?13 IS NULL OR EXISTS (SELECT 1 FROM clip_members WHERE group_id=?13 AND clip_id=clip_items.id))
                   AND (?8 IS NULL OR source_app LIKE ?8 ESCAPE '\\')
                   AND (?9 IS NULL OR kind = ?9)
                   AND (?10 = 0 OR date(last_copied_at / 1000, 'unixepoch', 'localtime') = date('now','localtime'))
                   AND (?11 = 0 OR (kind='text' AND (trim(text) LIKE 'https://%' OR trim(text) LIKE 'http://%')))
                   AND (?12 IS NULL OR (kind='files' AND EXISTS (SELECT 1 FROM json_each(files_json) WHERE value LIKE ?12 ESCAPE '\\')))
                   AND (
                     ?4 IS NULL
                     OR pinned < ?4
                     OR (pinned = ?4 AND last_copied_at < ?5)
                     OR (pinned = ?4 AND last_copied_at = ?5 AND id < ?6)
                   )
                 ORDER BY pinned DESC, last_copied_at DESC, id DESC
                 LIMIT ?7"
            ))
            .map_err(storage)?;
        let rows = statement
            .query_map(
                params![
                    kind.map(|kind| kind.as_str().to_string()),
                    i64::from(pinned_only || search.pinned),
                    pattern,
                    cursor_pinned,
                    cursor_time,
                    cursor_id,
                    i64::from(limit) + 1,
                    search.app,
                    search.kind,
                    search.today,
                    search.url,
                    search.extension,
                    search.group,
                ],
                map_row,
            )
            .map_err(storage)?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(storage)?.summary());
        }
        let next_cursor = if items.len() > limit as usize {
            items.pop();
            items.last().map(cursor_of)
        } else {
            None
        };
        Ok(ListPage { items, next_cursor })
    }

    pub fn get(&self, id: i64) -> Result<Detail, ClipboardError> {
        load_detail(&self.conn, id)
    }

    pub fn image_hash(&self, id: i64) -> Result<String, ClipboardError> {
        let (kind, hash): (String, String) = self
            .conn
            .query_row(
                "SELECT kind, content_hash FROM clip_items WHERE id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ClipboardError::new("not_found"))?;
        if kind != ClipKind::Image.as_str() {
            return Err(ClipboardError::new("not_found"));
        }
        Ok(hash)
    }

    pub fn rich_text(&self, id: i64) -> Result<super::model::RichText, ClipboardError> {
        let row = self
            .conn
            .query_row(
                "SELECT IFNULL(text, ''), html, rtf FROM clip_items WHERE id = ?1 AND kind = 'text'",
                params![id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<Vec<u8>>>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ClipboardError::new("not_found"))?;
        Ok(super::model::RichText {
            plain: row.0,
            html: row.1.filter(|html| !html.is_empty()),
            rtf: row.2.filter(|rtf| !rtf.is_empty()),
        })
    }

    pub fn set_pinned(&mut self, id: i64, pinned: bool) -> Result<(), ClipboardError> {
        let exists: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM clip_items WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage)?;
        if exists.is_none() {
            return Err(ClipboardError::new("not_found"));
        }
        if !pinned {
            self.conn
                .execute(
                    "UPDATE clip_items SET pinned = 0, pin_key = NULL WHERE id = ?1",
                    params![id],
                )
                .map_err(storage)?;
            return Ok(());
        }
        pin_existing(&self.conn, id)
    }

    pub fn save_text(
        &mut self,
        title: &str,
        body: &str,
        now: i64,
        max_bytes: u64,
    ) -> Result<Summary, ClipboardError> {
        let title = title.trim();
        if title.is_empty() || title.chars().count() > 80 || body.trim().is_empty() {
            return Err(ClipboardError::new("invalid_input"));
        }
        if body.len() as u64 > max_bytes {
            return Err(ClipboardError::new("too_large"));
        }
        let hash = hash_text(body);
        let transaction = self.conn.transaction().map_err(storage)?;
        if let Some(id) = existing_item(&transaction, &hash, ClipKind::Text)? {
            transaction
                .execute(
                    "UPDATE clip_items
                     SET label = ?1, last_copied_at = ?2
                     WHERE id = ?3",
                    params![title, now, id],
                )
                .map_err(storage)?;
            pin_existing(&transaction, id)?;
            let summary = load_summary(&transaction, id)?;
            transaction.commit().map_err(storage)?;
            return Ok(summary);
        }
        let saved: i64 = transaction
            .query_row(
                "SELECT COUNT(*) FROM clip_items WHERE source_app = 'saved'",
                [],
                |row| row.get(0),
            )
            .map_err(storage)?;
        if saved >= SAVED_TEXT_LIMIT {
            return Err(ClipboardError::new("saved_limit"));
        }
        transaction
            .execute(
                "INSERT INTO clip_items (
                    kind, content_hash, text, size_bytes, source_app, pinned,
                    created_at, last_copied_at, copy_count, label
                 ) VALUES ('text', ?1, ?2, ?3, 'saved', 0, ?4, ?4, 1, ?5)",
                params![hash, body, body.len() as i64, now, title],
            )
            .map_err(storage)?;
        let id = transaction.last_insert_rowid();
        pin_existing(&transaction, id)?;
        let summary = load_summary(&transaction, id)?;
        transaction.commit().map_err(storage)?;
        Ok(summary)
    }

    pub fn set_label(&mut self, id: i64, label: Option<&str>) -> Result<(), ClipboardError> {
        let cleaned = match label.map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) if value.chars().count() > 80 => {
                return Err(ClipboardError::new("invalid_input"));
            }
            Some(value) => Some(value.to_string()),
            None => None,
        };
        let changed = self
            .conn
            .execute(
                "UPDATE clip_items SET label = ?1 WHERE id = ?2",
                params![cleaned, id],
            )
            .map_err(storage)?;
        if changed == 0 {
            return Err(ClipboardError::new("not_found"));
        }
        Ok(())
    }

    pub fn delete_ids(&mut self, ids: &[i64]) -> Result<Removal, ClipboardError> {
        if ids.is_empty() || ids.len() > 500 {
            return Err(ClipboardError::new("invalid_input"));
        }
        let mut removal = Removal::default();
        let transaction = self.conn.transaction().map_err(storage)?;
        for id in ids {
            if let Some(hash) = image_hash_of(&transaction, *id)? {
                removal.image_hashes.push(hash);
            }
            removal.count += transaction
                .execute("DELETE FROM clip_items WHERE id = ?1", params![id])
                .map_err(storage)? as u64;
        }
        transaction.commit().map_err(storage)?;
        Ok(removal)
    }

    pub fn clear(&mut self, keep_pinned: bool) -> Result<Removal, ClipboardError> {
        let mut removal = Removal::default();
        let transaction = self.conn.transaction().map_err(storage)?;
        let mut statement = transaction
            .prepare("SELECT content_hash FROM clip_items WHERE kind = 'image' AND (?1 = 0 OR pinned = 0)")
            .map_err(storage)?;
        let hashes = statement
            .query_map(params![i64::from(keep_pinned)], |row| row.get(0))
            .map_err(storage)?;
        for hash in hashes {
            removal.image_hashes.push(hash.map_err(storage)?);
        }
        drop(statement);
        removal.count = transaction
            .execute(
                "DELETE FROM clip_items WHERE (?1 = 0 OR pinned = 0)",
                params![i64::from(keep_pinned)],
            )
            .map_err(storage)? as u64;
        transaction.commit().map_err(storage)?;
        Ok(removal)
    }

    pub fn prune_plan(&self, settings: &Settings, now: i64) -> Result<Removal, ClipboardError> {
        let mut removal = Removal::default();
        let mut seen = HashSet::new();
        if settings.retention_days > 0 {
            let cutoff = now - i64::from(settings.retention_days) * 24 * 60 * 60 * 1000;
            collect_matches(
                &self.conn,
                "SELECT id, kind, content_hash FROM clip_items WHERE pinned = 0 AND NOT EXISTS(SELECT 1 FROM clip_members m JOIN clip_groups g ON g.id=m.group_id WHERE m.clip_id=clip_items.id AND g.protected=1) AND last_copied_at < ?1",
                params![cutoff],
                &mut seen,
                &mut removal,
            )?;
        }
        collect_matches(
            &self.conn,
            "SELECT id, kind, content_hash FROM clip_items
             WHERE pinned = 0 AND NOT EXISTS(SELECT 1 FROM clip_members m JOIN clip_groups g ON g.id=m.group_id WHERE m.clip_id=clip_items.id AND g.protected=1)
             ORDER BY last_copied_at DESC, id DESC
             LIMIT -1 OFFSET ?1",
            params![i64::from(settings.max_items)],
            &mut seen,
            &mut removal,
        )?;
        Ok(removal)
    }

    pub fn apply_prune(
        &mut self,
        settings: &Settings,
        now: i64,
    ) -> Result<Removal, ClipboardError> {
        let removal = self.prune_plan(settings, now)?;
        if removal.count == 0 {
            return Ok(removal);
        }
        let transaction = self.conn.transaction().map_err(storage)?;
        if settings.retention_days > 0 {
            let cutoff = now - i64::from(settings.retention_days) * 24 * 60 * 60 * 1000;
            transaction
                .execute(
                    "DELETE FROM clip_items WHERE pinned = 0 AND NOT EXISTS(SELECT 1 FROM clip_members m JOIN clip_groups g ON g.id=m.group_id WHERE m.clip_id=clip_items.id AND g.protected=1) AND last_copied_at < ?1",
                    params![cutoff],
                )
                .map_err(storage)?;
        }
        transaction
            .execute(
                "DELETE FROM clip_items WHERE id IN (
                    SELECT id FROM clip_items
                    WHERE pinned = 0
                    ORDER BY last_copied_at DESC, id DESC
                    LIMIT -1 OFFSET ?1
                 )",
                params![i64::from(settings.max_items)],
            )
            .map_err(storage)?;
        transaction.commit().map_err(storage)?;
        Ok(removal)
    }

    pub fn has_image(&self, hash: &str) -> Result<bool, ClipboardError> {
        Ok(existing_item(&self.conn, hash, ClipKind::Image)?.is_some())
    }

    pub fn image_hashes(&self) -> Result<HashSet<String>, ClipboardError> {
        let mut statement = self
            .conn
            .prepare("SELECT content_hash FROM clip_items WHERE kind = 'image'")
            .map_err(storage)?;
        let rows = statement.query_map([], |row| row.get(0)).map_err(storage)?;
        let mut hashes = HashSet::new();
        for row in rows {
            hashes.insert(row.map_err(storage)?);
        }
        Ok(hashes)
    }
}

fn collect_matches(
    conn: &Connection,
    sql: &str,
    parameters: impl rusqlite::Params,
    seen: &mut HashSet<i64>,
    removal: &mut Removal,
) -> Result<(), ClipboardError> {
    let mut statement = conn.prepare(sql).map_err(storage)?;
    let rows = statement
        .query_map(parameters, |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(storage)?;
    for row in rows {
        let (id, kind, hash) = row.map_err(storage)?;
        if seen.insert(id) {
            removal.count += 1;
            if kind == "image" {
                removal.image_hashes.push(hash);
            }
        }
    }
    Ok(())
}

fn pin_existing(conn: &Connection, id: i64) -> Result<(), ClipboardError> {
    let current: Option<String> = conn
        .query_row(
            "SELECT pin_key FROM clip_items WHERE id = ?1 AND pinned = 1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage)?
        .flatten();
    if current.as_ref().is_some_and(|key| !key.is_empty()) {
        return Ok(());
    }
    let mut statement = conn
        .prepare("SELECT pin_key FROM clip_items WHERE pin_key IS NOT NULL AND pin_key != ''")
        .map_err(storage)?;
    let keys = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(storage)?;
    let mut used = HashSet::new();
    for key in keys {
        used.insert(key.map_err(storage)?);
    }
    let key = next_pin_key(&used);
    conn.execute(
        "UPDATE clip_items SET pinned = 1, pin_key = ?1 WHERE id = ?2",
        params![key, id],
    )
    .map_err(storage)?;
    Ok(())
}

fn existing_item(
    conn: &Connection,
    hash: &str,
    kind: ClipKind,
) -> Result<Option<i64>, ClipboardError> {
    conn.query_row(
        "SELECT id FROM clip_items WHERE content_hash = ?1 AND kind = ?2",
        params![hash, kind.as_str()],
        |row| row.get(0),
    )
    .optional()
    .map_err(storage)
}

fn image_hash_of(conn: &Connection, id: i64) -> Result<Option<String>, ClipboardError> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT kind, content_hash FROM clip_items WHERE id = ?1",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(storage)?;
    Ok(row.and_then(|(kind, hash)| (kind == "image").then_some(hash)))
}

fn load_summary(conn: &Connection, id: i64) -> Result<Summary, ClipboardError> {
    let row = conn
        .query_row(
            &format!("SELECT {SELECT_COLUMNS} FROM clip_items WHERE id = ?1"),
            params![id],
            map_row,
        )
        .optional()
        .map_err(storage)?
        .ok_or_else(|| ClipboardError::new("not_found"))?;
    Ok(row.summary())
}

fn load_detail(conn: &Connection, id: i64) -> Result<Detail, ClipboardError> {
    let row = conn
        .query_row(
            &format!("SELECT {SELECT_COLUMNS} FROM clip_items WHERE id = ?1"),
            params![id],
            map_row,
        )
        .optional()
        .map_err(storage)?
        .ok_or_else(|| ClipboardError::new("not_found"))?;
    Ok(row.detail())
}

fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ItemRow> {
    Ok(ItemRow {
        id: row.get(0)?,
        kind: row.get(1)?,
        text: row.get(3)?,
        files_json: row.get(4)?,
        image_width: row.get(5)?,
        image_height: row.get(6)?,
        size_bytes: row.get(7)?,
        source_app: row.get(8)?,
        pinned: row.get(9)?,
        created_at: row.get(10)?,
        last_copied_at: row.get(11)?,
        copy_count: row.get(12)?,
        formatted: row.get(13)?,
        pin_key: row.get(14)?,
        label: row.get(15)?,
    })
}

impl ItemRow {
    fn files(&self) -> Vec<String> {
        self.files_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
            .unwrap_or_default()
    }

    fn summary(&self) -> Summary {
        let kind = ClipKind::parse(&self.kind).unwrap_or(ClipKind::Text);
        let files = self.files();
        let (preview, file_names) = kind_preview(kind, self.text.as_deref(), &files);
        Summary {
            id: self.id,
            kind: self.kind.clone(),
            preview,
            file_names,
            image_width: self.image_width.map(|value| value as u32),
            image_height: self.image_height.map(|value| value as u32),
            size_bytes: self.size_bytes,
            source_app: self.source_app.clone(),
            pinned: self.pinned != 0,
            created_at: self.created_at,
            last_copied_at: self.last_copied_at,
            copy_count: self.copy_count,
            formatted: self.formatted != 0,
            pin_key: self.pin_key.as_ref().filter(|key| !key.is_empty()).cloned(),
            label: cleaned_label(self.label.as_deref()),
        }
    }

    fn detail(&self) -> Detail {
        Detail {
            id: self.id,
            kind: self.kind.clone(),
            text: self.text.clone(),
            files: self.files(),
            image_width: self.image_width.map(|value| value as u32),
            image_height: self.image_height.map(|value| value as u32),
            size_bytes: self.size_bytes,
            source_app: self.source_app.clone(),
            pinned: self.pinned != 0,
            created_at: self.created_at,
            last_copied_at: self.last_copied_at,
            copy_count: self.copy_count,
            label: cleaned_label(self.label.as_deref()),
        }
    }
}

fn cleaned_label(label: Option<&str>) -> Option<String> {
    label
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn cursor_of(summary: &Summary) -> String {
    format!(
        "{}:{}:{}",
        i32::from(summary.pinned),
        summary.last_copied_at,
        summary.id
    )
}

fn parse_cursor(cursor: &str) -> Option<(i64, i64, i64)> {
    let mut parts = cursor.split(':');
    let pinned = parts.next()?.parse::<i64>().ok()?;
    let time = parts.next()?.parse::<i64>().ok()?;
    let id = parts.next()?.parse::<i64>().ok()?;
    if parts.next().is_some() || (pinned != 0 && pinned != 1) {
        return None;
    }
    Some((pinned, time, id))
}

#[derive(Default)]
struct Search {
    words: String,
    app: Option<String>,
    kind: Option<String>,
    today: bool,
    pinned: bool,
    url: bool,
    extension: Option<String>,
    group: Option<i64>,
}

impl Search {
    fn parse(query: &str) -> Self {
        let mut search = Self::default();
        let mut words = Vec::new();
        for word in query.split_whitespace() {
            let lower = word.to_ascii_lowercase();
            match lower.as_str() {
                _ if lower.starts_with("group:") && lower[6..].parse::<i64>().is_ok() => {
                    search.group = lower[6..].parse().ok()
                }
                "date:today" => search.today = true,
                "is:pinned" => search.pinned = true,
                "type:url" => search.url = true,
                "type:text" | "type:files" | "type:image" => search.kind = Some(lower[5..].into()),
                _ if lower.starts_with("app:") && word.len() > 4 => {
                    search.app = Some(like_owned(&word[4..]))
                }
                _ if lower.starts_with("ext:") && word.len() > 4 => {
                    let mut suffix = like_owned(&format!(".{}", word[4..].trim_start_matches('.')));
                    suffix.pop();
                    search.extension = Some(suffix);
                }
                _ => words.push(word),
            }
        }
        search.words = if words.len() == query.split_whitespace().count() {
            query.trim().into()
        } else {
            words.join(" ")
        };
        search
    }
}

fn like_owned(query: &str) -> String {
    super::util::like_pattern(query)
}

fn backfill_pin_keys(conn: &Connection) -> rusqlite::Result<()> {
    let mut existing =
        conn.prepare("SELECT pin_key FROM clip_items WHERE pin_key IS NOT NULL AND pin_key != ''")?;
    let mut used = HashSet::new();
    for key in existing.query_map([], |row| row.get::<_, String>(0))? {
        used.insert(key?);
    }
    drop(existing);
    let mut pending = conn.prepare(
        "SELECT id FROM clip_items WHERE pinned = 1 AND IFNULL(pin_key, '') = '' ORDER BY id",
    )?;
    let ids = pending
        .query_map([], |row| row.get::<_, i64>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(pending);
    for id in ids {
        let Some(key) = next_pin_key(&used) else {
            break;
        };
        conn.execute(
            "UPDATE clip_items SET pin_key = ?1 WHERE id = ?2",
            params![key, id],
        )?;
        used.insert(key);
    }
    Ok(())
}

fn storage(error: impl std::fmt::Display) -> ClipboardError {
    log_clipboard("storage", "sqlite", 0);
    eprintln!("clipboard storage: {error}");
    ClipboardError::new("storage")
}

pub fn prepare_layout(root: &Path) -> Result<(PathBuf, PathBuf), ClipboardError> {
    let directory = root.join("clipboard");
    fs::create_dir_all(&directory).map_err(storage)?;
    let database = directory.join("history.db");
    if !database.exists() && root.join("history.db").exists() {
        move_legacy(&root.join("history.db"), &database)?;
        move_legacy(
            &root.join("history.db-wal"),
            &directory.join("history.db-wal"),
        )?;
        move_legacy(
            &root.join("history.db-shm"),
            &directory.join("history.db-shm"),
        )?;
    }
    let images = directory.join("images");
    move_legacy_dir(&root.join("images"), &images)?;
    fs::create_dir_all(&images).map_err(storage)?;
    Ok((database, images))
}

fn move_legacy(from: &Path, to: &Path) -> Result<(), ClipboardError> {
    if to.exists() || !from.exists() {
        return Ok(());
    }
    fs::rename(from, to).map_err(storage)
}

fn move_legacy_dir(from: &Path, to: &Path) -> Result<(), ClipboardError> {
    if !from.is_dir() {
        return Ok(());
    }
    if !to.exists() {
        return fs::rename(from, to).map_err(storage);
    }
    for entry in fs::read_dir(from).map_err(storage)? {
        let entry = entry.map_err(storage)?;
        let destination = to.join(entry.file_name());
        if destination.exists() {
            continue;
        }
        fs::rename(entry.path(), destination).map_err(storage)?;
    }
    Ok(())
}

pub fn image_paths(directory: &Path, hash: &str) -> (PathBuf, PathBuf) {
    (
        directory.join(format!("{hash}.png")),
        directory.join(format!("{hash}.thumb.png")),
    )
}

pub fn write_image_files(
    directory: &Path,
    hash: &str,
    png: &[u8],
    thumb: &[u8],
) -> Result<(), ClipboardError> {
    std::fs::create_dir_all(directory).map_err(storage)?;
    write_atomic(
        &directory.join(format!("{hash}.png.tmp")),
        &directory.join(format!("{hash}.png")),
        png,
    )?;
    write_atomic(
        &directory.join(format!("{hash}.thumb.png.tmp")),
        &directory.join(format!("{hash}.thumb.png")),
        thumb,
    )?;
    Ok(())
}

fn write_atomic(temporary: &Path, target: &Path, bytes: &[u8]) -> Result<(), ClipboardError> {
    fs::write(temporary, bytes)
        .and_then(|()| fs::rename(temporary, target))
        .map_err(|error| {
            if let Err(cleanup) = fs::remove_file(temporary) {
                if cleanup.kind() != std::io::ErrorKind::NotFound {
                    log_clipboard("storage", "image", 0);
                }
            }
            storage(error)
        })
}

pub fn files_json(files: &[String]) -> Result<String, ClipboardError> {
    serde_json::to_string(files).map_err(|error| {
        eprintln!("clipboard files encode: {error}");
        ClipboardError::new("storage")
    })
}

#[cfg(test)]
mod tests {
    use super::super::model::ClipKind;
    use super::*;

    fn test_store() -> (Store, PathBuf) {
        let directory = std::env::temp_dir().join(format!(
            "pixo-clipboard-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let store = Store::open(&directory.join("history.db")).unwrap();
        (store, directory)
    }

    fn text_request<'a>(hash: &'a str, text: &str, now: i64) -> UpsertRequest<'a> {
        UpsertRequest {
            kind: ClipKind::Text,
            hash,
            text: Some(text.to_string()),
            files_json: None,
            image_width: None,
            image_height: None,
            size_bytes: text.len() as i64,
            source_app: Some("com.example.editor".into()),
            html: None,
            rtf: None,
            now,
            self_write: false,
        }
    }

    #[test]
    fn v4_migration_preserves_pins_whitespace_and_distinct_file_keys() {
        use super::super::util::{hash_files, hash_rich};
        let (mut store, dir) = test_store();
        let original = "  hello\n";
        let legacy = hash_files(&["hello".into()]);
        store.upsert(text_request(&legacy, original, 1)).unwrap();
        let id = store.list(None, None, false, None, 10).unwrap().items[0].id;
        store.set_pinned(id, true).unwrap();
        store.set_label(id, Some("snippet")).unwrap();
        store.conn.pragma_update(None, "user_version", 4).unwrap();
        drop(store);
        let mut store = Store::open(&dir.join("history.db")).unwrap();
        for body in [original, "hello", "hello\n", "  hello"] {
            let hash = hash_rich(&super::super::model::RichText::plain(body));
            assert_ne!(hash, legacy);
            store.upsert(text_request(&hash, body, 2)).unwrap();
        }
        let page = store.list(None, None, false, None, 10).unwrap();
        assert_eq!(page.items.len(), 4);
        assert_eq!(page.items[0].id, id);
        assert_eq!(page.items[0].label.as_deref(), Some("snippet"));
        assert!(page.items[0].pinned);
        assert_eq!(store.rich_text(id).unwrap().plain, original);
        assert_eq!(page.items[0].copy_count, 2);
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn plain_copy_preserves_format_and_saved_text_is_not_reformatted() {
        let (mut store, dir) = test_store();
        let hash = hash_text("code");
        let mut rich = text_request(&hash, "code", 1);
        rich.html = Some("<b>code</b>".into());
        rich.size_bytes = 15;
        store.upsert(rich).unwrap();
        store.upsert(text_request(&hash, "code", 2)).unwrap();
        let item = store
            .list(None, None, false, None, 10)
            .unwrap()
            .items
            .remove(0);
        assert_eq!(
            store.rich_text(item.id).unwrap().html.as_deref(),
            Some("<b>code</b>")
        );
        assert_eq!(item.size_bytes, 15);
        let saved = store.save_text("snippet", "  code\n", 3, 1024).unwrap();
        assert_ne!(saved.id, item.id);
        let key = hash_text("  code\n");
        let mut changed = text_request(&key, "  code\n", 4);
        changed.html = Some("<i>code</i>".into());
        store.upsert(changed).unwrap();
        let text = store.rich_text(saved.id).unwrap();
        assert_eq!(text.plain, "  code\n");
        assert!(text.html.is_none());
        assert_eq!(
            store.get(saved.id).unwrap().source_app.as_deref(),
            Some("saved")
        );
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn dedup_updates_count_and_self_write_does_not() {
        let (mut store, directory) = test_store();
        let hash = "hash-a";
        let added = store.upsert(text_request(hash, "alpha", 1_000)).unwrap();
        let UpsertResult::Added(summary) = added else {
            panic!("expected insert");
        };
        let updated = store.upsert(text_request(hash, "alpha", 2_000)).unwrap();
        let UpsertResult::Updated { summary: updated } = updated else {
            panic!("expected update");
        };
        assert_eq!(updated.id, summary.id);
        assert_eq!(updated.copy_count, 2);
        let mut request = text_request(hash, "alpha", 3_000);
        request.self_write = true;
        let touched = store.upsert(request).unwrap();
        let UpsertResult::Updated { summary: touched } = touched else {
            panic!("expected touch");
        };
        assert_eq!(touched.copy_count, 2);
        assert_eq!(touched.last_copied_at, 3_000);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn copying_the_same_text_again_moves_that_entry_first() {
        let (mut store, directory) = test_store();
        store
            .upsert(text_request(&hash_text("alpha"), "alpha", 1_000))
            .unwrap();
        store.upsert(text_request("other", "beta", 2_000)).unwrap();
        let updated = store
            .upsert(text_request(&hash_text("alpha"), "alpha", 3_000))
            .unwrap();
        let UpsertResult::Updated { summary } = updated else {
            panic!("expected the existing text to be reused");
        };
        assert_eq!(summary.preview, "alpha");
        assert_eq!(summary.copy_count, 2);
        let page = store.list(None, None, false, None, 10).unwrap();
        assert_eq!(page.items[0].id, summary.id);
        assert_eq!(page.items[0].preview, "alpha");
        store.touch_copied(page.items[1].id, 4_000).unwrap();
        let page = store.list(None, None, false, None, 10).unwrap();
        assert_eq!(page.items[0].preview, "beta");
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn prune_keeps_pinned_items() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("old", "old", 1)).unwrap();
        store.upsert(text_request("mid", "mid", 2)).unwrap();
        store.upsert(text_request("new", "new", 3)).unwrap();
        let page = store.list(None, None, false, None, 10).unwrap();
        let oldest = page
            .items
            .iter()
            .find(|item| item.preview == "old")
            .unwrap();
        store.set_pinned(oldest.id, true).unwrap();
        let mut settings = Settings::default();
        settings.max_items = 1;
        settings.retention_days = 0;
        let removal = store.apply_prune(&settings, 10).unwrap();
        assert_eq!(removal.count, 1);
        let page = store.list(None, None, false, None, 10).unwrap();
        let previews: Vec<_> = page
            .items
            .iter()
            .map(|item| item.preview.as_str())
            .collect();
        assert!(previews.contains(&"old"));
        assert!(previews.contains(&"new"));
        assert!(!previews.contains(&"mid"));
        let pinned = page
            .items
            .iter()
            .find(|item| item.preview == "old")
            .unwrap();
        assert_eq!(pinned.pin_key.as_deref(), Some("a"));
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn pinned_items_keep_distinct_shortcuts() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("one", "one", 1)).unwrap();
        store.upsert(text_request("two", "two", 2)).unwrap();
        let page = store.list(None, None, false, None, 10).unwrap();
        let first = page
            .items
            .iter()
            .find(|item| item.preview == "one")
            .unwrap()
            .id;
        let second = page
            .items
            .iter()
            .find(|item| item.preview == "two")
            .unwrap()
            .id;
        store.set_pinned(first, true).unwrap();
        store.set_pinned(second, true).unwrap();
        store.set_pinned(first, true).unwrap();
        let page = store.list(None, None, false, None, 10).unwrap();
        let keys: Vec<_> = page
            .items
            .iter()
            .filter_map(|item| item.pin_key.clone())
            .collect();
        assert_eq!(keys.len(), 2);
        assert_ne!(keys[0], keys[1]);
        store.set_pinned(first, false).unwrap();
        let page = store.list(None, None, false, None, 10).unwrap();
        let released = page.items.iter().find(|item| item.id == first).unwrap();
        assert!(released.pin_key.is_none());
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn pinned_items_stay_ahead_of_a_newer_copy() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("old", "old", 1)).unwrap();
        let old = store.list(None, None, false, None, 10).unwrap().items[0].id;
        store.set_pinned(old, true).unwrap();
        store.upsert(text_request("new", "new", 2)).unwrap();
        let pinned_first = store.list(None, None, false, None, 1).unwrap();
        assert_eq!(pinned_first.items[0].preview, "old");
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn saved_text_is_pinned_and_reuses_the_same_words() {
        let (mut store, directory) = test_store();
        let hash = hash_text("hello");
        store.upsert(text_request(&hash, "hello", 1)).unwrap();
        let saved = store.save_text("greet", "hello", 5, 1024).unwrap();
        assert!(saved.pinned);
        assert_eq!(saved.label.as_deref(), Some("greet"));
        assert_eq!(saved.last_copied_at, 5);
        assert_eq!(saved.preview, "hello");
        let page = store.list(None, None, false, None, 10).unwrap();
        assert_eq!(page.items.len(), 1);
        let fresh = store.save_text("note", "keep this", 9, 1024).unwrap();
        assert_eq!(fresh.source_app.as_deref(), Some("saved"));
        assert!(fresh.pinned);
        assert_eq!(fresh.label.as_deref(), Some("note"));
        assert_eq!(fresh.copy_count, 1);
        let found = store.list(Some("note"), None, false, None, 10).unwrap();
        assert_eq!(found.items.len(), 1);
        assert!(store.save_text("", "keep", 10, 1024).is_err());
        assert_eq!(
            store.save_text("big", "abcd", 10, 3).unwrap_err().code,
            "too_large"
        );
        for index in 0..99 {
            store
                .save_text(
                    &format!("n{index}"),
                    &format!("body {index}"),
                    20 + index,
                    1024,
                )
                .unwrap();
        }
        assert_eq!(
            store
                .save_text("overflow", "one more body", 200, 1024)
                .unwrap_err()
                .code,
            "saved_limit"
        );
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn combined_search_filters_before_pagination() {
        let (mut store, directory) = test_store();
        store
            .upsert(text_request(
                "one",
                "https://test.example",
                super::super::util::now_millis(),
            ))
            .unwrap();
        store.upsert(text_request("two", "plain", 1)).unwrap();
        store
            .conn
            .execute(
                "UPDATE clip_items SET source_app='Chrome', pinned=1 WHERE text LIKE 'https%'",
                [],
            )
            .unwrap();
        let mut file = text_request("report", "", 2);
        file.kind = ClipKind::Files;
        file.text = None;
        file.files_json = Some(r#"["/tmp/report.PDF","/tmp/second.txt"]"#.into());
        store.upsert(file).unwrap();
        assert_eq!(
            store
                .list(Some("ext:pdf type:files"), None, false, None, 10)
                .unwrap()
                .items
                .len(),
            1
        );
        assert!(
            store
                .list(Some("ext:pd"), None, false, None, 10)
                .unwrap()
                .items
                .is_empty()
        );
        let page = store
            .list(
                Some("app:chrome type:url date:today is:pinned example"),
                None,
                false,
                None,
                1,
            )
            .unwrap();
        assert_eq!(page.items.len(), 1);
        assert!(
            store
                .list(Some("type:image"), None, false, None, 10)
                .unwrap()
                .items
                .is_empty()
        );
        assert!(
            store
                .list(Some("app:%"), None, false, None, 10)
                .unwrap()
                .items
                .is_empty()
        );
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn search_escapes_percent_and_pages_in_order() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("one", "100%", 1)).unwrap();
        store.upsert(text_request("two", "plain", 2)).unwrap();
        store
            .upsert(text_request("three", "percent % value", 3))
            .unwrap();
        let matches = store.list(Some("%"), None, false, None, 10).unwrap();
        assert_eq!(matches.items.len(), 2);
        let page = store.list(None, None, false, None, 1).unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].preview, "percent % value");
        let next = store
            .list(None, None, false, page.next_cursor.as_deref(), 1)
            .unwrap();
        assert_eq!(next.items[0].preview, "plain");
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn adds_rich_columns_to_an_existing_database() {
        let directory = std::env::temp_dir().join(format!(
            "pixo-clipboard-v1-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let database = directory.join("history.db");
        {
            let conn = Connection::open(&database).unwrap();
            conn.execute_batch(
                "CREATE TABLE clip_items (
                   id INTEGER PRIMARY KEY,
                   kind TEXT NOT NULL,
                   content_hash TEXT NOT NULL UNIQUE,
                   text TEXT,
                   files_json TEXT,
                   image_width INTEGER,
                   image_height INTEGER,
                   size_bytes INTEGER NOT NULL,
                   source_app TEXT,
                   pinned INTEGER NOT NULL DEFAULT 0,
                   created_at INTEGER NOT NULL,
                   last_copied_at INTEGER NOT NULL,
                   copy_count INTEGER NOT NULL DEFAULT 1
                 );",
            )
            .unwrap();
            conn.execute(
                "INSERT INTO clip_items (
                    kind, content_hash, text, size_bytes, pinned, created_at, last_copied_at, copy_count
                 ) VALUES ('text', 'old-hash', 'old text', 8, 0, 1, 1, 1)",
                [],
            )
            .unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        let store = Store::open(&database).unwrap();
        let item = store
            .list(None, None, false, None, 10)
            .unwrap()
            .items
            .remove(0);
        assert_eq!(item.preview, "old text");
        assert!(!item.formatted);
        let rich = store.rich_text(item.id).unwrap();
        assert!(rich.html.is_none());
        assert!(rich.rtf.is_none());
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn keeps_html_and_rtf_for_copy() {
        let (mut store, directory) = test_store();
        let mut request = text_request("rich", "Hello", 1);
        request.html = Some("<b>Hello</b>".into());
        request.rtf = Some(b"{\\rtf1 Hello}".to_vec());
        store.upsert(request).unwrap();
        let item = store
            .list(None, None, false, None, 10)
            .unwrap()
            .items
            .remove(0);
        assert!(item.formatted);
        let rich = store.rich_text(item.id).unwrap();
        assert_eq!(rich.plain, "Hello");
        assert_eq!(rich.html.as_deref(), Some("<b>Hello</b>"));
        assert_eq!(rich.rtf.as_deref(), Some(b"{\\rtf1 Hello}".as_slice()));
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn retention_does_not_delete_pinned_rows() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("old", "old", 1)).unwrap();
        let id = store.list(None, None, false, None, 1).unwrap().items[0].id;
        store.set_pinned(id, true).unwrap();
        let mut settings = Settings::default();
        settings.retention_days = 1;
        let removal = store
            .prune_plan(&settings, 1 + 3 * 24 * 60 * 60 * 1000)
            .unwrap();
        assert_eq!(removal.count, 0);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn migrates_unversioned_database_without_dropping_rows() {
        let (mut store, directory) = test_store();
        store.upsert(text_request("kept", "kept", 1)).unwrap();
        drop(store);
        let database = directory.join("history.db");
        let version: i64 = Connection::open(&database)
            .unwrap()
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 5);
        let store = Store::open(&database).unwrap();
        assert_eq!(
            store.list(None, None, false, None, 10).unwrap().items[0].preview,
            "kept"
        );
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn prepare_layout_moves_legacy_files_and_keeps_an_existing_database() {
        let root = std::env::temp_dir().join(format!(
            "pixo-layout-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(root.join("images")).unwrap();
        std::fs::write(root.join("history.db"), b"legacy-db").unwrap();
        std::fs::write(root.join("history.db-wal"), b"legacy-wal").unwrap();
        std::fs::write(root.join("images").join("abc.png"), b"png").unwrap();
        let (database, images) = prepare_layout(&root).unwrap();
        assert_eq!(database, root.join("clipboard").join("history.db"));
        assert_eq!(std::fs::read(&database).unwrap(), b"legacy-db");
        assert_eq!(
            std::fs::read(root.join("clipboard").join("history.db-wal")).unwrap(),
            b"legacy-wal"
        );
        assert_eq!(std::fs::read(images.join("abc.png")).unwrap(), b"png");
        assert!(!root.join("history.db").exists());
        assert!(!root.join("images").exists());
        std::fs::write(root.join("history.db"), b"newer-legacy").unwrap();
        std::fs::write(root.join("history.db-wal"), b"stray-wal").unwrap();
        let (again, _) = prepare_layout(&root).unwrap();
        assert_eq!(std::fs::read(again).unwrap(), b"legacy-db");
        assert_eq!(
            std::fs::read(root.join("history.db")).unwrap(),
            b"newer-legacy"
        );
        assert_eq!(
            std::fs::read(root.join("history.db-wal")).unwrap(),
            b"stray-wal"
        );
        assert_eq!(
            std::fs::read(root.join("clipboard").join("history.db-wal")).unwrap(),
            b"legacy-wal"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_label_is_searchable_and_can_be_cleared() {
        let (mut store, directory) = test_store();
        let added = store
            .upsert(text_request("named", "build command", 1))
            .unwrap();
        let id = match added {
            UpsertResult::Added(item) => item.id,
            UpsertResult::Updated { summary } => summary.id,
            UpsertResult::Ignored => panic!("item was ignored"),
        };
        store.set_label(id, Some("  release  ")).unwrap();
        let found = store.list(Some("release"), None, false, None, 10).unwrap();
        assert_eq!(found.items.len(), 1);
        assert_eq!(found.items[0].label.as_deref(), Some("release"));
        store.set_label(id, Some("   ")).unwrap();
        assert!(store.get(id).unwrap().label.is_none());
        assert!(store.set_label(id, Some(&"x".repeat(81))).is_err());
        let _ = std::fs::remove_dir_all(directory);
    }
}
