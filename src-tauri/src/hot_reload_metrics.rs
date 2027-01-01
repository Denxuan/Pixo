use serde_json::{json, Value};
use std::io;

#[cfg(target_os = "macos")]
pub fn sample() -> io::Result<Value> {
    use libc::*;
    unsafe extern "C" {
        fn _dyld_image_count() -> u32;
    }
    unsafe {
        let mut info: proc_taskinfo = std::mem::zeroed();
        let size = size_of::<proc_taskinfo>() as i32;
        if proc_pidinfo(
            getpid(),
            PROC_PIDTASKINFO,
            0,
            (&mut info as *mut proc_taskinfo).cast(),
            size,
        ) != size
        {
            return Err(io::Error::last_os_error());
        }
        let mut stats: malloc_statistics_t = std::mem::zeroed();
        malloc_zone_statistics(std::ptr::null_mut(), &mut stats);
        let mut files = vec![0u64; 4096];
        let bytes = proc_pidinfo(
            getpid(),
            PROC_PIDLISTFDS,
            0,
            files.as_mut_ptr().cast(),
            (files.len() * 8) as i32,
        );
        if bytes <= 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(json!({
            "images": _dyld_image_count(),
            "nativeHeap": stats.size_in_use,
            "rss": info.pti_resident_size,
            "threads": info.pti_threadnum,
            "handles": bytes / PROC_PIDLISTFD_SIZE
        }))
    }
}

#[cfg(target_os = "linux")]
pub fn sample() -> io::Result<Value> {
    let status = std::fs::read_to_string("/proc/self/status")?;
    let field = |name: &str| {
        status
            .lines()
            .find_map(|line| line.strip_prefix(name))
            .and_then(|s| s.split_whitespace().next()?.parse::<u64>().ok())
            .ok_or_else(|| io::Error::other(name.to_owned()))
    };
    Ok(
        json!({"rss":field("VmRSS:")?*1024,"threads":field("Threads:")?,"handles":std::fs::read_dir("/proc/self/fd")?.count()}),
    )
}

#[cfg(windows)]
pub fn sample() -> io::Result<Value> {
    let output = std::process::Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",
        &format!("$p=Get-Process -Id {}; @{{rss=$p.WorkingSet64;threads=$p.Threads.Count;handles=$p.HandleCount}} | ConvertTo-Json -Compress", std::process::id())]).output()?;
    Ok(serde_json::from_slice(&output.stdout)?)
}
