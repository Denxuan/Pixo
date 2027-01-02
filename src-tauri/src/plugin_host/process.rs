//! One private pipe pair per native generation. Neither side waits for a
//! callback on its reader thread: a callback may itself invoke another plugin.
use super::*;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
mod native;
mod sandbox;
pub(super) use sandbox::supported as sandbox_supported;
mod pipes;
mod tree;

const ARG: &str = "--pixo-native-worker";

#[derive(serde::Serialize, serde::Deserialize)]
enum Message {
    Start(bool),
    Call(String, u32),
    Emit(String),
    Op(String, u32),
    DataDir,
    Stream(u64, u8),
    Reply(i32),
    Stop,
    Drained,
}

// Only metadata is JSON. Stream chunks and command bodies stay binary.
struct Frame(u64, Message, Vec<u8>);
impl Frame {
    fn read(input: &mut impl Read) -> io::Result<Self> {
        let mut lengths = [0; 8];
        input.read_exact(&mut lengths)?;
        let head = u32::from_le_bytes(lengths[..4].try_into().unwrap()) as usize;
        let body = u32::from_le_bytes(lengths[4..].try_into().unwrap()) as usize;
        if head > 65536 || body > MAX_BYTES {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut bytes = vec![0; head];
        input.read_exact(&mut bytes)?;
        let (id, msg) = serde_json::from_slice(&bytes)?;
        bytes.resize(body, 0);
        input.read_exact(&mut bytes)?;
        Ok(Self(id, msg, bytes))
    }

    fn write(&self, out: &mut impl Write) -> io::Result<()> {
        let head = serde_json::to_vec(&(self.0, &self.1))?;
        if head.len() > 65536 || self.2.len() > MAX_BYTES {
            return Err(io::ErrorKind::InvalidData.into());
        }
        out.write_all(&(head.len() as u32).to_le_bytes())?;
        out.write_all(&(self.2.len() as u32).to_le_bytes())?;
        out.write_all(&head)?;
        out.write_all(&self.2)?;
        out.flush()
    }
}

type Reply = (i32, Vec<u8>);
pub(super) struct Peer {
    next: AtomicU64,
    pending: Mutex<Option<HashMap<u64, mpsc::Sender<Reply>>>>,
    tx: mpsc::SyncSender<Frame>,
}

impl Peer {
    fn new(mut output: impl Write + Send + 'static) -> io::Result<Arc<Self>> {
        let (tx, rx) = mpsc::sync_channel::<Frame>(64);
        let peer = Arc::new(Self {
            next: AtomicU64::new(1),
            pending: Mutex::new(Some(HashMap::new())),
            tx,
        });
        let weak = Arc::downgrade(&peer);
        thread::Builder::new().spawn(move || {
            for frame in rx {
                if frame.write(&mut output).is_err() {
                    if let Some(peer) = weak.upgrade() {
                        peer.close();
                    }
                    break;
                }
            }
        })?;
        Ok(peer)
    }

    pub(super) fn connected(&self) -> bool {
        self.pending.lock().unwrap().is_some()
    }

    // Stop accepting calls under the same lock used to enqueue requests.
    pub(super) fn retire_if_idle(&self) -> bool {
        let mut pending = self.pending.lock().unwrap();
        if pending.as_ref().is_some_and(|calls| !calls.is_empty()) {
            return false;
        }
        pending.take();
        true
    }

    fn close(&self) {
        self.pending.lock().unwrap().take();
    }

