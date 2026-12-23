use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex};

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub kind: String,
    pub name: String,
    pub phase: String,
}

struct Job {
    id: u64,
    kind: String,
    name: String,
    phase: String,
}

impl Job {
    fn view(&self) -> JobView {
        JobView {
            kind: self.kind.clone(),
            name: self.name.clone(),
            phase: self.phase.clone(),
        }
    }
}

struct Inner {
    next_id: u64,
    queue: VecDeque<Job>,
    running: Option<Job>,
}

pub struct Gate {
    inner: Mutex<Inner>,
    ready: Condvar,
}

pub struct Ticket {
    gate: Arc<Gate>,
    id: u64,
}

impl Gate {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                next_id: 1,
                queue: VecDeque::new(),
                running: None,
            }),
            ready: Condvar::new(),
        }
    }

    pub fn busy(&self) -> bool {
        let inner = self.lock();
        inner.running.is_some() || !inner.queue.is_empty()
    }

    pub fn phase(&self) -> String {
        self.lock()
            .running
            .as_ref()
            .map(|job| job.phase.clone())
            .unwrap_or_else(|| "idle".into())
    }

    pub fn jobs(&self) -> Vec<JobView> {
        let inner = self.lock();
        let mut jobs = Vec::new();
        if let Some(job) = &inner.running {
            jobs.push(job.view());
        }
        jobs.extend(inner.queue.iter().map(Job::view));
        jobs
    }

    pub fn enqueue(&self, phase: &str, kind: &str, name: &str) -> u64 {
        let mut inner = self.lock();
        let id = inner.next_id;
        inner.next_id += 1;
        inner.queue.push_back(Job {
            id,
            kind: kind.to_string(),
            name: name.to_string(),
            phase: phase.to_string(),
        });
        id
    }

    pub fn wait(self: &Arc<Self>, id: u64) -> Ticket {
        let mut inner = self.lock();
        loop {
            if inner.running.is_none() && inner.queue.front().is_some_and(|job| job.id == id) {
                inner.running = inner.queue.pop_front();
                return Ticket {
                    gate: Arc::clone(self),
                    id,
                };
            }
            inner = self.ready.wait(inner).unwrap_or_else(|error| error.into_inner());
        }
    }

    pub fn try_enter(self: &Arc<Self>, phase: &str) -> Option<Ticket> {
        let mut inner = self.lock();
        if inner.running.is_some() || !inner.queue.is_empty() {
            return None;
        }
        let id = inner.next_id;
        inner.next_id += 1;
        inner.running = Some(Job {
            id,
            kind: String::new(),
            name: String::new(),
            phase: phase.to_string(),
        });
        Some(Ticket {
            gate: Arc::clone(self),
            id,
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut inner = self.gate.lock();
        if inner.running.as_ref().is_some_and(|job| job.id == self.id) {
            inner.running = None;
        }
        drop(inner);
        self.gate.ready.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::Gate;
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn later_jobs_wait_and_stay_visible() {
        let gate = Arc::new(Gate::new());
        let first = gate.wait(gate.enqueue("upgrading", "formula", "git"));
        let waiting = Arc::clone(&gate);
        let handle = std::thread::spawn(move || waiting.wait(waiting.enqueue("installing", "formula", "mole")));
        for _ in 0..50 {
            if gate.jobs().len() == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let jobs = gate.jobs();
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[0].name, "git");
        assert_eq!(jobs[1].name, "mole");
        assert_eq!(gate.phase(), "upgrading");
        assert!(gate.try_enter("reading").is_none());
        drop(first);
        let second = handle.join().expect("queued job");
        assert_eq!(gate.phase(), "installing");
        assert_eq!(gate.jobs().len(), 1);
        drop(second);
        assert!(!gate.busy());
        assert_eq!(gate.phase(), "idle");
    }
}
