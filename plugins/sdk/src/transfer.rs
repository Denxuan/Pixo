use super::*;
use std::io::{Read, Write};
use std::process::ChildStdin;
use std::time::Instant;
type Input = std::sync::Arc<Mutex<ChildStdin>>;
static STATE: Mutex<Option<Transfer>> = Mutex::new(None);
struct Transfer {
    input: Input,
    meter: Meter,
    cancelled: bool,
}
#[derive(Default)]
struct Meter {
    last: Option<(Instant, u64)>,
    speed: u64,
    percent: Option<u64>,
}
pub struct Session(Input);
impl Session {
    pub fn start(input: ChildStdin) -> Self {
        let input = std::sync::Arc::new(Mutex::new(input));
        *STATE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Transfer {
            input: input.clone(),
            meter: Meter::default(),
            cancelled: false,
        });
        Self(input)
    }
    pub fn cancelled(&self) -> bool {
        STATE
            .lock()
            .ok()
            .is_some_and(|s| s.as_ref().is_some_and(|t| t.cancelled))
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        STATE.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
}
impl Write for &Session {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).write(b)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).flush()
    }
}
pub fn status(cancel: bool) -> Result<Value> {
    let mut guard = STATE.lock().map_err(|_| "failed")?;
    let Some(t) = guard.as_mut() else {
        return Ok(Value::Null);
    };
    let Some((time, bytes)) = t.meter.last else {
        return Ok(Value::Null);
    };
    if cancel && !t.cancelled && t.meter.percent != Some(100) {
        // Ask the MCP server to cancel request 3 so the installer can unwind normally.
        let mut input = t.input.lock().map_err(|_| "failed")?;
        writeln!(input,"{}",json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3,"reason":"user"}})).and_then(|_|input.flush()).map_err(|_|"operation")?;
        t.cancelled = true;
    }
    Ok(
        json!({"bytes":bytes,"speed":if time.elapsed().as_secs()>3{0}else{t.meter.speed},"percent":t.meter.percent,"cancelled":t.cancelled}),
    )
}
fn parse(line: &str) -> Option<(Option<u64>, u64)> {
    let (_, v) = line.strip_prefix("Downloading ")?.split_once(": ")?;
    let (pct, amount) = if let Some((n, amount)) = v.split_once("% (") {
        (Some(n.trim().parse::<u64>().ok()?.min(100)), amount)
    } else {
        (None, v)
    };
    let mut parts = amount.split_whitespace();
    let n = parts.next()?.parse::<f64>().ok()?;
    let unit = parts.next()?;
    let power = ["B", "KB", "MB", "GB", "TB"]
        .iter()
        .position(|u| *u == unit)?;
    Some((pct, (n * 1024f64.powi(power as i32)) as u64))
}
fn update(line: &[u8]) {
    let Ok(mut guard) = STATE.lock() else { return };
    let Some(t) = guard.as_mut() else { return };
    record(&mut t.meter, line, Instant::now());
}
fn record(t: &mut Meter, line: &[u8], now: Instant) {
    let Ok(line) = std::str::from_utf8(line) else {
        return;
    };
    if line.starts_with("Verifying ") || line.starts_with("Download interrupted") {
        t.last = None;
        return;
    }
    let Some((pct, bytes)) = parse(line) else {
        return;
    };

    if let Some((then, prev)) = t.last {
        if bytes == prev && pct == t.percent {
            return;
        }
        let secs = now.duration_since(then).as_secs_f64();
        if secs < 0.35 && pct != Some(100) {
            return;
        }
        t.speed = (bytes.saturating_sub(prev) as f64 / secs) as u64;
    }
    t.percent = pct;
    t.last = Some((now, bytes));
}
pub fn observe(mut reader: impl Read) {
    let mut buf = [0; 4096];
    let mut line = Vec::new();
    while let Ok(n) = reader.read(&mut buf) {
        if n == 0 {
            break;
        }
        for &byte in &buf[..n] {
            if matches!(byte, b'\r' | b'\n') {
                update(&line);
                line.clear()
            } else if line.len() < 512 {
                line.push(byte)
            }
        }
        if line.ends_with(b")") || line.ends_with(b"B") {
            update(&line)
        }
    }
}
#[test]
fn parse_progress() {
    assert_eq!(
        parse("Downloading nodejs 22:  25% (1.5 MB / 6.0 MB)"),
        Some((Some(25), 1572864))
    );
    assert_eq!(parse("Downloading go 1: 100 KB"), Some((None, 102400)));
    assert!(parse("secret path").is_none());
}

#[test]
fn duplicate_sample_does_not_reset_rate() {
    let mut meter = Meter::default();
    let start = Instant::now();
    let first = b"Downloading go 1: 20% (1.0 MB / 5.0 MB)";
    record(&mut meter, first, start);
    let later = start + std::time::Duration::from_millis(500);
    record(&mut meter, first, later);
    record(
        &mut meter,
        b"Downloading go 1: 40% (2.0 MB / 5.0 MB)",
        later,
    );
    assert_eq!(meter.speed, 2097152);
    assert_eq!(meter.percent, Some(40));
    record(&mut meter, b"Verifying sha256 checksum", later);
    assert!(meter.last.is_none());
}
