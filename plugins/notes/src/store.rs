use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::error::NotesError;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS notes_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
";

const MAX_BODY: usize = 200_000;
const MAX_TITLE: usize = 80;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub id: i64,
    pub title: String,
    pub preview: String,
    pub updated_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub updated_at: i64,
}

pub struct Store {
    conn: Connection,
    db_path: PathBuf,
}

impl Store {
    pub fn open(dir: &Path) -> Result<Self, NotesError> {
        std::fs::create_dir_all(dir).map_err(|_| NotesError::new("storage"))?;
        let db_path = dir.join("notes.db");
        let conn = Connection::open(&db_path).map_err(storage)?;
        conn.busy_timeout(std::time::Duration::from_millis(2_000))
            .map_err(storage)?;
        conn.execute_batch("PRAGMA journal_mode = WAL;")
            .map_err(storage)?;
        conn.execute_batch(SCHEMA).map_err(storage)?;
        Ok(Self { conn, db_path })
    }

    pub fn db_path(&self) -> String {
        self.db_path.to_string_lossy().into_owned()
    }

    pub fn enabled(&self) -> Result<bool, NotesError> {
        let value: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM notes_settings WHERE key = ?1",
                params!["enabled"],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage)?;
        Ok(value.as_deref() == Some("true"))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), NotesError> {
        self.conn
            .execute(
                "INSERT INTO notes_settings(key, value) VALUES('enabled', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![if enabled { "true" } else { "false" }],
            )
            .map_err(storage)?;
        Ok(())
    }

    pub fn list(&self, query: &str) -> Result<Vec<NoteSummary>, NotesError> {
        let needle = query.trim();
        if needle.is_empty() {
            return self.query_notes(None, 10_000);
        }
        self.query_notes(Some(needle), 10_000)
    }

    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<NoteSummary>, NotesError> {
        let needle = query.trim();
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        self.query_notes(Some(needle), limit)
    }

    fn query_notes(&self, query: Option<&str>, limit: usize) -> Result<Vec<NoteSummary>, NotesError> {
        let mut stmt = if query.is_some() {
            self.conn
                .prepare(
                    "SELECT id, title, body, updated_at FROM notes
                     WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\'
                     ORDER BY updated_at DESC, id DESC
                     LIMIT ?2",
                )
                .map_err(storage)?
        } else {
            self.conn
                .prepare(
                    "SELECT id, title, body, updated_at FROM notes
                     ORDER BY updated_at DESC, id DESC
                     LIMIT ?1",
                )
                .map_err(storage)?
        };
        let map_row = |row: &rusqlite::Row<'_>| {
            let body: String = row.get(2)?;
            Ok(NoteSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                preview: preview(&body),
                updated_at: row.get(3)?,
            })
        };
        let rows = if let Some(query) = query {
            let pattern = format!("%{}%", escape_like(query));
            stmt.query_map(params![pattern, limit as i64], map_row)
                .map_err(storage)?
        } else {
            stmt.query_map(params![limit as i64], map_row)
                .map_err(storage)?
        };
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn get(&self, id: i64) -> Result<Note, NotesError> {
        self.conn
            .query_row(
                "SELECT id, title, body, updated_at FROM notes WHERE id = ?1",
                params![id],
                |row| {
                    Ok(Note {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        body: row.get(2)?,
                        updated_at: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| NotesError::new("not_found"))
    }

    pub fn save(&self, id: Option<i64>, body: &str) -> Result<Note, NotesError> {
        if body.chars().count() > MAX_BODY {
            return Err(NotesError::new("invalid_input"));
        }
        let title = title_from_body(body);
        let now = now_ms();
        let id = if let Some(id) = id {
            let changed = self
                .conn
                .execute(
                    "UPDATE notes SET title = ?1, body = ?2, updated_at = ?3 WHERE id = ?4",
                    params![title, body, now, id],
                )
                .map_err(storage)?;
            if changed == 0 {
                return Err(NotesError::new("not_found"));
            }
            id
        } else {
            self.conn
                .execute(
                    "INSERT INTO notes(title, body, updated_at) VALUES(?1, ?2, ?3)",
                    params![title, body, now],
                )
                .map_err(storage)?;
            self.conn.last_insert_rowid()
        };
        self.get(id)
    }

    pub fn delete(&self, id: i64) -> Result<(), NotesError> {
        let changed = self
            .conn
            .execute("DELETE FROM notes WHERE id = ?1", params![id])
            .map_err(storage)?;
        if changed == 0 {
            return Err(NotesError::new("not_found"));
        }
        Ok(())
    }
}

pub fn title_from_body(body: &str) -> String {
    let line = body
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let stripped = line.trim_start_matches('#').trim();
    let title = if stripped.is_empty() { line } else { stripped };
    title.chars().take(MAX_TITLE).collect()
}

fn preview(body: &str) -> String {
    body.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("")
        .chars()
        .take(80)
        .collect()
}

fn escape_like(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn storage(_: rusqlite::Error) -> NotesError {
    NotesError::new("storage")
}

#[cfg(test)]
mod tests {
    use super::{title_from_body, Store};

    #[test]
    fn notes_round_trip_and_search_by_body() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open(&dir).unwrap();
        assert!(!store.enabled().unwrap());
        store.set_enabled(true).unwrap();
        let created = store.save(None, "# 会议记录\n\n下周一对齐").unwrap();
        assert_eq!(created.title, "会议记录");
        assert_eq!(store.get(created.id).unwrap().body, "# 会议记录\n\n下周一对齐");
        let hits = store.search("对齐", 6).unwrap();
        assert_eq!(hits[0].id, created.id);
        store.delete(created.id).unwrap();
        assert!(store.list("").unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn heading_marks_are_removed_from_the_title() {
        assert_eq!(title_from_body("## Plan\nbody"), "Plan");
        assert_eq!(title_from_body("\n\n"), "");
    }
}
