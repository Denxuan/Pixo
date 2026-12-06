use std::sync::Arc;

use russh::client::{self, Msg};
use russh::{ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileType, OpenFlags, StatusCode};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpListener;
use tokio::sync::Mutex as AsyncMutex;
use tokio::sync::watch;

use super::dial::{self, Bridge, ClientHandler, DialEnv};
use super::error::SshError;
use super::model::Host;
use crate::port::JsonPort;

pub(crate) struct OpenedTunnel {
    pub port: u16,
    pub target: client::Handle<ClientHandler>,
    pub jumps: Vec<client::Handle<ClientHandler>>,
    pub listener: TcpListener,
}

pub(crate) fn valid_remote_socket(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 256
        && path.starts_with('/')
        && !path.contains(['\0', '\n', '\r'])
}

pub(crate) async fn open_tunnel(
    env: &DialEnv,
    host: &Host,
    jumps: &[Host],
    bridge: &Arc<Bridge>,
    events: &JsonPort,
) -> Result<OpenedTunnel, SshError> {
    let dialed = dial::open(env, host, jumps, bridge, events).await?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| SshError::new("unreachable"))?;
    let port = listener
        .local_addr()
        .map_err(|_| SshError::new("unreachable"))?
        .port();
    Ok(OpenedTunnel {
        port,
        target: dialed.target,
        jumps: dialed.jumps,
        listener,
    })
}

pub(crate) fn serve(
    listener: TcpListener,
    session: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    remote_socket: String,
    mut cancel: watch::Receiver<bool>,
) {
    crate::runtime::spawn(async move {
        if *cancel.borrow() {
            return;
        }
        loop {
            tokio::select! {
                changed = cancel.changed() => {
                    if changed.is_err() || *cancel.borrow() {
                        break;
                    }
                }
                accepted = listener.accept() => {
                    let Ok((socket, _)) = accepted else { continue };
                    let session = Arc::clone(&session);
                    let remote_socket = remote_socket.clone();
                    let mut stop = cancel.clone();
                    crate::runtime::spawn(async move {
                        let channel = {
                            let guard = session.lock().await;
                            let Some(handle) = guard.as_ref() else { return };
                            handle.channel_open_direct_streamlocal(&remote_socket).await.ok()
                        };
                        let Some(channel) = channel else { return };
                        let mut remote = channel.into_stream();
                        let mut local = socket;
                        tokio::select! {
                            _ = stop.changed() => {}
                            _ = tokio::io::copy_bidirectional(&mut local, &mut remote) => {}
                        }
                    });
                }
            }
        }
    });
}

pub(crate) async fn disconnect(
    handle: client::Handle<ClientHandler>,
    jumps: Vec<client::Handle<ClientHandler>>,
) {
    let _ = handle.disconnect(Disconnect::ByApplication, "", "").await;
    for jump in jumps {
        let _ = jump.disconnect(Disconnect::ByApplication, "", "").await;
    }
}

pub(crate) async fn exec_collect(
    handle: &client::Handle<ClientHandler>,
    command: &str,
) -> Result<Value, SshError> {
    let mut channel = open_command(handle, command).await?;
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut status = None;
    let mut truncated = false;
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Data { data }) => {
                if stdout.len() + data.len() > 256 * 1024 {
                    truncated = true;
                } else {
                    stdout.extend_from_slice(&data);
                }
            }
            Some(ChannelMsg::ExtendedData { data, ext: 1 }) => {
                let room = 8 * 1024usize.saturating_sub(stderr.len());
                if room > 0 {
                    stderr.extend_from_slice(&data[..room.min(data.len())]);
                }
            }
            Some(message) => {
                if command_finished(&message, &mut status) {
                    break;
                }
            }
            None => break,
        }
    }
    if truncated {
        stdout.clear();
    }
    Ok(json!({
        "status": status,
        "stdout": String::from_utf8_lossy(&stdout),
        "stderr": String::from_utf8_lossy(&stderr),
        "truncated": truncated,
    }))
}

pub(crate) async fn exec_stream(
    mut channel: russh::Channel<Msg>,
    events: JsonPort,
    mut cancel: watch::Receiver<bool>,
) {
    let mut status = None;
    let mut stopped = false;
    loop {
        tokio::select! {
            _ = cancel.wait_for(|stopped| *stopped) => {
                stopped = true;
                break;
            }
            message = channel.wait() => {
                match message {
                    Some(ChannelMsg::Data { data }) => send_text(&events, "stdout", &data),
                    Some(ChannelMsg::ExtendedData { data, ext: 1 }) => send_text(&events, "stderr", &data),
                    Some(ChannelMsg::ExitStatus { exit_status }) => status = Some(exit_status),
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    Some(_) => {}
                }
            }
        }
    }
    let _ = channel.close().await;
    let code = if stopped || matches!(status, Some(0) | None) {
        "ok"
    } else if status == Some(127) {
        "compose_cli"
    } else {
        "compose_logs_failed"
    };
    events.send(json!({"type": "closed", "code": code, "params": {}}));
}

