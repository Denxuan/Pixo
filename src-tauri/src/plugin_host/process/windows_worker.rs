// Each restricted generation gets a fresh AppContainer identity. The parent
// owns its job, so a host crash also stops the worker.
use std::{
    fs::{self, File},
    io::{self, Write},
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::Path,
};
use windows::{
    Win32::{
        Foundation::*,
        Security::{Authorization::*, Isolation::*, *},
        Storage::FileSystem::{FILE_GENERIC_EXECUTE, FILE_GENERIC_READ},
        System::{
            JobObjects::*, Pipes::CreatePipe, SystemInformation::GetWindowsDirectoryW,
            Threading::*, WindowsProgramming::PROCESS_CREATION_CHILD_PROCESS_RESTRICTED,
        },
    },
    core::{BOOL, GUID, HSTRING, PCWSTR, PWSTR},
};

struct Profile(HSTRING);
impl Drop for Profile {
    fn drop(&mut self) {
        if let Err(error) = unsafe { DeleteAppContainerProfile(&self.0) } {
            eprintln!("Cannot remove worker AppContainer profile: {error}");
        }
    }
}

struct Sid(PSID);
impl Drop for Sid {
    fn drop(&mut self) {
        unsafe {
            FreeSid(self.0);
        }
    }
}

struct Local(HLOCAL);
impl Drop for Local {
    fn drop(&mut self) {
        unsafe {
            LocalFree(Some(self.0));
        }
    }
}

// Only called on newly created staging objects. Preserve existing entries
// and never propagate the grant to other files in the plugin directory.
fn grant_read(path: &Path, sid: PSID) -> io::Result<()> {
    let name = HSTRING::from(path.as_os_str());
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    let mut old = std::ptr::null_mut();
    let mut acl = std::ptr::null_mut();
    let entry = EXPLICIT_ACCESS_W {
        grfAccessPermissions: (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE).0,
        grfAccessMode: GRANT_ACCESS,
        Trustee: TRUSTEE_W {
            TrusteeForm: TRUSTEE_IS_SID,
            ptstrName: PWSTR(sid.0.cast()),
            ..Default::default()
        },
        ..Default::default()
    };
    unsafe {
        GetNamedSecurityInfoW(
            &name,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(&mut old),
            None,
            &mut descriptor,
        )
        .ok()?;
        let _descriptor = Local(HLOCAL(descriptor.0));
        if old.is_null() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        SetEntriesInAclW(Some(&[entry]), Some(old), &mut acl).ok()?;
        let _acl = Local(HLOCAL(acl.cast()));
        SetNamedSecurityInfoW(
            &name,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(acl),
            None,
        )
        .ok()?;
    }
    Ok(())
}

pub(super) struct Process {
    handle: OwnedHandle,
    _job: OwnedHandle,
    _profile: Profile,
}

fn raw(file: &impl AsRawHandle) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

impl Process {
    pub(super) fn kill(&self) -> io::Result<()> {
        unsafe {
            TerminateProcess(raw(&self.handle), 1)?;
        }
        Ok(())
    }
    pub(super) fn reap(&self) {
        unsafe {
            if WaitForSingleObject(raw(&self.handle), 0) != WAIT_OBJECT_0 {
                let _ = self.kill();
                if WaitForSingleObject(raw(&self.handle), 5000) != WAIT_OBJECT_0 {
                    eprintln!("Windows worker did not exit in time");
                }
            }
        }
    }
}

pub(super) fn verify() -> io::Result<()> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let _owner = OwnedHandle::from_raw_handle(token.0);
        let mut container = 0u32;
        let mut len = 0;
        GetTokenInformation(
            token,
            TokenIsAppContainer,
            Some((&raw mut container).cast()),
            4,
            &mut len,
        )?;
        let mut joined = BOOL::default();
        IsProcessInJob(GetCurrentProcess(), None, &mut joined)?;
        if container == 0 || !joined.as_bool() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(())
}

fn pipe() -> io::Result<(File, File)> {
    unsafe {
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        CreatePipe(&mut read, &mut write, None, 0)?;
        Ok((
            File::from_raw_handle(read.0),
            File::from_raw_handle(write.0),
        ))
    }
}

