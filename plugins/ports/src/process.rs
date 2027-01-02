use crate::{
    PortsError,
    sockets::{self, Socket},
};
use serde_json::{Value, json};
#[cfg(unix)]
use std::process::Command;

fn stale() -> PortsError {
    PortsError::new("stale")
}
fn denied() -> PortsError {
    PortsError::new("denied")
}

#[cfg(target_os = "macos")]
fn identity(pid: u32) -> Result<String, PortsError> {
    let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
    // Only read the kernel struct after a full-sized response.
    let n = unsafe {
        libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if n != size {
        return Err(denied());
    }
    let info = unsafe { info.assume_init() };
    Ok(format!(
        "{}:{}",
        info.pbi_start_tvsec, info.pbi_start_tvusec
    ))
}
#[cfg(target_os = "linux")]
fn identity(pid: u32) -> Result<String, PortsError> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).map_err(|_| denied())?;
    stat.rsplit_once(')')
        .and_then(|(_, tail)| tail.split_whitespace().nth(19))
        .map(str::to_owned)
        .ok_or_else(stale)
}
#[cfg(unix)]
fn ps_info(pid: u32) -> Result<Value, PortsError> {
    let ps = sockets::output(Command::new("/bin/ps").args([
        "-ww",
        "-p",
        &pid.to_string(),
        "-o",
        "pcpu=,rss=,etime=,command=",
    ]))?;
    let mut rest = ps.trim();
    let mut take = || {
        let (head, tail) = rest.split_once(char::is_whitespace).ok_or_else(denied)?;
        rest = tail.trim_start();
        Ok::<_, PortsError>(head)
    };
    let cpu = take()?.parse::<f64>().ok();
    let rss = take()?.parse::<u64>().ok();
    let elapsed = take()?;
    Ok(json!({"cpu":cpu,"rss":rss,"elapsed":elapsed,"command":rest}))
}