pub(crate) async fn sftp(
    handle: &client::Handle<ClientHandler>,
    action: &str,
    payload: &Value,
) -> Result<Value, SshError> {
    let path = payload
        .get("path")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if !valid_remote_path(path) {
        return Err(SshError::new("invalid_input"));
    }
    let sftp = open_sftp(handle).await?;
    let result = match action {
        "stat" => sftp_stat(&sftp, path).await,
        "read" => sftp_read(&sftp, path).await,
        "write" => sftp_write(&sftp, path, payload).await,
        "list" => sftp_list(&sftp, path).await,
        "mkdir" => sftp
            .create_dir(path)
            .await
            .map(|_| Value::Null)
            .map_err(map_sftp),
        "remove" => sftp
            .remove_file(path)
            .await
            .map(|_| Value::Null)
            .map_err(map_sftp),
        "rename" => {
            let to = payload
                .get("to")
                .and_then(|value| value.as_str())
                .unwrap_or("");
            if !valid_remote_path(to) {
                Err(SshError::new("invalid_input"))
            } else {
                sftp.rename(path, to)
                    .await
                    .map(|_| Value::Null)
                    .map_err(map_sftp)
            }
        }
        _ => Err(SshError::new("invalid_input")),
    };
    let _ = sftp.close().await;
    result
}

pub(crate) async fn open_command(
    handle: &client::Handle<ClientHandler>,
    command: &str,
) -> Result<russh::Channel<Msg>, SshError> {
    if command.len() > 64 * 1024 || command.contains('\0') {
        return Err(SshError::new("invalid_input"));
    }
    let channel = match handle.channel_open_session().await {
        Ok(channel) => channel,
        Err(_) if handle.is_closed() => return Err(SshError::new("disconnected")),
        Err(_) => return Err(SshError::new("unreachable")),
    };
    channel
        .exec(true, command.as_bytes().to_vec())
        .await
        .map_err(|_| SshError::new("unreachable"))?;
    Ok(channel)
}

async fn open_sftp(handle: &client::Handle<ClientHandler>) -> Result<SftpSession, SshError> {
    let channel = match handle.channel_open_session().await {
        Ok(channel) => channel,
        Err(_) if handle.is_closed() => return Err(SshError::new("disconnected")),
        Err(_) => return Err(SshError::new("sftp_unavailable")),
    };
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|_| SshError::new("sftp_unavailable"))?;
    let config = russh_sftp::client::Config {
        max_packet_len: 256 * 1024,
        max_concurrent_reads: 4,
        max_concurrent_writes: 4,
        max_write_packet_len: 256 * 1024,
        request_timeout_secs: 60,
    };
    SftpSession::new_with_config(channel.into_stream(), config)
        .await
        .map_err(|_| SshError::new("sftp_unavailable"))
}

async fn sftp_stat(sftp: &SftpSession, path: &str) -> Result<Value, SshError> {
    match sftp.metadata(path).await {
        Ok(meta) => {
            let kind = match meta.file_type() {
                FileType::Dir => "dir",
                FileType::File => "file",
                _ => "other",
            };
            Ok(json!({ "kind": kind }))
        }
        Err(error) if missing(&error) => Ok(json!({ "kind": "missing" })),
        Err(error) => Err(map_sftp(error)),
    }
}

async fn sftp_read(sftp: &SftpSession, path: &str) -> Result<Value, SshError> {
    let meta = sftp.metadata(path).await.map_err(|error| {
        if missing(&error) {
            SshError::new("compose_file_missing")
        } else {
            map_sftp(error)
        }
    })?;
    if meta.file_type() != FileType::File || meta.size.unwrap_or(0) > 1024 * 1024 {
        return Err(SshError::new("compose_file_missing"));
    }
    let bytes = sftp.read(path).await.map_err(map_sftp)?;
    if bytes.len() > 1024 * 1024 {
        return Err(SshError::new("compose_file_missing"));
    }
    Ok(json!({ "text": String::from_utf8_lossy(&bytes) }))
}

async fn sftp_write(sftp: &SftpSession, path: &str, payload: &Value) -> Result<Value, SshError> {
    let text = payload
        .get("text")
        .and_then(|value| value.as_str())
        .ok_or_else(|| SshError::new("invalid_input"))?;
    if text.len() > 1024 * 1024 {
        return Err(SshError::new("invalid_input"));
    }
    let mut remote = sftp
        .open_with_flags(
            path,
            OpenFlags::CREATE | OpenFlags::WRITE | OpenFlags::TRUNCATE,
        )
        .await
        .map_err(map_sftp)?;
    if let Err(error) = remote.write_all(text.as_bytes()).await {
        let _ = remote.close().await;
        return Err(map_io(&error));
    }
    remote.close().await.map_err(|error| map_io(&error))?;
    Ok(Value::Null)
}