    fn request(
        &self,
        msg: Message,
        data: Vec<u8>,
        timeout: Duration,
    ) -> Result<Reply, &'static str> {
        if data.len() > MAX_BYTES {
            return Err("invalid_input");
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut state = self.pending.lock().unwrap();
            let pending = state.as_mut().ok_or("worker_exited")?;
            if pending.len() >= 128 {
                return Err("queue_full");
            }
            pending.insert(id, tx);
            if let Err(error) = self.tx.try_send(Frame(id, msg, data)) {
                pending.remove(&id);
                return Err(match error {
                    mpsc::TrySendError::Full(_) => "queue_full",
                    mpsc::TrySendError::Disconnected(_) => "worker_exited",
                });
            }
        }
        // A timeout ends the wait, not the native side effect. Keep accounting
        // for the job until its late reply or EOF so updates cannot interrupt it.
        rx.recv_timeout(timeout).map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => "timeout",
            mpsc::RecvTimeoutError::Disconnected => "worker_exited",
        })
    }

    fn resolve(&self, id: u64, reply: Reply) {
        if let Some(tx) = self
            .pending
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|m| m.remove(&id))
        {
            let _ = tx.send(reply);
        }
    }

    // The reader must keep draining replies even if the worker stops reading.
    fn acknowledge(&self, id: u64, code: i32) -> bool {
        self.tx
            .try_send(Frame(id, Message::Reply(code), vec![]))
            .is_ok()
    }

    fn respond(&self, id: u64, (code, data): Reply) {
        let frame = if data.len() > MAX_BYTES {
            Frame(id, Message::Reply(1), vec![])
        } else {
            Frame(id, Message::Reply(code), data)
        };
        let _ = self.tx.send(frame);
    }

    pub(super) fn call(&self, command: &str, body: &str) -> Result<Value, Value> {
        self.call_timeout(command, body, Duration::from_secs(300))
    }

    pub(super) fn call_timeout(
        &self,
        command: &str,
        body: &str,
        timeout: Duration,
    ) -> Result<Value, Value> {
        let depth = DEPENDENT_DEPTH.with(Cell::get);
        let (code, body) = self
            .request(
                Message::Call(command.into(), depth),
                body.as_bytes().to_vec(),
                timeout,
            )
            .map_err(error_value)?;
        let value = serde_json::from_slice(&body).map_err(|_| error_value("execution_failed"))?;
        if code == 0 { Ok(value) } else { Err(value) }
    }
}

#[cfg(windows)]
mod windows_worker;

enum WorkerChild {
    Normal(Child),
    #[cfg(windows)]
    Restricted(windows_worker::Process),
}

impl WorkerChild {
    fn kill(&mut self) -> io::Result<()> {
        match self {
            Self::Normal(child) => child.kill(),
            #[cfg(windows)]
            Self::Restricted(child) => child.kill(),
        }
    }

    fn reap(&mut self) {
        match self {
            Self::Normal(child) => {
                #[cfg(unix)]
                tree::terminate_group(child.id());
                if !matches!(child.try_wait(), Ok(Some(_))) {
                    let _ = child.kill();
                }
                let _ = child.wait();
            }
            #[cfg(windows)]
            Self::Restricted(child) => child.reap(),
        }
    }
}

type WorkerPipes = (WorkerChild, Box<dyn Read + Send>, Box<dyn Write + Send>);

fn spawn_worker(
    path: &Path,
    restricted: bool,
    digest: Option<&str>,
) -> Result<WorkerPipes, String> {
    if let Some(expected) = digest {
        let bytes = fs::read(path).map_err(|_| "integrity")?;
        if hex_sha256(&bytes) != expected {
            return Err("integrity".into());
        }
        #[cfg(windows)]
        if restricted {
            let (child, output, input) = windows_worker::spawn(path, &bytes).map_err(|error| {
                eprintln!("Cannot start Windows AppContainer: {error}");
                "sandbox_unavailable"
            })?;
            return Ok((
                WorkerChild::Restricted(child),
                Box::new(output),
                Box::new(input),
            ));
        }
    }
    let mut cmd = sandbox::command(path, restricted)?;
    #[cfg(windows)]
    cmd.env_remove("PIXO_RESTRICTED");
    tree::configure(&mut cmd);
    let mut child = cmd
        .arg(ARG)
        .arg(sandbox::library(path, restricted))
        .env("PIXO_HOST_PID", std::process::id().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "load")?;
    let output = Box::new(child.stdout.take().unwrap());
    let input = Box::new(child.stdin.take().unwrap());
    Ok((WorkerChild::Normal(child), output, input))
}

pub(super) struct Worker {
    pub(super) peer: Arc<Peer>,
    child: Arc<Mutex<WorkerChild>>,
    slot: Slot,
    reader: Option<thread::JoinHandle<()>>,
}

struct Slot(PathBuf);
impl Drop for Slot {
    fn drop(&mut self) {
        release_library_path(&self.0);
    }
}

// Bound queued and running callbacks together, independently per generation.
// Keep the permit until the reply is handed off, including on task cancellation.
#[derive(Default)]
struct CallbackBudget {
    tasks: usize,
    bytes: usize,
}

struct CallbackPermit(Arc<Mutex<CallbackBudget>>, usize);

impl CallbackPermit {
    fn acquire(budget: &Arc<Mutex<CallbackBudget>>, bytes: usize) -> Option<Self> {
        let mut used = budget.lock().unwrap();
        if used.tasks >= 128 || bytes > 2 * MAX_BYTES - used.bytes {
            return None;
        }
        used.tasks += 1;
        used.bytes += bytes;
        Some(Self(budget.clone(), bytes))
    }
}

impl Drop for CallbackPermit {
    fn drop(&mut self) {
        let mut used = self.0.lock().unwrap();
        used.tasks -= 1;
        used.bytes -= self.1;
    }
}

