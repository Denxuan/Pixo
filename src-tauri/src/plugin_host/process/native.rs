use super::*;

fn request(user: *mut c_void, msg: Message, body: Vec<u8>) -> Reply {
    let peer = unsafe { &*user.cast::<Peer>() };
    peer.request(msg, body, Duration::from_secs(300))
        .unwrap_or((1, vec![]))
}

unsafe fn text(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .ok()
        .map(str::to_owned)
}

unsafe extern "C" fn emit(user: *mut c_void, name: *const c_char, payload: *const c_char) -> i32 {
    let Some(name) = (unsafe { text(name) }) else {
        return 1;
    };
    let data = unsafe { text(payload) }.unwrap_or_default();
    request(user, Message::Emit(name), data.into_bytes()).0
}

unsafe extern "C" fn data_dir(user: *mut c_void, buf: *mut u8, len: usize) -> isize {
    let (code, bytes) = request(user, Message::DataDir, vec![]);
    if code != 0 {
        return -1;
    }
    if !buf.is_null() && len >= bytes.len() {
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, bytes.len()) };
    }
    bytes.len() as isize
}

unsafe extern "C" fn op(
    user: *mut c_void,
    name: *const c_char,
    payload: *const c_char,
    out: *mut *mut c_char,
) -> i32 {
    if out.is_null() {
        return 1;
    }
    unsafe { *out = std::ptr::null_mut() };
    let Some(name) = (unsafe { text(name) }) else {
        return 1;
    };
    let body = unsafe { text(payload) }.unwrap_or_default();
    let (code, data) = request(
        user,
        Message::Op(name, DEPENDENT_DEPTH.with(Cell::get)),
        body.into_bytes(),
    );
    if !data.is_empty() {
        let Ok(value) = CString::new(data) else {
            return 1;
        };
        unsafe { *out = value.into_raw() };
    }
    code
}

unsafe extern "C" fn stream(
    user: *mut c_void,
    id: u64,
    kind: u8,
    data: *const u8,
    len: usize,
) -> i32 {
    if len > MAX_BYTES || (len > 0 && data.is_null()) {
        return 1;
    }
    let bytes = if len == 0 {
        vec![]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }.to_vec()
    };
    request(user, Message::Stream(id, kind), bytes).0
}

pub(super) fn run(path: &Path) -> io::Result<()> {
    #[cfg(windows)]
    let _job = if std::env::var_os("PIXO_RESTRICTED").is_some() {
        windows_worker::verify()?;
        None
    } else {
        Some(tree::join_job()?)
    };
    let path = path.canonicalize()?;
    let (input, output) = pipes::take()?;
    let mut input = BufReader::new(input);
    let Frame(start_id, Message::Start(require_stop), _) = Frame::read(&mut input)? else {
        return Err(io::ErrorKind::InvalidInput.into());
    };
    #[cfg(target_os = "macos")]
    if std::env::var_os("PIXO_RESTRICTED").is_some() {
        sandbox::confine(&path)?;
    }
    let peer = Peer::new(output)?;
    // The process owns the image and callback table for its entire lifetime.
    // Never dlclose code while a plugin background thread might still run.
    let library = unsafe { libloading::Library::new(path) }.map_err(io::Error::other)?;
    let (start, call, free, stop) =
        unsafe { plugin_symbols(&library) }.map_err(io::Error::other)?;
    std::mem::forget(library);
    let fns = Box::leak(Box::new(HostFns {
        size: std::mem::size_of::<HostFns>(),
        api: pixo_plugin_abi::API_VERSION,
        user: Arc::into_raw(peer.clone()).cast_mut().cast(),
        emit,
        data_dir,
        op,
        free: host_free,
        stream,
    }));
    let (stop_tx, stop_rx) = mpsc::channel();
    let (active, drained) = mpsc::channel::<()>();
    let reader = peer.clone();
    thread::Builder::new().spawn(move || {
        let mut calls = Some(active);
        while let Ok(Frame(id, msg, data)) = Frame::read(&mut input) {
            match msg {
                Message::Reply(code) => reader.resolve(id, (code, data)),
                Message::Stop => {
                    calls.take();
                    let _ = stop_tx.send(());
                }
                Message::Call(command, depth) => {
                    let Some(guard) = calls.clone() else {
                        reader.respond(id, (1, vec![]));
                        continue;
                    };
                    let peer = reader.clone();
                    if thread::Builder::new()
                        .spawn(move || {
                            let _guard = guard;
                            DEPENDENT_DEPTH.with(|d| d.set(depth));
                            let result = std::str::from_utf8(&data)
                                .map_err(|_| error_value("invalid_input"))
                                .and_then(|body| invoke_call(call, free, &command, body));
                            let (code, value) = match result {
                                Ok(v) => (0, v),
                                Err(e) => (1, e),
                            };
                            peer.respond(
                                id,
                                (code, serde_json::to_vec(&value).unwrap_or_default()),
                            );
                        })
                        .is_err()
                    {
                        reader.respond(id, (1, vec![]));
                    }
                }
                _ => break,
            }
        }
        // Parent disappeared, including while start/call/stop is stuck.
        #[cfg(unix)]
        if unsafe { libc::getpgrp() } == std::process::id() as i32 {
            tree::terminate_group(std::process::id());
        }
        std::process::exit(1);
    })?;
    let status = if require_stop && stop.is_none() {
        2
    } else {
        i32::from(unsafe { start(fns) } != 0)
    };
    peer.respond(start_id, (status, vec![]));
    let _ = stop_rx.recv();
    let _ = drained.recv();
    if status == 0
        && let Some(stop) = stop
    {
        unsafe { stop() };
    }
    // Wait for the parent to read any in-flight replies before process exit.
    let _ = peer.request(Message::Drained, vec![], Duration::from_secs(1));
    Ok(())
}
