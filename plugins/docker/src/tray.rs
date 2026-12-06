use serde_json::{Value, json};

use crate::host;

pub fn handle(payload: &Value) -> Result<Value, ()> {
    let kind = payload
        .get("kind")
        .and_then(|value| value.as_str())
        .unwrap_or("menu");
    if kind == "activate" {
        return activate(
            payload
                .get("item")
                .and_then(|value| value.as_str())
                .unwrap_or(""),
        );
    }
    let (enabled, endpoints, links) = crate::with_state(|state| {
        let enabled = state.status().map(|status| status.enabled).unwrap_or(false);
        let endpoints = if enabled {
            state.list().unwrap_or_default()
        } else {
            Vec::new()
        };
        Ok((enabled, endpoints, state.link_count()))
    })
    .unwrap_or((false, Vec::new(), 0));
    if !enabled {
        return Ok(json!({ "enabled": false }));
    }
    let zh = payload
        .get("language")
        .and_then(|value| value.as_str())
        .unwrap_or("zh-CN")
        .to_ascii_lowercase()
        .starts_with("zh");
    let labels = payload.get("labels");
    let mut items = Vec::new();
    let shown: Vec<_> = endpoints.iter().take(8).collect();
    if shown.is_empty() {
        items.push(json!({ "id": "empty", "title": text(labels, "empty", zh, "还没有连接", "No connections yet"), "enabled": false }));
    } else {
        for endpoint in shown {
            if endpoint.id < 0 {
                continue;
            }
            items.push(
                json!({ "id": endpoint.id.to_string(), "title": endpoint.name, "enabled": true }),
            );
        }
    }
    items.push(json!({ "id": "open", "title": text(labels, "open", zh, "全部连接", "All connections"), "enabled": true }));
    let mut menu = json!({
        "title": text(labels, "title", zh, "Docker", "Docker"),
        "enabled": true,
        "items": items,
    });
    if links > 0 {
        let template = text(labels, "tooltip", zh, "Docker {count}", "Docker {count}");
        menu["tooltip"] = json!(template.replace("{count}", &links.to_string()));
    }
    Ok(menu)
}

fn activate(item: &str) -> Result<Value, ()> {
    if item == "open" {
        host::show(None)?;
    } else if let Ok(id) = item.parse::<i64>() {
        if id < 0 {
            return Err(());
        }
        host::show(Some(id))?;
    }
    Ok(Value::Null)
}

fn text(labels: Option<&Value>, key: &str, zh: bool, zh_text: &str, en_text: &str) -> String {
    labels
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(if zh { zh_text } else { en_text })
        .to_string()
}
