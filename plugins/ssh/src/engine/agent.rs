use russh::keys::agent::client::{AgentClient, AgentStream};

use super::error::SshError;

pub fn available() -> bool {
    #[cfg(unix)]
    {
        let Some(path) = socket_path() else {
            return false;
        };
        socket_reachable(path)
    }
    #[cfg(windows)]
    {
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(r"\\.\pipe\openssh-ssh-agent")
            .is_ok()
    }
}

pub async fn open() -> Result<AgentClient<Box<dyn AgentStream + Send + Unpin>>, SshError> {
    #[cfg(unix)]
    {
        let Some(path) = socket_path() else {
            return Err(SshError::new("agent_unavailable"));
        };
        AgentClient::connect_uds(path)
            .await
            .map(|client| client.dynamic())
            .map_err(|_| SshError::new("agent_unavailable"))
    }
    #[cfg(windows)]
    {
        if let Ok(client) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
            return Ok(client.dynamic());
        }
        AgentClient::connect_pageant()
            .await
            .map(|client| client.dynamic())
            .map_err(|_| SshError::new("agent_unavailable"))
    }
}

#[cfg(unix)]
fn socket_path() -> Option<std::path::PathBuf> {
    if let Some(path) = std::env::var_os("SSH_AUTH_SOCK") {
        if !path.is_empty() {
            return Some(std::path::PathBuf::from(path));
        }
    }
    #[cfg(target_os = "macos")]
    {
        return launchctl_sock();
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

#[cfg(unix)]
fn socket_reachable(path: std::path::PathBuf) -> bool {
    let (sender, receiver) = std::sync::mpsc::channel();
    let started = std::thread::Builder::new()
        .name("ssh-agent-probe".into())
        .spawn(move || {
            let ok = std::os::unix::net::UnixStream::connect(&path).is_ok();
            let _ = sender.send(ok);
        })
        .is_ok();
    started && receiver.recv_timeout(std::time::Duration::from_millis(400)).unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn launchctl_sock() -> Option<std::path::PathBuf> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let mut child = Command::new("launchctl")
        .args(["getenv", "SSH_AUTH_SOCK"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut stdout = child.stdout.take()?;
                let mut bytes = Vec::new();
                stdout.read_to_end(&mut bytes).ok()?;
                let path = String::from_utf8(bytes).ok()?;
                let path = path.trim();
                if path.is_empty() {
                    return None;
                }
                return Some(std::path::PathBuf::from(path));
            }
            Ok(None) if start.elapsed() < Duration::from_millis(400) => {
                std::thread::sleep(Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

pub async fn relay(channel: russh::Channel<russh::client::Msg>) {
    match open_forward().await {
        Ok(local) => copy_agent(channel, local).await,
        Err(()) => {
            let _ = channel.close().await;
        }
    }
}

async fn copy_agent<L>(channel: russh::Channel<russh::client::Msg>, mut local: L)
where
    L: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let mut remote = channel.into_stream();
    let _ = tokio::io::copy_bidirectional(&mut remote, &mut local).await;
}

#[cfg(unix)]
async fn open_forward() -> Result<tokio::net::UnixStream, ()> {
    let path = socket_path().ok_or(())?;
    tokio::net::UnixStream::connect(path).await.map_err(|_| ())
}

#[cfg(windows)]
async fn open_forward() -> Result<tokio::net::windows::named_pipe::NamedPipeClient, ()> {
    tokio::net::windows::named_pipe::ClientOptions::new()
        .open(r"\\.\pipe\openssh-ssh-agent")
        .map_err(|_| ())
}
