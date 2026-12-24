use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const MAX_LOG_BYTES: u64 = 1_000_000;
const TAIL_BYTES: u64 = 64 * 1024;

static LOG_FILE: OnceLock<Mutex<File>> = OnceLock::new();
static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

pub fn init(app: &AppHandle) {
    let Ok(path) = log_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    rotate_if_needed(&path);
    let Ok(file) = OpenOptions::new().create(true).append(true).open(&path) else {
        return;
    };
    let _ = LOG_PATH.set(path);
    let redirected = redirect_stderr(&file);
    let _ = LOG_FILE.set(Mutex::new(file));
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        write(&format!("panic: {info}"));
        previous(info);
    }));
    write(&format!(
        "pixo {} started{}",
        app.package_info().version,
        if redirected { "" } else { " (stderr file only)" }
    ));
}

pub fn write(message: &str) {
    let Some(file) = LOG_FILE.get() else {
        eprintln!("{message}");
        return;
    };
    let Ok(mut file) = file.lock() else {
        return;
    };
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let _ = writeln!(file, "{secs} {message}");
    let _ = file.flush();
}

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("logs")
        .join("pixo.log"))
}

fn rotate_if_needed(path: &Path) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    if meta.len() <= MAX_LOG_BYTES {
        return;
    }
    let backup = path.with_extension("log.1");
    let _ = fs::remove_file(&backup);
    let _ = fs::rename(path, backup);
}

fn redirect_stderr(file: &File) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::io::AsRawFd;
        unsafe extern "C" {
            fn dup2(old: i32, new: i32) -> i32;
        }
        unsafe { dup2(file.as_raw_fd(), 2) >= 0 }
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        unsafe extern "system" {
            fn SetStdHandle(id: u32, handle: *mut std::ffi::c_void) -> i32;
        }
        const STD_ERROR_HANDLE: u32 = 0xFFFF_FFF4;
        unsafe { SetStdHandle(STD_ERROR_HANDLE, file.as_raw_handle() as *mut _) != 0 }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = file;
        false
    }
}

fn read_tail(path: &Path, max_bytes: u64) -> Result<String, String> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(_) => return Err("storage".into()),
    };
    let len = file.metadata().map_err(|_| "storage".to_string())?.len();
    let start = len.saturating_sub(max_bytes);
    file.seek(SeekFrom::Start(start))
        .map_err(|_| "storage".to_string())?;
    let mut bytes = Vec::new();
    file.take(max_bytes)
        .read_to_end(&mut bytes)
        .map_err(|_| "storage".to_string())?;
    let text = String::from_utf8_lossy(&bytes);
    if start == 0 {
        return Ok(text.into_owned());
    }
    Ok(text
        .split_once('\n')
        .map(|(_, rest)| rest.to_string())
        .unwrap_or_else(|| text.into_owned()))
}

#[tauri::command]
pub fn system_log_path(app: AppHandle) -> Result<String, String> {
    Ok(log_path(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn system_log_tail(app: AppHandle) -> Result<String, String> {
    read_tail(&log_path(&app)?, TAIL_BYTES)
}

#[tauri::command]
pub fn system_reveal_log(app: AppHandle) -> Result<(), String> {
    let path = log_path(&app)?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if !path.exists() {
        File::create(&path).map_err(|_| "storage".to_string())?;
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|_| "storage".to_string())
}

#[cfg(test)]
mod tests {
    use super::read_tail;
    use std::fs;
    use std::io::Write;

    #[test]
    fn tail_keeps_complete_lines_from_the_end() {
        let dir = std::env::temp_dir().join(format!("pixo-log-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("pixo.log");
        let mut file = fs::File::create(&path).unwrap();
        writeln!(file, "first line").unwrap();
        writeln!(file, "second line").unwrap();
        writeln!(file, "third line").unwrap();
        drop(file);
        let tail = read_tail(&path, 18).unwrap();
        assert!(!tail.contains("first line"));
        assert!(tail.contains("third line"));
        let _ = fs::remove_dir_all(dir);
    }
}
