use serde_json::{Value, json};

use super::host;
use crate::state;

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
    let (enabled, sessions, hosts) = state::with_state(|ssh| {
        let enabled = ssh.tool_enabled().unwrap_or(false);
        let sessions = if enabled { ssh.session_count() } else { 0 };
        let hosts = if enabled {
            ssh.list().unwrap_or_default()
        } else {
            Vec::new()
        };
        Ok((enabled, sessions, hosts))
    })
    .unwrap_or((false, 0, Vec::new()));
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
    let shown: Vec<_> = hosts.iter().take(8).collect();
    if shown.is_empty() {
        items.push(json!({ "id": "empty", "title": text(labels, "empty", zh, "还没有主机", "No hosts yet"), "enabled": false }));
    } else {
        for host in shown {
            if host.id < 0 {
                continue;
            }
            items.push(json!({
                "id": host.id.to_string(),
                "title": menu_host_label(&host.name, &host.username, &host.host, host.port),
                "enabled": true,
            }));
        }
    }
    items.push(json!({ "id": "open", "title": text(labels, "open", zh, "全部主机", "All hosts"), "enabled": true }));
    let mut menu = json!({
        "title": text(labels, "title", zh, "主机", "Hosts"),
        "enabled": true,
        "items": items,
    });
    if sessions > 0 {
        let template = text(labels, "tooltip", zh, "SSH {count}", "SSH {count}");
        menu["tooltip"] = json!(template.replace("{count}", &sessions.to_string()));
    }
    Ok(menu)
}

fn activate(item: &str) -> Result<Value, ()> {
    if item == "open" {
        host::op("app:show", &json!({}))?;
    } else if let Ok(id) = item.parse::<i64>() {
        if id < 0 {
            return Err(());
        }
        host::op("app:show", &json!({ "hostId": id }))?;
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

fn menu_host_label(name: &str, username: &str, host: &str, port: u16) -> String {
    let host = host.trim();
    let address = if port == 22 {
        host.to_string()
    } else if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let name = name.trim();
    let username = username.trim();
    if name.is_empty() || name == host {
        if username.is_empty() {
            address
        } else {
            format!("{username}@{address}")
        }
    } else {
        let room = 48usize.saturating_sub(address.chars().count().saturating_add(1));
        let mut short: String = name.chars().take(room).collect();
        if name.chars().count() > room && room > 1 {
            short.pop();
            short.push('…');
        }
        if short.is_empty() {
            address
        } else {
            format!("{short} {address}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::menu_host_label;

    #[test]
    fn menu_host_label_keeps_the_address_beside_the_name() {
        assert_eq!(
            menu_host_label("build", "dev", "10.0.0.8", 22),
            "build 10.0.0.8"
        );
        assert_eq!(
            menu_host_label("build", "dev", "10.0.0.8", 2222),
            "build 10.0.0.8:2222"
        );
        assert_eq!(menu_host_label("", "dev", "10.0.0.8", 22), "dev@10.0.0.8");
        assert_eq!(
            menu_host_label("10.0.0.8", "dev", "10.0.0.8", 22),
            "dev@10.0.0.8"
        );
        assert_eq!(
            menu_host_label("edge", "root", "2001:db8::1", 2222),
            "edge [2001:db8::1]:2222"
        );
        let long = "名".repeat(40);
        let label = menu_host_label(&long, "dev", "192.168.1.20", 22);
        assert!(label.ends_with(" 192.168.1.20"), "{label}");
        assert!(label.chars().count() <= 48, "{label}");
    }
}
