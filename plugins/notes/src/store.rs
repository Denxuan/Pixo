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
  updated_at INTEGER NOT NULL,
  path TEXT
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
    pub group_id: Option<i64>,
    pub path: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteGroup {
    pub id: i64,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub updated_at: i64,
    pub path: Option<String>,
    pub group_id: Option<i64>,
    #[serde(default)]
    pub missing_file: bool,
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
        migrate_path(&conn)?;
        migrate_groups(&conn)?;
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

    pub fn setting(&self, key: &str) -> Result<Option<String>, NotesError> {
        self.conn
            .query_row("SELECT value FROM notes_settings WHERE key = ?1", params![key], |row| row.get(0))
            .optional()
            .map_err(storage)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), NotesError> {
        self.conn
            .execute(
                "INSERT INTO notes_settings(key, value) VALUES(?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(storage)?;
        Ok(())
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
                    "SELECT id, title, body, updated_at, group_id, path FROM notes
                     WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\'
                     ORDER BY updated_at DESC, id DESC
                     LIMIT ?2",
                )
                .map_err(storage)?
        } else {
            self.conn
                .prepare(
                    "SELECT id, title, body, updated_at, group_id, path FROM notes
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
                group_id: row.get(4)?,
                path: row.get(5)?,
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
                "SELECT id, title, body, updated_at, path, group_id FROM notes WHERE id = ?1",
                params![id],
                |row| {
                    Ok(Note {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        body: row.get(2)?,
                        updated_at: row.get(3)?,
                        path: row.get(4)?,
                        group_id: row.get(5)?,
                        missing_file: false,
                    })
                },
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| NotesError::new("not_found"))
    }

    pub fn save(&self, id: Option<i64>, body: &str) -> Result<Note, NotesError> {
        self.save_in_group(id, body, None)
    }

    pub fn save_in_group(&self, id: Option<i64>, body: &str, group_id: Option<i64>) -> Result<Note, NotesError> {
        if body.chars().count() > MAX_BODY {
            return Err(NotesError::new("invalid_input"));
        }
        if let Some(group_id) = group_id {
            self.ensure_group(group_id)?;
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
                    "INSERT INTO notes(title, body, updated_at, group_id) VALUES(?1, ?2, ?3, ?4)",
                    params![title, body, now, group_id],
                )
                .map_err(storage)?;
            self.conn.last_insert_rowid()
        };
        self.get(id)
    }

    pub fn pending(&self) -> Result<Vec<Note>, NotesError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, title, body, updated_at, path, group_id FROM notes WHERE path IS NULL ORDER BY id")
            .map_err(storage)?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Note {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    body: row.get(2)?,
                    updated_at: row.get(3)?,
                    path: row.get(4)?,
                    group_id: row.get(5)?,
                    missing_file: false,
                })
            })
            .map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn bind_path(&self, id: i64, path: &str) -> Result<Note, NotesError> {
        let changed = self
            .conn
            .execute("UPDATE notes SET path = ?1 WHERE id = ?2", params![path, id])
            .map_err(storage)?;
        if changed == 0 {
            return Err(NotesError::new("not_found"));
        }
        self.get(id)
    }

    pub fn find_by_path(&self, path: &str) -> Result<Option<i64>, NotesError> {
        self.conn
            .query_row("SELECT id FROM notes WHERE path = ?1", params![path], |row| row.get(0))
            .optional()
            .map_err(storage)
    }

    pub fn open_file(&self, path: &str, body: &str) -> Result<Note, NotesError> {
        if let Some(id) = self.find_by_path(path)? {
            return self.save(Some(id), body);
        }
        if body.chars().count() > MAX_BODY {
            return Err(NotesError::new("invalid_input"));
        }
        let title = title_from_body(body);
        let now = now_ms();
        self.conn
            .execute(
                "INSERT INTO notes(title, body, updated_at, path) VALUES(?1, ?2, ?3, ?4)",
                params![title, body, now, path],
            )
            .map_err(storage)?;
        self.get(self.conn.last_insert_rowid())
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

    pub fn groups(&self) -> Result<Vec<NoteGroup>, NotesError> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name FROM note_groups ORDER BY name COLLATE NOCASE, id")
            .map_err(storage)?;
        let rows = stmt
            .query_map([], |row| Ok(NoteGroup { id: row.get(0)?, name: row.get(1)? }))
            .map_err(storage)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage)
    }

    pub fn create_group(&self, name: &str) -> Result<NoteGroup, NotesError> {
        let name = clean_name(name)?;
        self.conn
            .execute("INSERT INTO note_groups(name) VALUES(?1)", params![name])
            .map_err(|_| NotesError::new("invalid_input"))?;
        Ok(NoteGroup { id: self.conn.last_insert_rowid(), name })
    }

    pub fn rename_group(&self, id: i64, name: &str) -> Result<NoteGroup, NotesError> {
        let name = clean_name(name)?;
        let changed = self
            .conn
            .execute("UPDATE note_groups SET name = ?1 WHERE id = ?2", params![name, id])
            .map_err(|_| NotesError::new("invalid_input"))?;
        if changed == 0 {
            return Err(NotesError::new("not_found"));
        }
        Ok(NoteGroup { id, name })
    }

    fn ensure_group(&self, group_id: i64) -> Result<(), NotesError> {
        let exists: Option<i64> = self
            .conn
            .query_row("SELECT id FROM note_groups WHERE id = ?1", params![group_id], |row| row.get(0))
            .optional()
            .map_err(storage)?;
        if exists.is_none() {
            return Err(NotesError::new("not_found"));
        }
        Ok(())
    }

    pub fn delete_group(&self, id: i64) -> Result<(), NotesError> {
        self.conn
            .execute("UPDATE notes SET group_id = NULL WHERE group_id = ?1", params![id])
            .map_err(storage)?;
        let changed = self
            .conn
            .execute("DELETE FROM note_groups WHERE id = ?1", params![id])
            .map_err(storage)?;
        if changed == 0 {
            return Err(NotesError::new("not_found"));
        }
        Ok(())
    }

    pub fn set_group(&self, id: i64, group_id: Option<i64>) -> Result<Note, NotesError> {
        if let Some(group_id) = group_id {
            self.ensure_group(group_id)?;
        }
        let changed = self
            .conn
            .execute("UPDATE notes SET group_id = ?1 WHERE id = ?2", params![group_id, id])
            .map_err(storage)?;
        if changed == 0 {
            return Err(NotesError::new("not_found"));
        }
        self.get(id)
    }
}

