use std::sync::Mutex;

use crate::engine::{SshError, SshState};

static STATE: Mutex<Option<SshState>> = Mutex::new(None);

pub fn install(state: SshState) {
    *STATE.lock().unwrap_or_else(|error| error.into_inner()) = Some(state);
}

pub fn shutdown() {
    if let Some(state) = STATE.lock().unwrap_or_else(|error| error.into_inner()).take() {
        state.disconnect_all();
    }
}

pub fn with_state<T>(job: impl FnOnce(&SshState) -> Result<T, SshError>) -> Result<T, SshError> {
    let guard = STATE.lock().unwrap_or_else(|error| error.into_inner());
    let state = guard.as_ref().ok_or_else(|| SshError::new("storage"))?;
    job(state)
}
