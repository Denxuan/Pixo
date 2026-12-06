use serde_json::{Value, json};
use tokio::sync::watch;

use super::compose::{self, ComposeDirectoryFile};
use super::error::DockerError;
use super::mirrors::ShellOutput;
use super::model::{HostDirEntry, HostDirListing};
use crate::host;

pub fn enabled() -> Result<(), DockerError> {
    let value = host::plugin_call("ssh", "ssh.status", &json!({}))?;
    if value
        .get("enabled")
        .and_then(|item| item.as_bool())
        .unwrap_or(false)
    {
        Ok(())
    } else {
        Err(DockerError::new("ssh_disabled"))
    }
}

pub fn hosts() -> Vec<(i64, String, String, u16)> {
    let Ok(value) = host::plugin_call("ssh", "ssh.hosts", &json!({})) else {
        return Vec::new();
    };
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some((
                        item.get("id")?.as_i64()?,
                        item.get("username")?.as_str()?.to_string(),
                        item.get("host")?.as_str()?.to_string(),
                        u16::try_from(item.get("port")?.as_u64()?).ok()?,
                    ))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn open(host_id: i64, remote: &str, events: u64) -> Result<u64, DockerError> {
    enabled()?;
    let value = call(
        "open",
        &json!({ "hostId": host_id, "remote": remote, "events": events }),
    )?;
    session_id(&value)
}

pub async fn wait_ready(id: u64, cancel: &watch::Receiver<bool>) -> Result<u16, DockerError> {
    loop {
        if *cancel.borrow() {
            close(id);
            return Err(DockerError::new("cancelled"));
        }
        let value = call("status", &json!({ "id": id }))?;
        match value
            .get("state")
            .and_then(|item| item.as_str())
            .unwrap_or("")
        {
            "ready" => {
                let port = value
                    .get("port")
                    .and_then(|item| item.as_u64())
                    .unwrap_or(0);
                return u16::try_from(port).map_err(|_| DockerError::new("unreachable"));
            }
            "closed" => {
                let code = value
                    .get("code")
                    .and_then(|item| item.as_str())
                    .unwrap_or("disconnected");
                return Err(DockerError::new(crate::error::tunnel_code(code)));
            }
            _ => tokio::time::sleep(std::time::Duration::from_millis(40)).await,
        }
    }
}

pub fn close(id: u64) {
    let _ = call("close", &json!({ "id": id }));
}

pub fn decide(id: u64, accept: bool) -> Result<(), DockerError> {
    host::plugin_call(
        "ssh",
        "ssh.hostkey_decide",
        &json!({ "sessionId": id, "accept": accept }),
    )
    .map(|_| ())
}

pub fn answer(
    id: u64,
    prompt_id: u64,
    secret: Option<String>,
    remember: bool,
    cancel: bool,
) -> Result<(), DockerError> {
    host::plugin_call(
        "ssh",
        "ssh.answer",
        &json!({ "sessionId": id, "promptId": prompt_id, "secret": secret, "remember": remember, "cancel": cancel }),
    )
    .map(|_| ())
}

pub fn exec(id: u64, command: &str) -> Result<ShellOutput, DockerError> {
    let value = call("exec", &json!({ "id": id, "command": command }))?;
    Ok(ShellOutput {
        status: value
            .get("status")
            .and_then(|item| item.as_u64())
            .map(|item| item as i32),
        stdout: value
            .get("stdout")
            .and_then(|item| item.as_str())
            .unwrap_or("")
            .to_string(),
        stderr: value
            .get("stderr")
            .and_then(|item| item.as_str())
            .unwrap_or("")
            .to_string(),
        truncated: value
            .get("truncated")
            .and_then(|item| item.as_bool())
            .unwrap_or(false),
    })
}

pub fn run(id: u64, command: &str, failure: &'static str) -> Result<(), DockerError> {
    let output = exec(id, command)?;
    match output.status {
        Some(0) => Ok(()),
        Some(127) => Err(DockerError::new("compose_cli")),
        _ => Err(DockerError::new(failure)),
    }
}

pub fn stream(id: u64, command: &str, events: u64) -> Result<u64, DockerError> {
    let value = call(
        "stream",
        &json!({ "id": id, "command": command, "events": events }),
    )?;
    session_id(&value)
}

pub fn stop(task: u64) {
    let _ = call("stop", &json!({ "taskId": task }));
}

pub fn list_dirs(id: u64, path: &str) -> Result<HostDirListing, DockerError> {
    let value = sftp(
        id,
        "list",
        &json!({ "path": if path.is_empty() { "/" } else { path } }),
    )?;
    let entries = value
        .get("entries")
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter(|item| item.get("kind").and_then(|kind| kind.as_str()) == Some("dir"))
                .filter_map(|item| {
                    Some(HostDirEntry {
                        name: item.get("name")?.as_str()?.to_string(),
                        path: item.get("path")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(HostDirListing {
        path: value
            .get("path")
            .and_then(|item| item.as_str())
            .unwrap_or("/")
            .to_string(),
        parent: value
            .get("parent")
            .and_then(|item| item.as_str())
            .map(str::to_string),
        entries,
    })
}

pub fn read_text(id: u64, path: &str) -> Result<String, DockerError> {
    let value = sftp(id, "read", &json!({ "path": path }))?;
    value
        .get("text")
        .and_then(|item| item.as_str())
        .map(str::to_string)
        .ok_or_else(|| DockerError::new("compose_file_missing"))
}

pub fn read_directory_compose(
    id: u64,
    directory: &str,
) -> Result<Option<ComposeDirectoryFile>, DockerError> {
    for name in compose::compose_filenames() {
        let path = format!("{directory}/{name}");
        if stat(id, &path)? != "file" {
            continue;
        }
        return Ok(Some(ComposeDirectoryFile {
            path,
            text: read_text(id, &format!("{directory}/{name}"))?,
        }));
    }
    Ok(None)
}

pub fn place_compose(id: u64, directory: &str, text: &str) -> Result<String, DockerError> {
    ensure_dir(id, directory)?;
    for name in compose::compose_filenames() {
        let path = format!("{directory}/{name}");
        if stat(id, &path)? != "file" {
            continue;
        }
        if read_text(id, &path)? != text {
            write_text(id, &path, text)?;
        }
        return Ok(path);
    }
    let destination = format!("{directory}/docker-compose.yml");
    if stat(id, &destination)? != "missing" {
        return Err(DockerError::new("compose_exists"));
    }
    let temporary = format!("{directory}/.docker-compose.yml.pixo.tmp");
    if let Err(error) = write_text(id, &temporary, text) {
        let _ = remove_file(id, &temporary);
        return Err(error);
    }
    if rename(id, &temporary, &destination).is_err() {
        let _ = remove_file(id, &temporary);
        let exists = stat(id, &destination)
            .ok()
            .is_some_and(|kind| kind != "missing");
        return Err(DockerError::new(if exists {
            "compose_exists"
        } else {
            "unreachable"
        }));
    }
    Ok(destination)
}

fn ensure_dir(id: u64, directory: &str) -> Result<(), DockerError> {
    let mut current = String::new();
    for part in directory.split('/').filter(|part| !part.is_empty()) {
        current.push('/');
        current.push_str(part);
        match stat(id, &current)? {
            "dir" => {}
            "missing" => mkdir(id, &current)?,
            _ => return Err(DockerError::new("invalid_input")),
        }
    }
    Ok(())
}

fn stat(id: u64, path: &str) -> Result<&'static str, DockerError> {
    let value = sftp(id, "stat", &json!({ "path": path }))?;
    Ok(
        match value
            .get("kind")
            .and_then(|item| item.as_str())
            .unwrap_or("other")
        {
            "file" => "file",
            "dir" => "dir",
            "missing" => "missing",
            _ => "other",
        },
    )
}

fn write_text(id: u64, path: &str, text: &str) -> Result<(), DockerError> {
    sftp(id, "write", &json!({ "path": path, "text": text })).map(|_| ())
}

fn mkdir(id: u64, path: &str) -> Result<(), DockerError> {
    sftp(id, "mkdir", &json!({ "path": path })).map(|_| ())
}

fn rename(id: u64, path: &str, to: &str) -> Result<(), DockerError> {
    sftp(id, "rename", &json!({ "path": path, "to": to })).map(|_| ())
}

fn remove_file(id: u64, path: &str) -> Result<(), DockerError> {
    sftp(id, "remove", &json!({ "path": path })).map(|_| ())
}

fn sftp(id: u64, action: &str, payload: &Value) -> Result<Value, DockerError> {
    let mut body = payload.clone();
    if let Some(object) = body.as_object_mut() {
        object.insert("id".into(), json!(id));
        object.insert("action".into(), json!(action));
    }
    call("sftp", &body)
}

fn call(op: &str, payload: &Value) -> Result<Value, DockerError> {
    let mut body = payload.clone();
    if let Some(object) = body.as_object_mut() {
        object.insert("op".into(), json!(op));
    }
    host::plugin_call("ssh", "ssh.socket_op", &body)
}

fn session_id(value: &Value) -> Result<u64, DockerError> {
    if let Some(id) = value.as_u64() {
        return Ok(id);
    }
    if let Some(id) = value.as_str().and_then(|text| text.parse::<u64>().ok()) {
        return Ok(id);
    }
    if value.get("code").and_then(|item| item.as_str()).is_some() {
        return Err(crate::error::from_value(value));
    }
    Err(DockerError::new("unknown"))
}
