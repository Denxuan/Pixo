use super::*;
use std::collections::HashMap;

const LIMIT: usize = 256;
const OPEN_TIMEOUT: Duration = Duration::from_secs(60);

pub(super) enum ChannelKind {
    Raw(Channel<InvokeResponseBody>),
    Json(Channel<serde_json::Value>),
}

struct Slot {
    channel: Arc<ChannelKind>,
    owner: Option<u64>,
    delegate: Option<u64>,
    opened: Option<Instant>,
}

#[derive(Default)]
struct Registry {
    slots: HashMap<u64, Slot>,
    sweeping: bool,
}

static REGISTRY: LazyLock<Mutex<Registry>> = LazyLock::new(Default::default);
static NEXT: AtomicU64 = AtomicU64::new(1);

fn registry() -> MutexGuard<'static, Registry> {
    REGISTRY.lock().unwrap_or_else(|e| e.into_inner())
}

impl Registry {
    fn full(&self, owner: Option<u64>) -> bool {
        self.slots.values().filter(|s| s.owner == owner).count() >= LIMIT
    }

    fn expire(&mut self, now: Instant) {
        self.slots.retain(|_, slot| {
            slot.opened
                .is_none_or(|t| now.duration_since(t) < OPEN_TIMEOUT)
        });
    }

    fn bind(&mut self, id: u64, generation: u64, from: Option<u64>) -> bool {
        let Some(owner) = self.slots.get(&id).map(|slot| slot.owner) else {
            return false;
        };
        if owner.is_none() && self.full(Some(generation)) {
            return false;
        }
        let slot = self.slots.get_mut(&id).unwrap();
        if let Some(sender) = from {
            if owner != Some(sender) {
                return false;
            }
            slot.delegate = Some(generation);
        } else if owner.is_none() {
            slot.owner = Some(generation);
        } else if owner != Some(generation) && slot.delegate != Some(generation) {
            return false;
        }
        slot.opened = None;
        true
    }

    fn retire(&mut self, generation: u64) {
        self.slots.retain(|_, slot| {
            if slot.delegate == Some(generation) {
                slot.delegate = None;
            }
            slot.owner != Some(generation)
        });
    }
}

pub(super) fn retire(generation: u64) {
    registry().retire(generation);
}

// One short-lived timer for all unopened channels. Bound, quiet terminals never expire.
fn sweep() {
    loop {
        std::thread::sleep(OPEN_TIMEOUT);
        let mut state = registry();
        state.expire(Instant::now());
        if !state.slots.values().any(|s| s.opened.is_some()) {
            state.sweeping = false;
            break;
        }
    }
}

pub(super) fn generation(app: &AppHandle, id: &str) -> Result<u64, String> {
    let host = app.try_state::<PluginHost>().ok_or("not_loaded")?;
    let plugins = host.plugins.lock().unwrap_or_else(|e| e.into_inner());
    plugins
        .iter()
        .find(|p| p.id == id)
        .map(|p| p.generation)
        .ok_or_else(|| "not_loaded".into())
}

pub(super) fn open(
    app: &AppHandle,
    id: Option<String>,
    channel: ChannelKind,
) -> Result<u64, String> {
    let owner = id
        .as_deref()
        .map(|name| generation(app, name))
        .transpose()?;
    let key = NEXT.fetch_add(1, Ordering::Relaxed);
    {
        let mut state = registry();
        state.expire(Instant::now());
        if state.full(owner) {
            return Err("queue_full".into());
        }
        if !state.sweeping {
            std::thread::Builder::new()
                .spawn(sweep)
                .map_err(|_| "queue_full")?;
            state.sweeping = true;
        }
        state.slots.insert(
            key,
            Slot {
                channel: Arc::new(channel),
                owner,
                delegate: None,
                opened: Some(Instant::now()),
            },
        );
    }
    if let Some(name) = id {
        if generation(app, &name).ok() != owner {
            registry().slots.remove(&key);
            return Err("worker_exited".into());
        }
    }
    Ok(key)
}

pub(super) fn close(generation: u64, id: u64) -> bool {
    let mut state = registry();
    if state
        .slots
        .get(&id)
        .is_some_and(|s| s.owner == Some(generation))
    {
        state.slots.remove(&id);
        true
    } else {
        false
    }
}

// Legacy UIs omit the owner when opening. Bind their standard channel fields
// before dispatch, including the Docker -> SSH handoff of an event channel.
pub(super) fn bind_args(
    generation: u64,
    from: Option<u64>,
    payload: &serde_json::Value,
) -> Vec<u64> {
    let mut fresh = Vec::new();
    let mut state = registry();
    for field in ["events", "output", "progress"] {
        if let Some(id) = payload.get(field).and_then(|v| v.as_u64()) {
            let unopened = state
                .slots
                .get(&id)
                .is_some_and(|slot| slot.opened.is_some());
            if state.bind(id, generation, from) && unopened && from.is_none() {
                fresh.push(id);
            }
        }
    }
    fresh
}

pub(super) fn send(generation: u64, id: u64, kind: u8, bytes: &[u8]) -> i32 {
    if kind == 2 {
        return i32::from(!close(generation, id));
    }
    let channel = {
        let mut state = registry();
        if !state.bind(id, generation, None) {
            return 1;
        }
        state.slots[&id].channel.clone()
    };
    let sent = match (kind, channel.as_ref()) {
        (0, ChannelKind::Raw(ch)) => ch.send(InvokeResponseBody::Raw(bytes.to_vec())).is_ok(),
        (1, ChannelKind::Json(ch)) => {
            serde_json::from_slice(bytes).is_ok_and(|v| ch.send(v).is_ok())
        }
        _ => false,
    };
    if !sent {
        registry().slots.remove(&id);
    }
    i32::from(!sent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(owner: Option<u64>) -> Slot {
        Slot {
            owner,
            delegate: None,
            opened: Some(Instant::now()),
            channel: Arc::new(ChannelKind::Json(Channel::new(|_| Ok(())))),
        }
    }

    #[test]
    fn ownership_survives_explicit_delegation_but_not_a_worker_restart() {
        let mut state = Registry::default();
        state.slots.insert(1, slot(None));
        assert!(state.bind(1, 10, None));
        assert!(!state.bind(1, 11, None));
        assert!(!state.bind(1, 11, Some(12)));
        assert!(state.bind(1, 11, Some(10)));
        assert!(state.bind(1, 11, None));
        state.retire(11);
        assert!(!state.bind(1, 11, None));
        assert!(state.bind(1, 10, None));
        state.retire(10);
        assert!(state.slots.is_empty());
    }

    #[test]
    fn abandoned_channels_expire_but_silent_sessions_survive() {
        let mut state = Registry::default();
        state.slots.insert(1, slot(Some(1)));
        state.slots.insert(2, slot(None));
        state.slots.insert(3, slot(Some(1)));
        assert!(state.bind(3, 1, None));
        state.expire(Instant::now() + OPEN_TIMEOUT);
        assert_eq!(state.slots.len(), 1);
        assert!(state.slots.contains_key(&3));
    }

    #[test]
    fn legacy_channels_cannot_overflow_a_single_worker() {
        let mut state = Registry::default();
        for i in 1..=LIMIT as u64 {
            state.slots.insert(i, slot(Some(1)));
        }
        state.slots.insert(0, slot(None));
        assert!(!state.bind(0, 1, None));
        assert!(state.bind(0, 2, None));
        state.retire(1);
        assert_eq!(state.slots.len(), 1);
    }
}