pub fn title_from_body(body: &str) -> String {
    let line = first_visible_line(body);
    let stripped = line.trim_start_matches('#').trim();
    let title = if stripped.is_empty() { line } else { stripped };
    title.chars().take(MAX_TITLE).collect()
}

fn preview(body: &str) -> String {
    readable_markdown(first_visible_line(body)).chars().take(80).collect()
}

fn readable_markdown(line: &str) -> String {
    let mut text = line.trim().trim_start_matches('\\').trim_start();
    text = text.trim_start_matches('#').trim_start();
    while let Some(rest) = text.strip_prefix('>') {
        text = rest.trim_start();
    }
    if let Some(rest) = text.strip_prefix("- [ ]").or_else(|| text.strip_prefix("- [x]")).or_else(|| text.strip_prefix("- [X]")) {
        text = rest.trim_start();
    } else if let Some(rest) = text.strip_prefix("- ").or_else(|| text.strip_prefix("* ")).or_else(|| text.strip_prefix("+ ")) {
        text = rest.trim_start();
    } else if let Some((number, rest)) = text.split_once(". ") {
        if !number.is_empty() && number.chars().all(|ch| ch.is_ascii_digit()) {
            text = rest;
        }
    }
    text.replace("**", "")
        .replace("__", "")
        .replace("~~", "")
        .replace('`', "")
        .trim()
        .to_string()
}

fn first_visible_line(body: &str) -> &str {
    body.lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !is_blank_markup(line))
        .unwrap_or("")
        .trim_start_matches('\\')
}

fn is_blank_markup(line: &str) -> bool {
    matches!(line.to_ascii_lowercase().as_str(), "<br>" | "<br/>" | "<br />")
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

fn migrate_path(conn: &Connection) -> Result<(), NotesError> {
    let mut stmt = conn.prepare("PRAGMA table_info(notes)").map_err(storage)?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(storage)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage)?;
    if !columns.iter().any(|name| name == "path") {
        conn.execute("ALTER TABLE notes ADD COLUMN path TEXT", []).map_err(storage)?;
    }
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS notes_path ON notes(path) WHERE path IS NOT NULL",
        [],
    )
    .map_err(storage)?;
    Ok(())
}

fn migrate_groups(conn: &Connection) -> Result<(), NotesError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS note_groups (
           id INTEGER PRIMARY KEY,
           name TEXT NOT NULL UNIQUE
         );
",
    )
    .map_err(storage)?;
    let mut stmt = conn.prepare("PRAGMA table_info(notes)").map_err(storage)?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(storage)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage)?;
    if !columns.iter().any(|name| name == "group_id") {
        conn.execute("ALTER TABLE notes ADD COLUMN group_id INTEGER", []).map_err(storage)?;
    }
    Ok(())
}

fn clean_name(name: &str) -> Result<String, NotesError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(NotesError::new("invalid_input"));
    }
    Ok(name.to_string())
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
        assert_eq!(title_from_body("<br />"), "");
        assert_eq!(title_from_body("<br />\n会议记录"), "会议记录");
        assert_eq!(title_from_body("# 会议记录\n<br />\n下周一对齐"), "会议记录");
    }

    #[test]
    fn opened_file_keeps_its_path() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-file-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.md");
        let path = file.to_str().unwrap();
        let store = Store::open(&dir).unwrap();
        let opened = store.open_file(path, "# 本地").unwrap();
        assert_eq!(opened.path.as_deref(), Some(path));
        let again = store.open_file(path, "# 改过").unwrap();
        assert_eq!(again.id, opened.id);
        assert_eq!(again.body, "# 改过");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preview_keeps_the_readable_text() {
        assert_eq!(super::preview("# 会议记录"), "会议记录");
        assert_eq!(super::preview("- [ ] 买牛奶"), "买牛奶");
        assert_eq!(super::preview("> **引用**"), "引用");
        assert_eq!(super::preview("1. 第一项"), "第一项");
    }

    #[test]
    fn a_note_belongs_to_one_group() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-group-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open(&dir).unwrap();
        let note = store.save(None, "会议").unwrap();
        let group = store.create_group("工作").unwrap();
        let moved = store.set_group(note.id, Some(group.id)).unwrap();
        assert_eq!(moved.group_id, Some(group.id));
        store.delete_group(group.id).unwrap();
        assert_eq!(store.get(note.id).unwrap().group_id, None);
        let renamed = store.create_group("旧名").unwrap();
        assert_eq!(store.rename_group(renamed.id, "新名").unwrap().name, "新名");
        let kept = store.save_in_group(None, "组内", Some(renamed.id)).unwrap();
        assert_eq!(kept.group_id, Some(renamed.id));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