struct Attributes(LPPROC_THREAD_ATTRIBUTE_LIST);
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe {
            DeleteProcThreadAttributeList(self.0);
        }
    }
}

pub(super) fn spawn(path: &Path, bytes: &[u8]) -> io::Result<(Process, File, File)> {
    stage_and_launch(path, bytes, super::ARG)
}

fn stage_and_launch(
    path: &Path,
    bytes: &[u8],
    argument: &str,
) -> io::Result<(Process, File, File)> {
    let dir = path
        .parent()
        .ok_or(io::ErrorKind::InvalidInput)?
        .join(format!("isolated-{:?}", GUID::new()?));
    fs::create_dir(&dir)?;
    let dir = dir.canonicalize()?;
    let exe = dir.join("worker.exe");
    let dll = dir.join("plugin.dll");
    io::copy(
        &mut File::open(std::env::current_exe()?)?,
        &mut File::create_new(&exe)?,
    )?;
    File::create_new(&dll)?.write_all(bytes)?;
    launch(&dir, &exe, &dll, argument)
}

fn launch(dir: &Path, exe: &Path, dll: &Path, argument: &str) -> io::Result<(Process, File, File)> {
    let name = HSTRING::from(format!("Pixo.Worker.{:?}", GUID::new()?));
    let sid = Sid(
        unsafe { CreateAppContainerProfile(&name, &name, &name, None) }
            .map_err(|e| io::Error::other(format!("CreateAppContainerProfile: {e}")))?,
    );
    let profile = Profile(name);
    for path in [dir, exe, dll] {
        grant_read(path, sid.0).map_err(|e| io::Error::other(format!("grant read access: {e}")))?;
    }
    let (stdin, input) = pipe()?;
    let (output, stdout) = pipe()?;
    #[cfg(test)]
    let stderr = stdout.try_clone()?;
    #[cfg(not(test))]
    let stderr = File::options().write(true).open("NUL")?;
    let inherited = [raw(&stdin), raw(&stdout), raw(&stderr)];
    let mut root = [0u16; 32768];
    let len = unsafe { GetWindowsDirectoryW(Some(&mut root)) } as usize;
    if len == 0 || len >= root.len() {
        return Err(io::Error::last_os_error());
    }
    // AppContainer startup uses profile paths to redirect per-user storage.
    // Pass only standard directory variables, never PATH or host credentials.
    let mut env = Vec::new();
    let directory = |env: &mut Vec<u16>, key: &str| {
        if let Some(path) = std::env::var_os(key) {
            env.extend(key.encode_utf16());
            env.push(b'=' as u16);
            env.extend(path.encode_wide());
            env.push(0);
        }
    };
    for key in ["APPDATA", "LOCALAPPDATA"] {
        directory(&mut env, key);
    }
    env.extend("PIXO_RESTRICTED=1\0".encode_utf16());
    directory(&mut env, "SystemDrive");
    env.extend("SystemRoot=".encode_utf16());
    env.extend_from_slice(&root[..len]);
    env.push(0);
    for key in ["TEMP", "TMP", "USERPROFILE", "windir"] {
        directory(&mut env, key);
    }
    env.push(0);
    let exe = HSTRING::from(exe.as_os_str());
    let dir = HSTRING::from(dir.as_os_str());
    let mut cmd = vec![34u16];
    cmd.extend_from_slice(&exe);
    cmd.extend(format!("\" {argument} \"").encode_utf16());
    cmd.extend_from_slice(&HSTRING::from(dll.as_os_str()));
    cmd.extend([34, 0]);

    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        let owner = OwnedHandle::from_raw_handle(job.0);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            size_of_val(&limits) as u32,
        )?;
        for h in inherited {
            SetHandleInformation(h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT)?;
        }

        // Attribute values and aligned backing storage must outlive the list.
        let caps = SECURITY_CAPABILITIES {
            AppContainerSid: sid.0,
            ..Default::default()
        };
        let policy = PROCESS_CREATION_CHILD_PROCESS_RESTRICTED;
        let mut size = 0;
        let _ = InitializeProcThreadAttributeList(None, 4, None, &mut size);
        if size == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut storage = vec![0usize; size.div_ceil(size_of::<usize>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());
        InitializeProcThreadAttributeList(Some(list), 4, None, &mut size)?;
        let _attrs = Attributes(list);
        // Keep each concrete ABI size (including the whole handle array).
        unsafe fn attribute<T>(
            list: LPPROC_THREAD_ATTRIBUTE_LIST,
            key: u32,
            value: &T,
        ) -> io::Result<()> {
            unsafe {
                UpdateProcThreadAttribute(
                    list,
                    0,
                    key as usize,
                    Some(std::ptr::from_ref(value).cast()),
                    size_of_val(value),
                    None,
                    None,
                )?;
            }
            Ok(())
        }
        attribute(list, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &caps)?;
        attribute(list, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, &policy)?;
        attribute(list, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job)?;
        attribute(list, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &inherited)?;
        let startup = STARTUPINFOEXW {
            StartupInfo: STARTUPINFOW {
                cb: size_of::<STARTUPINFOEXW>() as u32,
                dwFlags: STARTF_USESTDHANDLES,
                hStdInput: inherited[0],
                hStdOutput: inherited[1],
                hStdError: inherited[2],
                ..Default::default()
            },
            lpAttributeList: list,
        };
        let mut pi = PROCESS_INFORMATION::default();
        CreateProcessW(
            &exe,
            Some(PWSTR(cmd.as_mut_ptr())),
            None,
            None,
            true,
            EXTENDED_STARTUPINFO_PRESENT | DETACHED_PROCESS | CREATE_UNICODE_ENVIRONMENT,
            Some(env.as_ptr().cast()),
            &dir,
            &startup.StartupInfo,
            &mut pi,
        )
        .map_err(|e| io::Error::other(format!("CreateProcessW: {e}")))?;
        let _thread = OwnedHandle::from_raw_handle(pi.hThread.0);
        Ok((
            Process {
                handle: OwnedHandle::from_raw_handle(pi.hProcess.0),
                _job: owner,
                _profile: profile,
            },
            output,
            input,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    #[ignore = "launched by appcontainer_isolation"]
    fn restricted_probe() {
        verify().unwrap();
        assert!(std::env::var_os("PATH").is_none());
        let dir = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .to_owned();
        assert_eq!(fs::read(dir.join("plugin.dll")).unwrap(), b"verified");
        assert!(fs::write(dir.join("plugin.dll"), b"changed").is_err());
        assert!(File::open(dir.parent().unwrap().join("private.txt")).is_err());
        assert!(
            std::process::Command::new(std::env::current_exe().unwrap())
                .arg("--help")
                .status()
                .is_err()
        );
        let (mut input, mut output) = super::super::pipes::take().unwrap();
        let mut port = [0; 2];
        input.read_exact(&mut port).unwrap();
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], u16::from_le_bytes(port)));
        assert!(
            std::net::TcpStream::connect_timeout(&address, std::time::Duration::from_secs(2))
                .is_err()
        );
        output.write_all(b"sandbox-probe-complete").unwrap();
    }

    #[test]
    fn appcontainer_isolation() {
        let root = std::env::temp_dir().join(format!("Pixo 沙箱 {:?}", GUID::new().unwrap()));
        fs::create_dir(&root).unwrap();
        let private = root.join("private.txt");
        fs::write(&private, b"existing data").unwrap();
        // --skip consumes the trailing DLL path supplied by the real launcher.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let (child, mut output, mut input) = stage_and_launch(
            &root.join("source.dll"),
            b"verified",
            "--ignored --nocapture windows_worker::tests::restricted_probe --skip",
        )
        .unwrap();
        input
            .write_all(&listener.local_addr().unwrap().port().to_le_bytes())
            .unwrap();
        drop(input);
        let status = unsafe { WaitForSingleObject(raw(&child.handle), 30000) };
        child.reap();
        let mut exit_code = 0;
        unsafe { GetExitCodeProcess(raw(&child.handle), &mut exit_code).unwrap() };
        drop(child);
        let mut log = String::new();
        output.read_to_string(&mut log).unwrap();
        assert_eq!(fs::read(private).unwrap(), b"existing data");
        fs::remove_dir_all(root).unwrap();
        assert_eq!(status, WAIT_OBJECT_0);
        assert_eq!(exit_code, 0, "AppContainer exit {exit_code:#x}: {log}");
        assert!(
            log.contains("sandbox-probe-complete"),
            "Missing worker reply: {log}"
        );
    }
}
