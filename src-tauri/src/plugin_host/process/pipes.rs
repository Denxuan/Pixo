// Keep protocol bytes separate from plugin logs and subprocess stdio.
use std::{fs::File, io};

#[cfg(unix)]
pub(super) fn take() -> io::Result<(File, File)> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let duplicate = |fd| {
        let copy = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) };
        if copy < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(unsafe { File::from_raw_fd(copy) })
    };
    let input = duplicate(0)?;
    let output = duplicate(1)?;
    let null = File::open("/dev/null")?;
    if unsafe { libc::dup2(null.as_raw_fd(), 0) } < 0 || unsafe { libc::dup2(2, 1) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((input, output))
}

#[cfg(windows)]
pub(super) fn take() -> io::Result<(File, File)> {
    use std::os::windows::io::{FromRawHandle, RawHandle};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetStdHandle(kind: u32) -> RawHandle;
        fn SetStdHandle(kind: u32, handle: RawHandle) -> i32;
        fn SetHandleInformation(handle: RawHandle, mask: u32, flags: u32) -> i32;
    }
    let detach = |kind, replacement| unsafe {
        let handle = GetStdHandle(kind);
        if SetHandleInformation(handle, 1, 0) == 0 || SetStdHandle(kind, replacement) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(File::from_raw_handle(handle))
    };
    Ok((
        detach(-10i32 as u32, std::ptr::null_mut())?,
        detach(-11i32 as u32, unsafe { GetStdHandle(-12i32 as u32) })?,
    ))
}