// Keep available metrics when macOS restricts command-line access.
#[cfg(target_os = "macos")]
fn task_metrics(pid: u32, stamp: &str) -> Result<Value, PortsError> {
    let mut info = std::mem::MaybeUninit::<libc::proc_taskinfo>::uninit();
    let size = std::mem::size_of::<libc::proc_taskinfo>() as i32;
    let n = unsafe {
        libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDTASKINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if n != size {
        return Err(denied());
    }
    let info = unsafe { info.assume_init() };
    let start = stamp
        .split_once(':')
        .and_then(|(secs, _)| secs.parse::<u64>().ok())
        .ok_or_else(stale)?;
    let uptime = std::time::UNIX_EPOCH
        .elapsed()
        .map_err(|_| denied())?
        .as_secs()
        .saturating_sub(start);
    let elapsed = format!(
        "{:02}:{:02}:{:02}",
        uptime / 3600,
        uptime / 60 % 60,
        uptime % 60
    );
    Ok(json!({"cpu":null,"command":null,"rss":info.pti_resident_size/1024,"elapsed":elapsed}))
}

#[cfg(unix)]
fn info(pid: u32) -> Result<Value, PortsError> {
    let stamp = identity(pid)?;
    #[cfg(target_os = "macos")]
    let mut result = ps_info(pid).or_else(|_| task_metrics(pid, &stamp))?;
    #[cfg(target_os = "linux")]
    let mut result = ps_info(pid)?;
    #[cfg(target_os = "macos")]
    let cwd = sockets::output(Command::new("/usr/sbin/lsof").args([
        "-a",
        "-p",
        &pid.to_string(),
        "-d",
        "cwd",
        "-Fn",
    ]))
    .ok()
    .and_then(|s| {
        s.lines()
            .find_map(|s| s.strip_prefix('n').map(str::to_owned))
    });
    #[cfg(target_os = "linux")]
    let cwd = std::fs::read_link(format!("/proc/{pid}/cwd")).ok();
    if identity(pid)? != stamp {
        return Err(stale());
    }
    result["stamp"] = json!(stamp);
    result["cwd"] = json!(cwd);
    Ok(result)
}

#[cfg(windows)]
fn info(pid: u32) -> Result<Value, PortsError> {
    let script = format!(
        r#"
 $p=Get-Process -Id {pid}; $t=$p.StartTime; $w=Get-CimInstance Win32_Process -Filter 'ProcessId={pid}'
 $cpu=$p.TotalProcessorTime.TotalMilliseconds; $clock=[Diagnostics.Stopwatch]::StartNew()
 Start-Sleep -Milliseconds 180; $p.Refresh()
 if($p.HasExited){{throw 'gone'}}
 @{{stamp=[string]$t.Ticks;cpu=[Math]::Round(($p.TotalProcessorTime.TotalMilliseconds-$cpu)*100/$clock.Elapsed.TotalMilliseconds,1);rss=[int64]($p.WorkingSet64/1024);elapsed=((Get-Date)-$t).ToString('d\.hh\:mm\:ss');command=$w.CommandLine;cwd=$null}}|ConvertTo-Json -Compress
 "#
    );
    serde_json::from_str(
        sockets::powershell(&script)?
            .trim_start_matches('\u{feff}')
            .trim(),
    )
    .map_err(|_| denied())
}
fn verify(row: &Socket) -> Result<(), PortsError> {
    if row.pid == 0 || row.pid > i32::MAX as u32 {
        return Err(denied());
    }
    if !sockets::list()?.contains(row) {
        return Err(stale());
    }
    Ok(())
}
fn protected_pid(pid: u32) -> bool {
    pid == std::process::id()
        || std::env::var("PIXO_HOST_PID").ok().and_then(|v| v.parse().ok()) == Some(pid)
}

pub fn detail(row: &Socket) -> Result<Value, PortsError> {
    verify(row)?;
    let mut v = info(row.pid)?;
    v["canStop"] = json!(row.pid > 4 && !protected_pid(row.pid));
    Ok(v)
}
pub fn stop(row: &Socket, stamp: &str, force: bool) -> Result<Value, PortsError> {
    let pid = row.pid;
    if pid <= 4 || protected_pid(pid) {
        return Err(denied());
    }
    verify(row)?;
    #[cfg(unix)]
    signal_process(pid, stamp, force)?;
    #[cfg(windows)]
    {
        let ticks = stamp.parse::<i64>().map_err(|_| stale())?;
        let action = if force {
            "$p.Kill()"
        } else {
            "if(!$p.CloseMainWindow()){throw 'unsupported'}"
        };
        sockets::powershell(&format!(
            "$p=Get-Process -Id {pid}; $null=$p.Handle; if($p.StartTime.Ticks -ne {ticks}){{throw 'changed'}}; {action}"
        ))?;
    }
    Ok(json!({}))
}
#[cfg(unix)]
fn signal_process(pid: u32, stamp: &str, force: bool) -> Result<(), PortsError> {
    // Never allow a process group or the host itself as the signal target.
    if pid <= 4 || pid > i32::MAX as u32 || protected_pid(pid) {
        return Err(denied());
    }
    if identity(pid)? != stamp {
        return Err(stale());
    }
    let signal = if force { libc::SIGKILL } else { libc::SIGTERM };
    if unsafe { libc::kill(pid as i32, signal) } != 0 {
        return Err(denied());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn signal_only_the_original_child() {
        use std::os::unix::process::ExitStatusExt;
        for force in [false, true] {
            let mut child = std::process::Command::new("/bin/sleep")
                .arg("5")
                .spawn()
                .unwrap();
            let pid = child.id();
            let stamp = super::identity(pid).unwrap();
            assert_eq!(
                super::signal_process(pid, "stale", force).unwrap_err().code,
                "stale"
            );
            assert!(child.try_wait().unwrap().is_none());
            super::signal_process(pid, &stamp, force).unwrap();
            assert_eq!(
                child.wait().unwrap().signal(),
                Some(if force { libc::SIGKILL } else { libc::SIGTERM })
            );
        }
    }

    #[test]
    fn protected_ids() {
        for pid in [0, 1, 4, std::process::id(), u32::MAX] {
            let row = super::Socket {
                pid,
                name: String::new(),
                port: 80,
                protocol: "TCP".into(),
                address: "*".into(),
                v6: false,
            };
            assert!(super::stop(&row, "", true).is_err());
        }
    }
}
