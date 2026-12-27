use serde_json::{Value, json};

use super::host;

const TOOLS: &[(&str, &str, &str)] = &[
    ("timestamp", "时间戳转换", "Timestamp"),
    ("cron", "Cron 表达式", "Cron"),
    ("uuid", "UUID 生成器", "UUID generator"),
    ("password", "随机密码", "Password"),
    ("hmac", "HMAC", "HMAC"),
    ("jwt", "JWT 解码器", "JWT decoder"),
    ("base64", "Base64", "Base64"),
    ("cipher", "密码加解密", "Password encryption"),
    ("bcrypt", "Bcrypt", "Bcrypt"),
    ("rsa", "RSA 密钥对", "RSA key pair"),
    ("regex", "正则测试器", "Regular expression"),
    ("json", "JSON 对比", "JSON diff"),
];

pub fn handle(payload: &Value) -> Result<Value, ()> {
    let kind = payload.get("kind").and_then(|value| value.as_str()).unwrap_or("menu");
    if kind == "activate" {
        return activate(payload);
    }
    if !enabled() {
        return Ok(json!({ "enabled": false }));
    }
    Ok(menu(payload))
}

pub fn search(payload: &Value) -> Value {
    let query = payload["query"].as_str().unwrap_or("").trim().to_lowercase();
    if query.is_empty() || !enabled() {
        return json!({ "items": [] });
    }
    let labels = menu(payload);
    let mut items = Vec::new();
    for (index, (id, zh, en)) in TOOLS.iter().enumerate() {
        if [id, zh, en].iter().any(|text| text.to_lowercase().contains(&query)) {
            items.push(json!({
                "id": id, "title": labels["items"][index]["title"], "hostId": index + 1,
            }));
        }
    }
    json!({ "items": items })
}

fn activate(payload: &Value) -> Result<Value, ()> {
    let item = payload.get("item").and_then(|value| value.as_str()).unwrap_or("");
    let Some(index) = TOOLS.iter().position(|(id, _, _)| *id == item) else {
        return Err(());
    };
    host::show(index as i64 + 1)?;
    Ok(Value::Null)
}

fn enabled() -> bool {
    crate::state()
        .and_then(|app| app.status().ok())
        .and_then(|value| value.get("enabled").and_then(|item| item.as_bool()))
        .unwrap_or(false)
}

fn menu(payload: &Value) -> Value {
    let labels = payload.get("labels");
    let zh = payload
        .get("language")
        .and_then(|value| value.as_str())
        .unwrap_or("zh-CN")
        .to_ascii_lowercase()
        .starts_with("zh");
    let items: Vec<_> = TOOLS
        .iter()
        .map(|(id, zh_title, en_title)| {
            json!({
                "id": id,
                "title": text(labels, id, zh, zh_title, en_title),
                "enabled": true,
            })
        })
        .collect();
    json!({
        "title": text(labels, "title", zh, "开发者工具", "Developer tools"),
        "enabled": true,
        "items": items,
    })
}

fn text(labels: Option<&Value>, key: &str, zh: bool, zh_text: &str, en_text: &str) -> String {
    labels
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(if zh { zh_text } else { en_text })
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::menu;
    use serde_json::json;

    #[test]
    fn the_menu_lists_every_tool_in_order() {
        let menu = menu(&json!({ "language": "zh-CN" }));
        assert_eq!(menu["title"], "开发者工具");
        assert!(menu.get("tooltip").is_none());
        let items = menu["items"].as_array().unwrap();
        assert_eq!(items.len(), 12);
        assert_eq!(items[0]["id"], "timestamp");
        assert_eq!(items[0]["title"], "时间戳转换");
        assert_eq!(items[7]["id"], "cipher");
        assert_eq!(items[8]["title"], "Bcrypt");
        assert_eq!(items[11]["id"], "json");
        assert_eq!(items.iter().all(|item| item["enabled"] == true), true);
    }

    #[test]
    fn english_and_supplied_labels_replace_the_fallback() {
        let english = menu(&json!({ "language": "en" }));
        assert_eq!(english["title"], "Developer tools");
        assert_eq!(english["items"][5]["title"], "JWT decoder");
        let custom = menu(&json!({
            "language": "zh-CN",
            "labels": { "title": "工具", "jwt": "令牌" }
        }));
        assert_eq!(custom["title"], "工具");
        assert_eq!(custom["items"][5]["title"], "令牌");
        assert_eq!(custom["items"][0]["title"], "时间戳转换");
    }
}
