use std::path::PathBuf;

use serde::Serialize;
use serde_json::{Value, json};

use crate::engine::model::{HostDraft, SnippetDraft};
use crate::engine::{SshError, SshState};
use crate::port::{BytePort, JsonPort};

pub fn handle(state: &SshState, command: &str, payload: &Value) -> Result<Value, SshError> {
    match command {
        "ssh.status" => ok(state.status()?),
        "ssh.set_enabled" => ok(state.set_enabled(bool_arg(payload, "enabled")?)?),
        "ssh.set_keepalive" => ok(state.set_keepalive(u32_arg(payload, "seconds")?)?),
        "ssh.known_hosts" => ok(state.trusted_hosts()),
        "ssh.known_host_forget" => {
            state.forget_trusted(&text(payload, "host")?, u16_arg(payload, "port")?)?;
            Ok(Value::Null)
        }
        "ssh.hosts" => ok(state.list()?),
        "ssh.search" => ok(search_hosts(state, payload)?),
        "ssh.host_save" => ok(state.save(
            serde_json::from_value::<HostDraft>(
                payload.get("host").cloned().unwrap_or(Value::Null),
            )
            .map_err(|_| SshError::new("invalid_input"))?,
        )?),
        "ssh.host_delete" => {
            state.delete(
                i64_arg(payload, "id")?,
                payload
                    .get("detach")
                    .and_then(|value| value.as_bool())
                    .unwrap_or(false),
            )?;
            Ok(Value::Null)
        }
        "ssh.host_reorder" => {
            state.reorder_hosts(&id_list(payload)?)?;
            Ok(Value::Null)
        }
        "ssh.host_forwards" => ok(state.saved_forwards(i64_arg(payload, "hostId")?)?),
        "ssh.host_forward_save" => ok(state.save_host_forward(
            i64_arg(payload, "hostId")?,
            &text(payload, "kind")?,
            u32_arg(payload, "listenPort")?,
            payload.get("targetHost").and_then(|value| value.as_str()).unwrap_or(""),
            payload.get("targetPort").and_then(|value| value.as_u64()).unwrap_or(0) as u32,
        )?),
        "ssh.host_forward_delete" => {
            state.delete_host_forward(i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "ssh.generate_key" => {
            let title = text(payload, "title")?;
            if title.len() > 80 {
                return Err(SshError::new("invalid_input"));
            }
            let path = crate::host::save_file(&title, "id_ed25519").map_err(|_| SshError::new("storage"))?;
            let Some(path) = path else {
                return Ok(Value::Null);
            };
            crate::engine::keygen::generate(std::path::Path::new(&path))?;
            Ok(Value::String(path))
        }
        "ssh.config_preview" => ok(state.config_preview()?),
        "ssh.config_import" => {
            let indexes = payload
                .get("indexes")
                .and_then(|value| value.as_array())
                .ok_or_else(|| SshError::new("invalid_input"))?;
            if indexes.len() > 500 {
                return Err(SshError::new("invalid_input"));
            }
            let indexes = indexes
                .iter()
                .map(|value| value.as_u64().map(|item| item as u32))
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| SshError::new("invalid_input"))?;
            ok(state.config_import(&indexes)?)
        }
        "ssh.host_forget_key" => {
            state.forget_key(i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "ssh.pick_key" => pick_one(text(payload, "title")?),
        "ssh.connect" => {
            let id = state.connect(
                i64_arg(payload, "hostId")?,
                u32_arg(payload, "cols")?,
                u32_arg(payload, "rows")?,
                BytePort::new(u64_arg(payload, "output")?),
                JsonPort::new(u64_arg(payload, "events")?),
            )?;
            Ok(json!(id))
        }
        "ssh.hostkey_decide" => {
            state.decide_host_key(u64_arg(payload, "sessionId")?, bool_arg(payload, "accept")?)?;
            Ok(Value::Null)
        }
        "ssh.answer" => {
            state.answer(
                u64_arg(payload, "sessionId")?,
                u64_arg(payload, "promptId")?,
                payload
                    .get("secret")
                    .and_then(|value| value.as_str())
                    .map(str::to_string),
                bool_arg(payload, "remember").unwrap_or(false),
                bool_arg(payload, "cancel").unwrap_or(false),
            )?;
            Ok(Value::Null)
        }
        "ssh.write" => {
            let data = serde_json::from_value::<Vec<u8>>(
                payload.get("data").cloned().unwrap_or(Value::Null),
            )
            .map_err(|_| SshError::new("invalid_input"))?;
            state.write(u64_arg(payload, "sessionId")?, data)?;
            Ok(Value::Null)
        }
        "ssh.interrupt" => {
            state.interrupt(u64_arg(payload, "sessionId")?)?;
            Ok(Value::Null)
        }
        "ssh.ack" => {
            state.ack(u64_arg(payload, "sessionId")?, u64_arg(payload, "bytes")?)?;
            Ok(Value::Null)
        }
        "ssh.resize" => {
            state.resize(
                u64_arg(payload, "sessionId")?,
                u32_arg(payload, "cols")?,
                u32_arg(payload, "rows")?,
            )?;
            Ok(Value::Null)
        }
        "ssh.disconnect" => {
            state.disconnect(u64_arg(payload, "sessionId")?)?;
            Ok(Value::Null)
        }
        "ssh.local_list" | "ssh.local_grant" => {
            let parts: Vec<String> = serde_json::from_value(payload["parts"].clone())
                .map_err(|_| SshError::new("invalid_input"))?;
            let names = if command == "ssh.local_grant" {
                Some(serde_json::from_value(payload["names"].clone()).map_err(|_| SshError::new("invalid_input"))?)
            } else { None };
            crate::engine::local(&text(payload, "token")?, &parts, names)
        }
        "ssh.probe" => {
            let host = text(payload, "host")?;
            let port = u16_arg(payload, "port")?;
            if host.is_empty() || host.len() > 255 || port == 0 { return Err(SshError::new("invalid_input")); }
            let reachable = crate::runtime::block(async {
                tokio::time::timeout(std::time::Duration::from_secs(6), async {
                    use tokio::io::AsyncReadExt;
                    let mut stream = tokio::net::TcpStream::connect((host.as_str(), port)).await?;
                    let mut prefix = [0; 4];
                    stream.read_exact(&mut prefix).await?;
                    Ok::<_,std::io::Error>(&prefix == b"SSH-")
                }).await
            });
            Ok(json!(matches!(reachable, Ok(Ok(true)))))
        }
        "ssh.pick_upload" => pick_upload(payload),
        "ssh.release_upload" => {
            let token = text(payload, "token")?;
            if token.len() > 64 {
                return Err(SshError::new("invalid_input"));
            }
            crate::engine::grant_release(&token);
            Ok(Value::Null)
        }
        "ssh.list_dir" => {
            let path = text(payload, "path")?;
            if path.len() > 4096 {
                return Err(SshError::new("invalid_input"));
            }
            ok(crate::runtime::block(
                state.list_dir(u64_arg(payload, "sessionId")?, path),
            )?)
        }
        "ssh.make_dir" => {
            let path = text(payload, "path")?;
            if path.len() > 4096 {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.make_dir(u64_arg(payload, "sessionId")?, path))?;
            Ok(Value::Null)
        }
        "ssh.rename" => {
            let from = text(payload, "from")?;
            let to = text(payload, "to")?;
            if from.len() > 4096 || to.len() > 4096 {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.rename_path(u64_arg(payload, "sessionId")?, from, to))?;
            Ok(Value::Null)
        }
        "ssh.remove" => {
            let paths = serde_json::from_value::<Vec<String>>(
                payload.get("paths").cloned().unwrap_or(Value::Null),
            )
            .map_err(|_| SshError::new("invalid_input"))?;
            if paths.len() > 100 || paths.iter().any(|path| path.len() > 4096) {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.remove_paths(u64_arg(payload, "sessionId")?, paths))?;
            Ok(Value::Null)
        }
        "ssh.create_file" => {
            let path = text(payload, "path")?;
            if path.len() > 4096 {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.create_file(u64_arg(payload, "sessionId")?, path))?;
            Ok(Value::Null)
        }
        "ssh.set_mode" => {
            let path = text(payload, "path")?;
            let mode = text(payload, "mode")?;
            if path.len() > 4096 || mode.len() > 8 {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.set_mode(u64_arg(payload, "sessionId")?, path, mode))?;
            Ok(Value::Null)
        }
        "ssh.edit_file" => {
            let path = text(payload, "path")?;
            if path.len() > 4096 {
                return Err(SshError::new("invalid_input"));
            }
            crate::runtime::block(state.edit_file(u64_arg(payload, "sessionId")?, path))?;
            Ok(Value::Null)
        }
        "ssh.pick_download_dir" => pick_download(text(payload, "title")?),
        "ssh.transfer_start" => transfer_start(state, payload),
        "ssh.transfer_decide" => {
            let policy = text(payload, "policy")?;
            if policy.len() > 16 {
                return Err(SshError::new("invalid_input"));
            }
            state.decide_transfer(
                u64_arg(payload, "taskId")?,
                &policy,
                bool_arg(payload, "applyAll").unwrap_or(false),
            )?;
            Ok(Value::Null)
        }
        "ssh.transfer_cancel" => {
            state.cancel_transfer(u64_arg(payload, "taskId")?)?;
            Ok(Value::Null)
        }
        "ssh.transfer_retry" => {
            let id = state.retry_transfer(
                u64_arg(payload, "sessionId")?,
                u64_arg(payload, "taskId")?,
                JsonPort::new(u64_arg(payload, "progress")?),
            )?;
            Ok(json!(id))
        }
        "ssh.transfer_forget" => {
            state.forget_transfer(u64_arg(payload, "taskId")?);
            Ok(Value::Null)
        }
        "ssh.forward_open" => ok(crate::runtime::block(state.open_forward(
            u64_arg(payload, "sessionId")?,
            &text(payload, "kind")?,
            u32_arg(payload, "listenPort")?,
            &text(payload, "targetHost")?,
            u32_arg(payload, "targetPort")?,
        ))?),
        "ssh.forward_list" => ok(state.list_forwards(u64_arg(payload, "sessionId")?)?),
        "ssh.forward_close" => {
            state.close_forward(u64_arg(payload, "sessionId")?, u64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "ssh.snippets" => ok(state.snippets()?),
        "ssh.snippet_save" => ok(state.save_snippet(
            &serde_json::from_value::<SnippetDraft>(
                payload.get("snippet").cloned().unwrap_or(Value::Null),
            )
            .map_err(|_| SshError::new("invalid_input"))?,
        )?),
        "ssh.snippet_delete" => {
            state.delete_snippet(i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "ssh.export_hosts" => export_hosts(state, &text(payload, "title")?),
        "ssh.import_hosts" => import_hosts(state, &text(payload, "title")?),
        "ssh.socket_op" => socket_op(state, payload),
        _ => Err(SshError::new("unknown_command")),
    }
}

fn transfer_start(state: &SshState, payload: &Value) -> Result<Value, SshError> {
    let token = text(payload, "token")?;
    if token.len() > 64 {
        return Err(SshError::new("invalid_input"));
    }
    let progress = JsonPort::new(u64_arg(payload, "progress")?);
    let session_id = u64_arg(payload, "sessionId")?;
    let id = if payload.get("direction").and_then(|value| value.as_str()) == Some("download") {
        let remote = serde_json::from_value::<Vec<String>>(
            payload.get("remotePaths").cloned().unwrap_or(json!([])),
        )
        .map_err(|_| SshError::new("invalid_input"))?;
        state.download(session_id, token, remote, progress)?
    } else {
        let target = match payload.get("target") {
            None | Some(Value::Null) => None,
            Some(Value::String(path)) => Some(crate::engine::remote::normalize_absolute(path)
                .ok_or_else(|| SshError::new("invalid_input"))?),
            _ => return Err(SshError::new("invalid_input")),
        };
        state.upload(session_id, token, progress, target)?
    };
    Ok(json!(id))
}

fn pick_one(title: String) -> Result<Value, SshError> {
    if title.chars().count() > 80 {
        return Err(SshError::new("invalid_input"));
    }
    let picked = crate::host::pick(&title, false, false).map_err(|_| SshError::new("storage"))?;
    Ok(json!(picked.and_then(|paths| paths.into_iter().next())))
}

fn pick_upload(payload: &Value) -> Result<Value, SshError> {
    let title = text(payload, "title")?;
    let kind = text(payload, "kind")?;
    if title.chars().count() > 80 || (kind != "files" && kind != "folder") {
        return Err(SshError::new("invalid_input"));
    }
    let picked = crate::host::pick(&title, kind == "folder", kind == "files")
        .map_err(|_| SshError::new("storage"))?;
    grant_paths(picked)
}

fn pick_download(title: String) -> Result<Value, SshError> {
    if title.chars().count() > 80 {
        return Err(SshError::new("invalid_input"));
    }
    let picked = crate::host::pick(&title, true, false).map_err(|_| SshError::new("storage"))?;
    grant_paths(picked)
}

fn grant_paths(picked: Option<Vec<String>>) -> Result<Value, SshError> {
    let Some(picked) = picked else {
        return Ok(Value::Null);
    };
    let paths = picked.into_iter().map(PathBuf::from).collect::<Vec<_>>();
    ok(crate::engine::issue_grant(&paths)?)
}

fn export_hosts(state: &SshState, title: &str) -> Result<Value, SshError> {
    if title.trim().is_empty() || title.chars().count() > 80 {
        return Err(SshError::new("invalid_input"));
    }
    let Some(path) =
        crate::host::save_file(title, "pixo-hosts.json").map_err(|_| SshError::new("storage"))?
    else {
        return Ok(json!(false));
    };
    let body =
        serde_json::to_string_pretty(&state.list()?).map_err(|_| SshError::new("storage"))?;
    std::fs::write(&path, body).map_err(|_| SshError::new("storage"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(json!(true))
}

fn import_hosts(state: &SshState, title: &str) -> Result<Value, SshError> {
    if title.trim().is_empty() || title.chars().count() > 80 {
        return Err(SshError::new("invalid_input"));
    }
    let Some(paths) =
        crate::host::pick(title, false, false).map_err(|_| SshError::new("storage"))?
    else {
        return Ok(Value::Null);
    };
    let Some(path) = paths.into_iter().next() else {
        return Ok(Value::Null);
    };
    let meta = std::fs::metadata(&path).map_err(|_| SshError::new("storage"))?;
    if !meta.is_file() {
        return Err(SshError::new("invalid_input"));
    }
    if meta.len() > 1_048_576 {
        return Err(SshError::new("too_large"));
    }
    let body = std::fs::read_to_string(&path).map_err(|_| SshError::new("invalid_input"))?;
    let counts = state.import_bundle(&body)?;
    Ok(
        json!({ "imported": counts.imported, "skipped": counts.skipped, "unmatched": counts.unmatched, "dropped": counts.dropped }),
    )
}

fn socket_op(state: &SshState, payload: &Value) -> Result<Value, SshError> {
    match payload
        .get("op")
        .and_then(|value| value.as_str())
        .unwrap_or("")
    {
        "open" => {
            let remote = text(payload, "remote")?;
            let events = crate::port::JsonPort::new(u64_arg(payload, "events").unwrap_or(0));
            Ok(json!(state.socket_open(
                i64_arg(payload, "hostId")?,
                remote,
                events
            )?))
        }
        "status" => state.socket_status(u64_arg(payload, "id")?),
        "close" => {
            state.socket_close(u64_arg(payload, "id")?);
            Ok(Value::Null)
        }
        "exec" => {
            let command = text(payload, "command")?;
            state.socket_exec(u64_arg(payload, "id")?, command)
        }
        "stream" => {
            let command = text(payload, "command")?;
            let events = crate::port::JsonPort::new(u64_arg(payload, "events")?);
            Ok(json!(state.socket_stream(
                u64_arg(payload, "id")?,
                command,
                events
            )?))
        }
        "stop" => {
            state.socket_stop(u64_arg(payload, "taskId")?);
            Ok(Value::Null)
        }
        "sftp" => {
            let action = text(payload, "action")?;
            state.socket_sftp(u64_arg(payload, "id")?, &action, payload)
        }
        _ => Err(SshError::new("invalid_input")),
    }
}

fn search_hosts(state: &SshState, payload: &Value) -> Result<Value, SshError> {
    if !state.tool_enabled()? {
        return Ok(json!({ "items": [] }));
    }
    let query = payload
        .get("query")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let limit = search_limit(payload);
    let mut hosts = state.list()?;
    hosts.sort_by(|left, right| {
        right
            .last_used_at
            .cmp(&left.last_used_at)
            .then_with(|| left.name.cmp(&right.name))
    });
    let items: Vec<Value> = hosts
        .into_iter()
        .filter(|host| {
            query.is_empty()
                || contains(&host.name, &query)
                || contains(&host.host, &query)
                || contains(&host.username, &query)
                || host
                    .group_name
                    .as_deref()
                    .is_some_and(|group| contains(group, &query))
        })
        .take(limit)
        .map(|host| {
            json!({
                "id": host.id.to_string(),
                "title": host.name,
                "subtitle": format!("{}@{}:{}", host.username, host.host, host.port),
                "usedAt": host.last_used_at,
                "hostId": host.id,
            })
        })
        .collect();
    Ok(json!({ "items": items }))
}

fn search_limit(payload: &Value) -> usize {
    payload
        .get("limit")
        .and_then(|value| value.as_u64())
        .unwrap_or(6)
        .clamp(1, 6) as usize
}

fn contains(value: &str, query: &str) -> bool {
    value.to_lowercase().contains(query)
}

fn ok<T: Serialize>(value: T) -> Result<Value, SshError> {
    serde_json::to_value(value).map_err(|_| SshError::new("storage"))
}

fn text(payload: &Value, key: &str) -> Result<String, SshError> {
    payload
        .get(key)
        .and_then(|value| value.as_str())
        .map(str::to_string)
        .ok_or_else(|| SshError::new("invalid_input"))
}

fn bool_arg(payload: &Value, key: &str) -> Result<bool, SshError> {
    payload
        .get(key)
        .and_then(|value| value.as_bool())
        .ok_or_else(|| SshError::new("invalid_input"))
}

fn u64_arg(payload: &Value, key: &str) -> Result<u64, SshError> {
    payload
        .get(key)
        .and_then(|value| value.as_u64())
        .ok_or_else(|| SshError::new("invalid_input"))
}

fn u32_arg(payload: &Value, key: &str) -> Result<u32, SshError> {
    u64_arg(payload, key)
        .and_then(|value| u32::try_from(value).map_err(|_| SshError::new("invalid_input")))
}

fn id_list(payload: &Value) -> Result<Vec<i64>, SshError> {
    let items = payload
        .get("ids")
        .and_then(|value| value.as_array())
        .ok_or_else(|| SshError::new("invalid_input"))?;
    if items.is_empty() || items.len() > 500 {
        return Err(SshError::new("invalid_input"));
    }
    items
        .iter()
        .map(|item| {
            item.as_i64()
                .filter(|id| *id > 0)
                .ok_or_else(|| SshError::new("invalid_input"))
        })
        .collect()
}

fn i64_arg(payload: &Value, key: &str) -> Result<i64, SshError> {
    payload
        .get(key)
        .and_then(|value| value.as_i64())
        .ok_or_else(|| SshError::new("invalid_input"))
}

fn u16_arg(payload: &Value, key: &str) -> Result<u16, SshError> {
    u64_arg(payload, key)
        .and_then(|value| u16::try_from(value).map_err(|_| SshError::new("invalid_input")))
}
