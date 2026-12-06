use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

use super::error::BrewError;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS brew_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
";

pub struct Store {
    conn: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, BrewError> {
        let conn = Connection::open(path).map_err(storage)?;
        conn.busy_timeout(std::time::Duration::from_millis(2_000))
            .map_err(storage)?;
        conn.execute_batch("PRAGMA journal_mode = WAL;")
            .map_err(storage)?;
        conn.execute_batch(SCHEMA).map_err(storage)?;
        Ok(Self { conn })
    }

    pub fn enabled(&self) -> Result<bool, BrewError> {
        let value: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM brew_settings WHERE key = ?1",
                params!["enabled"],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage)?;
        Ok(value.as_deref() == Some("true"))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), BrewError> {
        self.conn
            .execute(
                "INSERT INTO brew_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params!["enabled", if enabled { "true" } else { "false" }],
            )
            .map(|_| ())
            .map_err(storage)
    }
}

fn storage(error: impl std::fmt::Display) -> BrewError {
    eprintln!("brew storage: {error}");
    BrewError::new("storage")
}