impl Worker {
    pub(super) fn start(
        link: Arc<PluginLink>,
        root: &Path,
        source: &Path,
        require_stop: bool,
        digest: Option<&str>,
    ) -> Result<Self, String> {
        let plugin_id = link.id.clone();
        let slot = Slot(stage_private_library(root, &link.id, source)?);
        let (mut child, output, writer) = spawn_worker(&slot.0, link.restricted, digest)?;
        let mut input = BufReader::new(output);
        let peer = match Peer::new(writer) {
            Ok(peer) => peer,
            Err(_) => {
                let _ = child.kill();
                child.reap();
                return Err("load".into());
            }
        };
        let child = Arc::new(Mutex::new(child));
        let mut worker = Self {
            peer: peer.clone(),
            child: child.clone(),
            slot,
            reader: None,
        };
        worker.reader = Some(
            thread::Builder::new()
                .spawn(move || {
                    let budget = Arc::new(Mutex::new(CallbackBudget::default()));
                    while let Ok(Frame(id, msg, data)) = Frame::read(&mut input) {
                        match msg {
                            Message::Reply(code) => peer.resolve(id, (code, data)),
                            Message::Drained => {
                                if !peer.acknowledge(id, 0) {
                                    break;
                                }
                            }
                            Message::Call(..) | Message::Stop | Message::Start(_) => break,
                            _ => {
                                let permit = if link.restricted {
                                    None
                                } else {
                                    CallbackPermit::acquire(&budget, data.len())
                                };
                                let Some(permit) = permit else {
                                    if !peer.acknowledge(id, 1) {
                                        break;
                                    }
                                    continue;
                                };
                                let link = link.clone();
                                let peer = peer.clone();
                                tauri::async_runtime::spawn_blocking(move || {
                                    let _permit = permit;
                                    peer.respond(id, callback(&link, msg, data));
                                });
                            }
                        }
                    }
                    peer.close();
                    let mut child = child.lock().unwrap();
                    child.reap();
                    drop(child);
                    // The old process may exit after its successor has been published.
                    // Only retire the exact generation that owned this pipe.
                    if let Some(host) = link.app.try_state::<PluginHost>() {
                        let stale = {
                            let mut plugins =
                                host.plugins.lock().unwrap_or_else(|e| e.into_inner());
                            plugins
                                .iter()
                                .position(|item| Arc::ptr_eq(&item.worker.peer, &peer))
                                .map(|index| plugins.swap_remove(index))
                        };
                        if let Some(plugin) = stale {
                            drop(plugin);
                            let _ = link.app.emit("plugin://changed", &link.id);
                        }
                    }
                })
                .map_err(|_| "load")?,
        );
        match worker.peer.request(
            Message::Start(require_stop),
            vec![],
            Duration::from_secs(30),
        ) {
            Ok((0, _)) => {}
            Ok((2, _)) => return Err("missing_stop".into()),
            _ => return Err("load".into()),
        }
        if let Some(dir) = worker.slot.0.parent() {
            sweep_runtime_slots(root, &plugin_id, dir);
        }
        Ok(worker)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.peer.tx.try_send(Frame(0, Message::Stop, vec![]));
        // Only the reader reaps the child. Keeping its PID reserved until
        // group cleanup avoids signalling an unrelated process after PID reuse.
        if let Some(reader) = &self.reader {
            if reader.thread().id() == thread::current().id() {
                return;
            }
            let deadline = Instant::now() + Duration::from_secs(2);
            while !reader.is_finished() {
                if Instant::now() >= deadline {
                    let _ = self.child.lock().unwrap().kill();
                    break;
                }
                thread::sleep(Duration::from_millis(5));
            }
        } else {
            let mut child = self.child.lock().unwrap();
            let _ = child.kill();
            child.reap();
        }
        self.peer.close();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

fn callback(link: &PluginLink, msg: Message, data: Vec<u8>) -> Reply {
    let user = std::ptr::from_ref(link).cast_mut().cast::<c_void>();
    let fail = (1, vec![]);
    if link.restricted {
        return fail;
    }
    match msg {
        Message::Stream(id, kind) => (
            unsafe { host_stream(user, id, kind, data.as_ptr(), data.len()) },
            vec![],
        ),
        Message::DataDir => {
            let n = unsafe { host_data_dir(user, std::ptr::null_mut(), 0) };
            if n < 0 {
                return fail;
            }
            let mut buf = vec![0; n as usize];
            if unsafe { host_data_dir(user, buf.as_mut_ptr(), buf.len()) } != n {
                return fail;
            }
            (0, buf)
        }
        Message::Emit(name) => {
            let (Ok(name), Ok(body)) = (CString::new(name), CString::new(data)) else {
                return fail;
            };
            (
                unsafe { host_emit(user, name.as_ptr(), body.as_ptr()) },
                vec![],
            )
        }
        Message::Op(name, depth) => {
            let (Ok(name), Ok(body)) = (CString::new(name), CString::new(data)) else {
                return fail;
            };
            let mut out = std::ptr::null_mut();
            let code = DEPENDENT_DEPTH.with(|d| {
                let old = d.replace(depth);
                let code = unsafe { host_op(user, name.as_ptr(), body.as_ptr(), &mut out) };
                d.set(old);
                code
            });
            let bytes = if out.is_null() {
                vec![]
            } else {
                unsafe { CString::from_raw(out) }.into_bytes()
            };
            (code, bytes)
        }
        _ => fail,
    }
}

pub(crate) fn run_worker() {
    if std::env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new(ARG)) {
        return;
    }
    let Some(path) = std::env::args_os().nth(2) else {
        std::process::exit(1)
    };
    if let Err(error) = native::run(Path::new(&path)) {
        eprintln!("Plugin worker failed: {error}");
        std::process::exit(1);
    }
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callback_limits_release_capacity_after_completion() {
        let budget = Arc::new(Mutex::new(CallbackBudget::default()));
        let tasks: Vec<_> = (0..128)
            .map(|_| CallbackPermit::acquire(&budget, 0).unwrap())
            .collect();
        assert!(CallbackPermit::acquire(&budget, 0).is_none());
        drop(tasks);
        let first = CallbackPermit::acquire(&budget, MAX_BYTES).unwrap();
        let _second = CallbackPermit::acquire(&budget, MAX_BYTES).unwrap();
        assert!(CallbackPermit::acquire(&budget, 1).is_none());
        drop(first);
        assert!(CallbackPermit::acquire(&budget, MAX_BYTES).is_some());
    }

    #[test]
    fn binary_payloads_do_not_change_frame_boundaries() {
        let mut bytes = Vec::new();
        Frame(42, Message::Stream(9, 0), vec![255, 0, 10])
            .write(&mut bytes)
            .unwrap();
        Frame(43, Message::Stop, vec![]).write(&mut bytes).unwrap();
        let mut input = bytes.as_slice();
        let Frame(42, Message::Stream(9, 0), payload) = Frame::read(&mut input).unwrap() else {
            panic!()
        };
        assert_eq!(payload, [255, 0, 10]);
        assert!(matches!(
            Frame::read(&mut input),
            Ok(Frame(43, Message::Stop, _))
        ));
    }

    #[test]
    fn invalid_lengths_are_rejected_before_allocation() {
        let mut bytes = [0; 8];
        bytes[4..].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(
            matches!(Frame::read(&mut &bytes[..]),Err(e) if e.kind()==io::ErrorKind::InvalidData)
        );
    }
}

#[cfg(test)]
mod retirement_tests {
    use super::*;