async fn sftp_list(sftp: &SftpSession, raw: &str) -> Result<Value, SshError> {
    let path = if raw.trim().is_empty() {
        "/".to_string()
    } else {
        super::remote::normalize_absolute(raw).ok_or_else(|| SshError::new("invalid_input"))?
    };
    let listed = sftp.read_dir(&path).await.map_err(map_browse)?;
    let mut entries = Vec::new();
    for (seen, entry) in listed.into_iter().enumerate() {
        if seen == 4000 {
            break;
        }
        let name = entry.file_name();
        if !super::remote::valid_component(&name) {
            continue;
        }
        let child = if entry.path().starts_with('/') && !entry.path().contains('\0') {
            entry.path()
        } else if path == "/" {
            format!("/{name}")
        } else {
            format!("{path}/{name}")
        };
        let kind = match entry.file_type() {
            FileType::Dir => "dir",
            FileType::File => "file",
            FileType::Symlink => match sftp.metadata(&child).await {
                Ok(meta) if matches!(meta.file_type(), FileType::Dir) => "dir",
                _ => "other",
            },
            _ => "other",
        };
        entries.push(json!({ "name": name, "path": child, "kind": kind }));
    }
    entries.sort_by(|left, right| {
        left["name"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .cmp(&right["name"].as_str().unwrap_or("").to_lowercase())
    });
    if entries.len() > 500 {
        entries.truncate(500);
    }
    Ok(json!({
        "path": path,
        "parent": super::remote::parent_remote(&path),
        "entries": entries,
    }))
}

fn command_finished(message: &ChannelMsg, status: &mut Option<u32>) -> bool {
    match message {
        ChannelMsg::ExitStatus { exit_status } => {
            *status = Some(*exit_status);
            false
        }
        ChannelMsg::Close => true,
        _ => false,
    }
}

fn send_text(events: &JsonPort, stream: &str, data: &[u8]) {
    if data.is_empty() {
        return;
    }
    events.send(json!({"type": "data", "stream": stream, "text": String::from_utf8_lossy(data)}));
}

fn valid_remote_path(path: &str) -> bool {
    !path.is_empty() && path.len() <= 4096 && path.starts_with('/') && !path.contains('\0')
}

fn missing(error: &russh_sftp::client::error::Error) -> bool {
    matches!(error, russh_sftp::client::error::Error::Status(status) if status.status_code == StatusCode::NoSuchFile)
}

fn map_sftp(error: russh_sftp::client::error::Error) -> SshError {
    use russh_sftp::client::error::Error;
    match error {
        Error::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => SshError::new("compose_file_missing"),
            StatusCode::PermissionDenied => SshError::new("permission_denied"),
            StatusCode::NoConnection | StatusCode::ConnectionLost => SshError::new("disconnected"),
            _ => SshError::new("unreachable"),
        },
        Error::Timeout => SshError::new("timeout"),
        _ => SshError::new("unreachable"),
    }
}

fn map_browse(error: russh_sftp::client::error::Error) -> SshError {
    use russh_sftp::client::error::Error;
    match error {
        Error::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => SshError::new("dir_missing"),
            StatusCode::PermissionDenied => SshError::new("dir_denied"),
            StatusCode::NoConnection | StatusCode::ConnectionLost => SshError::new("disconnected"),
            _ => SshError::new("unreachable"),
        },
        Error::Timeout => SshError::new("timeout"),
        _ => SshError::new("unreachable"),
    }
}

fn map_io(error: &std::io::Error) -> SshError {
    match error.kind() {
        std::io::ErrorKind::NotFound => SshError::new("compose_file_missing"),
        std::io::ErrorKind::PermissionDenied => SshError::new("permission_denied"),
        _ => SshError::new("unreachable"),
    }
}

#[cfg(test)]
mod tests {
    use super::{command_finished, valid_remote_socket};
    use russh::ChannelMsg;

    #[test]
    fn remote_socket_must_be_an_absolute_path() {
        assert!(valid_remote_socket("/var/run/docker.sock"));
        assert!(!valid_remote_socket("docker.sock"));
        assert!(!valid_remote_socket("/tmp/a\nb"));
    }

    #[test]
    fn command_close_keeps_the_exit_status() {
        let mut status = None;
        assert!(!command_finished(&ChannelMsg::Eof, &mut status));
        assert!(!command_finished(
            &ChannelMsg::ExitStatus { exit_status: 0 },
            &mut status
        ));
        assert_eq!(status, Some(0));
        assert!(command_finished(&ChannelMsg::Close, &mut status));
    }
}
