use std::collections::BTreeMap;
use std::sync::Mutex;

use keyring::{Entry, Error as KeyringError};
use zeroize::Zeroizing;

use super::error::ApiError;
use super::model::SECRET_MAX;

const SERVICE: &str = "pixo.api";

pub trait SecretStore: Send + Sync {
    fn available(&self) -> bool;
    fn get(&self, account: &str) -> Result<Option<String>, ApiError>;
    fn set(&self, account: &str, secret: &str) -> Result<(), ApiError>;
    fn delete(&self, account: &str) -> Result<(), ApiError>;
}

pub struct KeyringStore;

impl SecretStore for KeyringStore {
    fn available(&self) -> bool {
        probe()
    }

    fn get(&self, account: &str) -> Result<Option<String>, ApiError> {
        match entry(account)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring(error)),
        }
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), ApiError> {
        if secret.is_empty() || secret.len() > SECRET_MAX {
            return Err(ApiError::invalid());
        }
        let owned = Zeroizing::new(secret.to_string());
        entry(account)?.set_password(owned.as_str()).map_err(map_keyring)
    }

    fn delete(&self, account: &str) -> Result<(), ApiError> {
        match entry(account)?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring(error)),
        }
    }
}

pub struct MemoryStore {
    values: Mutex<BTreeMap<String, String>>,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self {
            values: Mutex::new(BTreeMap::new()),
        }
    }
}

impl SecretStore for MemoryStore {
    fn available(&self) -> bool {
        true
    }

    fn get(&self, account: &str) -> Result<Option<String>, ApiError> {
        Ok(self.values.lock().unwrap_or_else(|error| error.into_inner()).get(account).cloned())
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), ApiError> {
        if secret.is_empty() || secret.len() > SECRET_MAX {
            return Err(ApiError::invalid());
        }
        self.values
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(account.to_string(), secret.to_string());
        Ok(())
    }

    fn delete(&self, account: &str) -> Result<(), ApiError> {
        self.values.lock().unwrap_or_else(|error| error.into_inner()).remove(account);
        Ok(())
    }
}

pub fn request_auth(id: i64) -> String {
    format!("request/{id}/auth")
}

pub fn env_var(id: i64, name: &str) -> String {
    format!("env/{id}/{name}")
}

pub fn collection_var(id: i64, name: &str) -> String {
    format!("collection/{id}/{name}")
}

pub fn global_var(name: &str) -> String {
    format!("global/{name}")
}

pub fn global_auth() -> String {
    "global/auth".to_string()
}

fn entry(account: &str) -> Result<Entry, ApiError> {
    Entry::new(SERVICE, account).map_err(map_keyring)
}

fn map_keyring(error: KeyringError) -> ApiError {
    eprintln!("api keyring: {error}");
    ApiError::new("keychain_unavailable")
}

fn probe() -> bool {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        true
    }
    #[cfg(target_os = "linux")]
    {
        match Entry::new(SERVICE, "availability") {
            Ok(entry) => match entry.get_password() {
                Ok(_) | Err(KeyringError::NoEntry) => true,
                Err(error) => {
                    eprintln!("api keyring probe: {error}");
                    false
                }
            },
            Err(error) => {
                eprintln!("api keyring probe: {error}");
                false
            }
        }
    }
}
