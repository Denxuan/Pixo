// Each worker generation owns a separate group. Never signal the desktop
// process group, or look up descendants later by executable name.
#[cfg(unix)]
pub(super) fn configure(cmd: &mut std::process::Command) {
    use std::os::unix::process::CommandExt;
    cmd.process_group(0);
}

#[cfg(unix)]
pub(super) fn terminate_group(leader: u32) {
    let Ok(group) = i32::try_from(leader) else {
        return;
    };
    if group <= 1 {
        return;
    }
    // The host calls this before reaping the leader, so the group ID
    // cannot have been recycled. ESRCH means there is nothing left.
    if unsafe { libc::killpg(group, libc::SIGKILL) } != 0 {
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() != Some(libc::ESRCH) {
            eprintln!("Cannot stop plugin process group {group}: {error}");
        }
    }
}

#[cfg(windows)]
pub(super) fn configure(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000);
}

// Join before loading any plugin code. Only the worker owns the handle,
// so even a forced exit closes the job and terminates its descendants.
#[cfg(windows)]
pub(super) fn join_job() -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use windows::Win32::System::{JobObjects::*, Threading::GetCurrentProcess};
    use windows::core::PCWSTR;
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        let owner = OwnedHandle::from_raw_handle(job.0);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        )?;
        AssignProcessToJobObject(job, GetCurrentProcess())?;
        Ok(owner)
    }
}