    #[test]
    fn timeout_is_reported_separately_and_late_completion_releases_the_worker() {
        let peer = Peer::new(io::sink()).unwrap();
        assert_eq!(
            peer.call_timeout("demo.save", "{}", Duration::ZERO)
                .unwrap_err()["code"],
            "timeout"
        );
        assert!(!peer.retire_if_idle());
        peer.resolve(1, (0, vec![]));
        assert!(peer.retire_if_idle());
        assert_eq!(
            peer.call("demo.save", "{}").unwrap_err()["code"],
            "worker_exited"
        );
    }

    #[test]
    fn full_queue_rejects_immediately_without_leaving_a_pending_call() {
        let (tx, _rx) = mpsc::sync_channel(0);
        let peer = Peer {
            next: AtomicU64::new(1),
            pending: Mutex::new(Some(HashMap::new())),
            tx,
        };
        assert!(!peer.acknowledge(1, 1));
        assert_eq!(
            peer.call("demo.save", "{}").unwrap_err()["code"],
            "queue_full"
        );
        assert!(peer.retire_if_idle());
    }

    #[test]
    fn outstanding_calls_prevent_retirement_and_retired_peers_reject_new_calls() {
        let peer = Peer::new(io::sink()).unwrap();
        let (tx, rx) = mpsc::channel();
        peer.pending.lock().unwrap().as_mut().unwrap().insert(1, tx);
        assert!(!peer.retire_if_idle());
        peer.resolve(1, (0, vec![]));
        assert_eq!(rx.recv().unwrap().0, 0);
        assert!(peer.retire_if_idle());
        assert!(!peer.connected());
        assert!(
            peer.request(Message::DataDir, vec![], Duration::ZERO)
                .is_err()
        );
    }
}
