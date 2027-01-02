// Restricted packages are pure computation workers. No fallback to a
// regular worker when the required platform isolation is unavailable.
use super::*;

pub(crate) fn supported() -> bool {
    cfg!(any(windows, target_os = "macos"))
        || (cfg!(target_os = "linux") && Path::new("/usr/bin/bwrap").is_file())
}

pub(super) fn library(path: &Path, restricted: bool) -> &Path {
    if restricted && cfg!(target_os = "linux") {
        Path::new("/plugin.so")
    } else {
        path
    }
}

pub(super) fn command(_path: &Path, restricted: bool) -> Result<Command, String> {
    let exe = std::env::current_exe().map_err(|_| "load")?;
    if !restricted {
        return Ok(Command::new(exe));
    }
    if cfg!(windows) || !supported() {
        return Err("sandbox_unavailable".into());
    }
    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = Command::new("/usr/bin/bwrap");
        c.args([
            "--unshare-all",
            "--die-with-parent",
            "--cap-drop",
            "ALL",
            "--dev",
            "/dev",
            "--proc",
            "/proc",
            "--tmpfs",
            "/tmp",
        ]);
        for path in [
            "/usr/lib",
            "/usr/lib64",
            "/lib",
            "/lib64",
            "/etc/ld.so.cache",
        ] {
            if Path::new(path).exists() {
                c.args(["--ro-bind", path, path]);
            }
        }
        c.arg("--ro-bind")
            .arg(_path)
            .arg("/plugin.so")
            .arg("--ro-bind")
            .arg(exe)
            .args(["/worker", "--chdir", "/", "--", "/worker"]);
        c
    };
    #[cfg(not(target_os = "linux"))]
    let mut cmd = Command::new(exe);
    cmd.env_clear().env("PIXO_RESTRICTED", "1").current_dir("/");
    Ok(cmd)
}

#[cfg(target_os = "macos")]
pub(super) fn confine(path: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    #[link(name = "sandbox")]
    unsafe extern "C" {
        fn sandbox_init(profile: *const c_char, flags: u64, error: *mut *mut c_char) -> i32;
        fn sandbox_free_error(error: *mut c_char);
    }
    let file = path.canonicalize()?;
    let name = file.as_os_str().as_bytes();
    if !name
        .iter()
        .all(|b| !b.is_ascii_control() && !matches!(*b, b'"' | b'\\'))
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let name = file.to_str().ok_or(io::ErrorKind::InvalidInput)?;
    let profile = CString::new(format!(
        r#"(version 1)
        (deny default)
        (allow sysctl-read)
        (allow file-read* file-map-executable
          (subpath "/System/Library") (subpath "/usr/lib") (literal "{name}"))
        (allow file-read-metadata (literal "/") (literal "/dev/null"))
        (allow file-read* file-write* (literal "/dev/null"))"#
    ))?;
    let mut error = std::ptr::null_mut();
    let result = unsafe { sandbox_init(profile.as_ptr(), 0, &mut error) };
    if !error.is_null() {
        unsafe { sandbox_free_error(error) };
    }
    if result == 0 {
        Ok(())
    } else {
        Err(io::ErrorKind::PermissionDenied.into())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn confinement_denies_unrelated_files_and_subprocesses() {
        const FLAG: &str = "PIXO_TEST_CONFINEMENT";
        if std::env::var_os(FLAG).is_some() {
            let exe = std::env::current_exe().unwrap();
            super::confine(&exe).unwrap();
            assert!(std::fs::File::open(exe).is_ok());
            assert!(std::fs::File::open("/etc/hosts").is_err());
            assert!(
                std::process::Command::new("/usr/bin/true")
                    .status()
                    .is_err()
            );
            assert!(std::net::TcpListener::bind("127.0.0.1:0").is_err());
            return;
        }
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .env(FLAG, "1")
            .args([
                "confinement_denies_unrelated_files_and_subprocesses",
                "--nocapture",
            ])
            .status()
            .unwrap();
        assert!(status.success());
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_tests {
    use super::*;

    #[test]
    #[ignore = "requires bubblewrap and user namespaces"]
    fn restricted_linux_worker() {
        if std::env::var_os("PIXO_RESTRICTED").is_some() {
            assert_eq!(fs::read("/plugin.so").unwrap(), b"isolated");
            assert!(fs::write("/plugin.so", b"changed").is_err());
            assert!(fs::read("/etc/passwd").is_err());
            assert!(std::env::var_os("PIXO_HOST_SECRET").is_none());
            println!("network={}", fs::read_link("/proc/self/ns/net").unwrap().display());
            return;
        }
        let path = std::env::temp_dir().join(super::super::super::fixture_id());
        let mut file = fs::File::create_new(&path).unwrap();
        file.write_all(b"isolated").unwrap();
        drop(file);
        let result = command(&path, true).unwrap()
            .args(["--ignored", "--nocapture", "restricted_linux_worker"])
            .output();
        fs::remove_file(path).unwrap();
        let output = result.unwrap();
        assert!(output.status.success(), "{output:?}");
        let log = String::from_utf8(output.stdout).unwrap();
        let network = fs::read_link("/proc/self/ns/net").unwrap();
        assert!(log.contains("network=net:["), "{log}");
        assert!(!log.contains(&format!("network={}", network.display())));
    }
}
