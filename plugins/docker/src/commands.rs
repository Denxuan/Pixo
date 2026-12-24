use serde_json::{Value, json};

use super::error::DockerError;
use super::model::{ContainerRunRequest, NetworkDraft};
use super::port::{BytePort, JsonPort};
use super::service::DockerState;
use crate::host;
use crate::runtime;

pub fn dispatch(state: &DockerState, command: &str, payload: &Value) -> Result<Value, DockerError> {
    match command {
        "docker.status" => ok(state.status()?),
        "docker.set_enabled" => ok(state.set_enabled(bool_arg(payload, "enabled")?)?),
        "docker.set_image_updates" => ok(state.set_image_updates(bool_arg(payload, "enabled")?)?),
        "docker.hosts" => ok(state.shared_hosts()?),
        "docker.host_save" => ok(state.save_shared_host(json_arg(payload, "host")?)?),
        "docker.host_delete" => {
            state.delete_shared_host(i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "docker.endpoints_list" => ok(state.list()?),
        "docker.export_endpoints" => export_endpoints(state, &text(payload, "title")?),
        "docker.import_endpoints" => import_endpoints(state, &text(payload, "title")?),
        "docker.search" => ok(search_endpoints(state, payload)?),
        "docker.endpoint_save" => ok(state.save(json_arg(payload, "endpoint")?)?),
        "docker.endpoint_delete" => {
            state.delete(i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "docker.dependents" => {
            let host_id = i64_arg(payload, "hostId")?;
            if host_id < 0 {
                return Err(DockerError::new("invalid_input"));
            }
            ok(state.endpoint_names_for_host(host_id))
        }
        "docker.local_sockets" => ok(state.sockets()?),
        "docker.contexts_preview" => ok(state.context_preview()?),
        "docker.contexts_import" => ok(state.context_import(&u32s(payload, "indexes")?)?),
        "docker.pick_file" => ok(pick(text(payload, "title")?, false)?),
        "docker.pick_folder" => ok(pick(text(payload, "title")?, true)?),
        "docker.container_files" => {
            let endpoint = i64_arg(payload, "endpointId")?;
            let container = text(payload, "containerId")?;
            let path = text(payload, "path")?;
            ok(block(
                state.list_container_files(endpoint, &container, &path),
            )?)
        }
        "docker.container_download" => download(state, payload),
        "docker.container_upload" => upload(state, payload),
        "docker.connect" => ok(state.connect(
            i64_arg(payload, "endpointId")?,
            JsonPort::new(u64_arg(payload, "events")?),
        )?),
        "docker.disconnect" => {
            state.disconnect(i64_arg(payload, "endpointId")?)?;
            Ok(Value::Null)
        }
        "docker.hostkey_decide" => {
            state.decide_hostkey(u64_arg(payload, "linkId")?, bool_arg(payload, "accept")?)?;
            Ok(Value::Null)
        }
        "docker.answer" => {
            state.answer(
                u64_arg(payload, "linkId")?,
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
        "docker.summary" => ok(block(state.summary(i64_arg(payload, "endpointId")?))?),
        "docker.mirrors" => ok(block(state.mirrors(i64_arg(payload, "endpointId")?))?),
        "docker.set_mirrors" => {
            let mirrors = strings(payload, "mirrors")?;
            block(state.set_mirrors(i64_arg(payload, "endpointId")?, mirrors))?;
            Ok(Value::Null)
        }
        "docker.renew" => {
            block(state.renew(i64_arg(payload, "endpointId")?))?;
            Ok(Value::Null)
        }
        "docker.containers" => ok(block(state.containers(i64_arg(payload, "endpointId")?))?),
        "docker.container_action" => {
            block(state.container_action(
                i64_arg(payload, "endpointId")?,
                &text(payload, "id")?,
                &text(payload, "action")?,
                bool_arg(payload, "force").unwrap_or(false),
            ))?;
            Ok(Value::Null)
        }
        "docker.container_inspect" => ok(block(
            state.container_inspect(i64_arg(payload, "endpointId")?, &text(payload, "id")?),
        )?),
        "docker.container_form" => ok(block(
            state.container_form(i64_arg(payload, "endpointId")?, &text(payload, "id")?),
        )?),
        "docker.container_update" => ok(json!(block(state.container_update(
            i64_arg(payload, "endpointId")?,
            &text(payload, "id")?,
            json_arg::<ContainerRunRequest>(payload, "request")?,
        ))?)),
        "docker.container_logs" => ok(state.container_logs(
            i64_arg(payload, "endpointId")?,
            &text(payload, "id")?,
            JsonPort::new(u64_arg(payload, "events")?),
        )?),
        "docker.task_stop" => {
            state.stop_task(u64_arg(payload, "taskId")?)?;
            Ok(Value::Null)
        }
        "docker.images" => ok(block(state.images(i64_arg(payload, "endpointId")?))?),
        "docker.images_watch" => {
            block(state.watch_images(
                i64_arg(payload, "endpointId")?,
                JsonPort::new(u64_arg(payload, "events")?),
            ))?;
            Ok(Value::Null)
        }
        "docker.image_inspect" => ok(block(
            state.image_inspect(i64_arg(payload, "endpointId")?, &text(payload, "name")?),
        )?),
        "docker.image_remove" => {
            block(state.image_remove(i64_arg(payload, "endpointId")?, &text(payload, "name")?))?;
            Ok(Value::Null)
        }
        "docker.images_unused" => ok(block(
            state.unused_image_plan(i64_arg(payload, "endpointId")?),
        )?),
        "docker.images_prune" => ok(block(
            state.prune_unused_images(i64_arg(payload, "endpointId")?),
        )?),
        "docker.exec_open" => ok(block(state.exec_open(
            i64_arg(payload, "endpointId")?,
            &text(payload, "containerId")?,
            u32_arg(payload, "cols")?,
            u32_arg(payload, "rows")?,
            &text(payload, "command")?,
            BytePort::new(u64_arg(payload, "output")?),
            JsonPort::new(u64_arg(payload, "events")?),
        ))?),
        "docker.exec_write" => {
            let data = payload.get("data").cloned().unwrap_or(Value::Null);
            let data = serde_json::from_value::<Vec<u8>>(data)
                .map_err(|_| DockerError::new("invalid_input"))?;
            state.exec_write(u64_arg(payload, "id")?, data)?;
            Ok(Value::Null)
        }
        "docker.exec_resize" => {
            state.exec_resize(
                u64_arg(payload, "id")?,
                u32_arg(payload, "cols")?,
                u32_arg(payload, "rows")?,
            )?;
            Ok(Value::Null)
        }
        "docker.exec_close" => {
            state.exec_close(u64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "docker.image_run" => ok(json!(block(state.image_run(
            i64_arg(payload, "endpointId")?,
            json_arg::<ContainerRunRequest>(payload, "request")?
        ))?)),
        "docker.container_stats" => ok(block(
            state.container_stats(i64_arg(payload, "endpointId")?, &text(payload, "id")?),
        )?),
        "docker.image_updates" => {
            block(state.image_updates(
                i64_arg(payload, "endpointId")?,
                JsonPort::new(u64_arg(payload, "events")?),
            ))?;
            Ok(Value::Null)
        }
        "docker.image_recreate" => ok(block(state.image_recreate(
            i64_arg(payload, "endpointId")?,
            &text(payload, "reference")?,
        ))?),
        "docker.image_users" => {
            let endpoint = i64_arg(payload, "endpointId")?;
            let reference = text(payload, "reference")?;
            ok(block(state.image_users(endpoint, &reference))?)
        }
        "docker.image_pull" => ok(state.image_pull(
            i64_arg(payload, "endpointId")?,
            &text(payload, "reference")?,
            optional_text(payload, "username"),
            optional_text(payload, "password"),
            bool_arg(payload, "remember").unwrap_or(false),
            JsonPort::new(u64_arg(payload, "events")?),
        )?),
        "docker.networks" => ok(block(state.networks(i64_arg(payload, "endpointId")?))?),
        "docker.network_inspect" => ok(block(
            state.network_inspect(i64_arg(payload, "endpointId")?, &text(payload, "name")?),
        )?),
        "docker.network_create" => {
            block(state.network_create(
                i64_arg(payload, "endpointId")?,
                json_arg::<NetworkDraft>(payload, "network")?,
            ))?;
            Ok(Value::Null)
        }
        "docker.network_remove" => {
            block(state.network_remove(i64_arg(payload, "endpointId")?, &text(payload, "name")?))?;
            Ok(Value::Null)
        }
        "docker.list_dirs" => ok(block(
            state.list_host_dirs(i64_arg(payload, "endpointId")?, &text(payload, "path")?),
        )?),
        "docker.compose_projects" => ok(block(
            state.compose_projects(i64_arg(payload, "endpointId")?),
        )?),
        "docker.compose_preview" => ok(state.compose_preview(&text(payload, "path")?)?),
        "docker.compose_directory_file" => ok(block(state.compose_directory_file(
            i64_arg(payload, "endpointId")?,
            &text(payload, "directory")?,
        ))?),
        "docker.compose_create" => {
            block(
                state.compose_create(i64_arg(payload, "endpointId")?, json_arg(payload, "draft")?),
            )?;
            Ok(Value::Null)
        }
        "docker.compose_import" => {
            state.compose_import_file(i64_arg(payload, "endpointId")?, &text(payload, "path")?)?;
            Ok(Value::Null)
        }
        "docker.compose_import_engine" => {
            block(
                state.compose_import_engine(
                    i64_arg(payload, "endpointId")?,
                    &text(payload, "name")?,
                ),
            )?;
            Ok(Value::Null)
        }
        "docker.compose_forget" => {
            state.compose_forget(i64_arg(payload, "endpointId")?, i64_arg(payload, "id")?)?;
            Ok(Value::Null)
        }
        "docker.compose_action" => {
            block(state.compose_action(
                i64_arg(payload, "endpointId")?,
                &text(payload, "name")?,
                &text(payload, "action")?,
            ))?;
            Ok(Value::Null)
        }
        "docker.compose_remove" => {
            block(state.compose_remove(i64_arg(payload, "endpointId")?, &text(payload, "name")?))?;
            Ok(Value::Null)
        }
        "docker.compose_save" => {
            block(state.compose_save(
                i64_arg(payload, "endpointId")?,
                &text(payload, "name")?,
                &text(payload, "text")?,
            ))?;
            Ok(Value::Null)
        }
        "docker.compose_file" => ok(json!(block(
            state.compose_file(i64_arg(payload, "endpointId")?, &text(payload, "name")?)
        )?)),
        "docker.compose_logs" => ok(block(state.compose_logs(
            i64_arg(payload, "endpointId")?,
            &text(payload, "name")?,
            JsonPort::new(u64_arg(payload, "events")?),
        ))?),
        _ => Err(DockerError::new("unknown_command")),
    }
}

fn download(state: &DockerState, payload: &Value) -> Result<Value, DockerError> {
    let title = text(payload, "title")?;
    let paths = strings(payload, "paths")?;
    let Some(dest) = pick(title, true)? else {
        return Ok(Value::Null);
    };
    let endpoint_id = i64_arg(payload, "endpointId")?;
    let container_id = text(payload, "containerId")?;
    let names = block(async move {
        let mut names = Vec::with_capacity(paths.len());
        for path in paths {
            names.push(
                state
                    .copy_from_container(
                        endpoint_id,
                        &container_id,
                        &path,
                        std::path::Path::new(&dest),
                    )
                    .await?,
            );
        }
        Ok(names)
    })?;
    ok(names)
}

fn upload(state: &DockerState, payload: &Value) -> Result<Value, DockerError> {
    let title = text(payload, "title")?;
    let kind = text(payload, "kind")?;
    if kind != "file" && kind != "folder" {
        return Err(DockerError::new("invalid_input"));
    }
    let Some(source) = pick(title, kind == "folder")? else {
        return Ok(Value::Null);
    };
    let endpoint_id = i64_arg(payload, "endpointId")?;
    let container_id = text(payload, "containerId")?;
    let path = text(payload, "path")?;
    let copied = block(state.copy_to_container(
        endpoint_id,
        &container_id,
        std::path::Path::new(&source),
        &path,
    ))?;
    ok(copied)
}

fn pick(title: String, directory: bool) -> Result<Option<String>, DockerError> {
    if title.chars().count() > 80 {
        return Err(DockerError::new("invalid_input"));
    }
    let picked = host::pick(&title, directory, false).map_err(|_| DockerError::new("storage"))?;
    Ok(picked.and_then(|paths| paths.into_iter().next()))
}

fn export_endpoints(state: &DockerState, title: &str) -> Result<Value, DockerError> {
    if title.trim().is_empty() || title.chars().count() > 80 {
        return Err(DockerError::new("invalid_input"));
    }
    let Some(path) = host::save_file(title, "pixo-endpoints.json").map_err(|_| DockerError::new("storage"))? else {
        return Ok(json!(false));
    };
    let endpoints = state.list()?;
    let hosts = state.shared_hosts()?;
    let keys = hosts
        .iter()
        .map(|host| (host.id, host.username.clone(), host.host.clone(), host.port))
        .collect::<Vec<_>>();
    let body = super::bundle::export_endpoints(&endpoints, &keys)?;
    std::fs::write(&path, body).map_err(|_| DockerError::new("storage"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(json!(true))
}

fn import_endpoints(state: &DockerState, title: &str) -> Result<Value, DockerError> {
    if title.trim().is_empty() || title.chars().count() > 80 {
        return Err(DockerError::new("invalid_input"));
    }
    let Some(path) = pick(title.to_string(), false)? else {
        return Ok(Value::Null);
    };
    let meta = std::fs::metadata(&path).map_err(|_| DockerError::new("storage"))?;
    if !meta.is_file() {
        return Err(DockerError::new("invalid_input"));
    }
    if meta.len() > 1_048_576 {
        return Err(DockerError::new("too_large"));
    }
    let body = std::fs::read_to_string(&path).map_err(|_| DockerError::new("invalid_input"))?;
    let counts = state.import_bundle(&body)?;
    Ok(json!({
        "imported": counts.imported,
        "skipped": counts.skipped,
        "unmatched": counts.unmatched,
        "dropped": counts.dropped,
    }))
}

fn block<T>(
    future: impl std::future::Future<Output = Result<T, DockerError>>,
) -> Result<T, DockerError> {
    runtime::block(future)
}

fn search_endpoints(state: &DockerState, payload: &Value) -> Result<Value, DockerError> {
    if !state.status()?.enabled {
        return Ok(json!({ "items": [] }));
    }
    let query = payload
        .get("query")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let limit = payload
        .get("limit")
        .and_then(|value| value.as_u64())
        .unwrap_or(6)
        .clamp(1, 6) as usize;
    let mut endpoints = state.list()?;
    endpoints.sort_by(|left, right| {
        right
            .last_used_at
            .cmp(&left.last_used_at)
            .then_with(|| left.name.cmp(&right.name))
    });
    let items: Vec<Value> = endpoints
        .into_iter()
        .filter(|endpoint| {
            query.is_empty()
                || endpoint.name.to_lowercase().contains(&query)
                || endpoint
                    .host
                    .as_deref()
                    .is_some_and(|host| host.to_lowercase().contains(&query))
                || endpoint
                    .socket_path
                    .as_deref()
                    .is_some_and(|path| path.to_lowercase().contains(&query))
        })
        .take(limit)
        .map(|endpoint| {
            let subtitle = endpoint
                .host
                .clone()
                .or(endpoint.socket_path.clone())
                .unwrap_or_default();
            json!({
                "id": endpoint.id.to_string(),
                "title": endpoint.name,
                "subtitle": subtitle,
                "usedAt": endpoint.last_used_at,
                "hostId": endpoint.id,
            })
        })
        .collect();
    Ok(json!({ "items": items }))
}

fn ok<T: serde::Serialize>(value: T) -> Result<Value, DockerError> {
    serde_json::to_value(value).map_err(|_| DockerError::new("storage"))
}

fn text(payload: &Value, key: &str) -> Result<String, DockerError> {
    payload
        .get(key)
        .and_then(|value| value.as_str())
        .map(str::to_string)
        .ok_or_else(|| DockerError::new("invalid_input"))
}

fn optional_text(payload: &Value, key: &str) -> Option<String> {
    payload
        .get(key)
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn bool_arg(payload: &Value, key: &str) -> Result<bool, DockerError> {
    payload
        .get(key)
        .and_then(|value| value.as_bool())
        .ok_or_else(|| DockerError::new("invalid_input"))
}

fn i64_arg(payload: &Value, key: &str) -> Result<i64, DockerError> {
    payload
        .get(key)
        .and_then(|value| value.as_i64())
        .ok_or_else(|| DockerError::new("invalid_input"))
}

fn u64_arg(payload: &Value, key: &str) -> Result<u64, DockerError> {
    payload
        .get(key)
        .and_then(|value| value.as_u64())
        .ok_or_else(|| DockerError::new("invalid_input"))
}

fn u32_arg(payload: &Value, key: &str) -> Result<u32, DockerError> {
    u64_arg(payload, key)
        .and_then(|value| u32::try_from(value).map_err(|_| DockerError::new("invalid_input")))
}

fn strings(payload: &Value, key: &str) -> Result<Vec<String>, DockerError> {
    payload
        .get(key)
        .and_then(|value| value.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .ok_or_else(|| DockerError::new("invalid_input"))
}

fn u32s(payload: &Value, key: &str) -> Result<Vec<u32>, DockerError> {
    let items = payload
        .get(key)
        .and_then(|value| value.as_array())
        .ok_or_else(|| DockerError::new("invalid_input"))?;
    items
        .iter()
        .map(|item| {
            item.as_u64()
                .and_then(|value| u32::try_from(value).ok())
                .ok_or_else(|| DockerError::new("invalid_input"))
        })
        .collect()
}

fn json_arg<T: serde::de::DeserializeOwned>(payload: &Value, key: &str) -> Result<T, DockerError> {
    serde_json::from_value(payload.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|_| DockerError::new("invalid_input"))
}
