use std::sync::Mutex;

use crate::engine::{SshError, SshState};

static STATE: Mutex<Option<SshState>> = Mutex::new(None);

pub fn install(state: SshState) {
    *STATE.lock().unwrap_or_else(|error| error.into_inner()) = Some(state);
}

pub fn shutdown() {
    if let Some(state) = STATE
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .take()
    {
        state.disconnect_all();
    }
}

pub fn with_state<T>(job: impl FnOnce(&SshState) -> Result<T, SshError>) -> Result<T, SshError> {
    let state = {
        let guard = STATE.lock().unwrap_or_else(|error| error.into_inner());
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| SshError::new("storage"))?
    };
    job(&state)
}

#[cfg(test)]
pub(crate) static TEST_STATE: Mutex<()> = Mutex::new(());

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use super::{install, shutdown, with_state};

    #[test]
    fn one_call_does_not_block_the_next() {
        let _guard = super::TEST_STATE.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("pixo-ssh-lock-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        install(crate::engine::initialize(dir.clone()).expect("ssh state"));
        let entered = Arc::new(AtomicBool::new(false));
        let release = Arc::new(AtomicBool::new(false));
        let entered_worker = Arc::clone(&entered);
        let release_worker = Arc::clone(&release);
        let worker = std::thread::spawn(move || {
            with_state(|_| {
                entered_worker.store(true, Ordering::SeqCst);
                while !release_worker.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Ok(())
            })
        });
        let start = Instant::now();
        while !entered.load(Ordering::SeqCst) {
            if start.elapsed() > Duration::from_secs(2) {
                release.store(true, Ordering::SeqCst);
                let _ = worker.join();
                shutdown();
                let _ = std::fs::remove_dir_all(&dir);
                panic!("first call did not enter");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let finished = Arc::new(AtomicBool::new(false));
        let finished_worker = Arc::clone(&finished);
        let second = std::thread::spawn(move || {
            let value = with_state(|_| Ok(7));
            finished_worker.store(true, Ordering::SeqCst);
            value
        });
        let wait = Instant::now();
        while !finished.load(Ordering::SeqCst) && wait.elapsed() < Duration::from_millis(200) {
            std::thread::sleep(Duration::from_millis(10));
        }
        let passed = finished.load(Ordering::SeqCst);
        release.store(true, Ordering::SeqCst);
        let _ = worker.join();
        let _ = second.join();
        shutdown();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(passed, "a second call waited behind the first");
    }
}
