use std::path::{Path, PathBuf};

use super::error::DevtoolsError;

pub struct Store {
    path: PathBuf,
    enabled: bool,
}

impl Store {
    pub fn open(dir: &Path) -> Result<Self, DevtoolsError> {
        std::fs::create_dir_all(dir).map_err(|_| DevtoolsError::new("storage"))?;
        let path = dir.join("enabled");
        let enabled = match std::fs::read_to_string(&path) {
            Ok(text) => text.trim() != "false",
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => true,
            Err(_) => return Err(DevtoolsError::new("storage")),
        };
        Ok(Self { path, enabled })
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    pub fn set_enabled(&mut self, enabled: bool) -> Result<(), DevtoolsError> {
        let body = if enabled { "true" } else { "false" };
        std::fs::write(&self.path, body).map_err(|_| DevtoolsError::new("storage"))?;
        self.enabled = enabled;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::Store;

    #[test]
    fn missing_file_starts_enabled_and_the_switch_persists() {
        let dir = std::env::temp_dir().join(format!("pixo-devtools-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open(&dir).unwrap();
        assert!(store.enabled());
        drop(store);
        let mut store = Store::open(&dir).unwrap();
        store.set_enabled(false).unwrap();
        drop(store);
        assert!(!Store::open(&dir).unwrap().enabled());
        let mut store = Store::open(&dir).unwrap();
        store.set_enabled(true).unwrap();
        drop(store);
        assert!(Store::open(&dir).unwrap().enabled());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
