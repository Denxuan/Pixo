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
    ("formats", "格式转换", "Data converter"),
    ("model", "JSON 生成实体类", "JSON to model"),
    ("sql", "SQL 格式化", "SQL formatter"),
    ("path", "JSONPath 查询", "JSONPath query"),
    ("diff", "文本对比", "Text diff"),
    ("text", "批量文本处理", "Batch text"),
    ("codec", "URL 与 Unicode", "URL & Unicode"),
    ("radix", "进制转换", "Integer bases"),
    ("storage", "存储单位换算", "Storage units"),
    ("cidr", "IPv4 网段计算", "IPv4 CIDR"),
    ("dates", "日期与时区", "Date & time zones"),
    ("lookup", "HTTP 与 MIME 查询", "HTTP & MIME lookup"),
    ("file", "文件摘要与编码", "File digest & encoding"),
    ("certificate", "证书查看", "Certificate viewer"),
    ("qr", "二维码", "QR code"),
];

pub fn handle(payload: &Value) -> Result<Value, ()> {
    let kind = payload.get("kind").and_then(|value| value.as_str()).unwrap_or("menu");
    if kind == "activate" {
        return activate(payload);
    }
    if !enabled() {
        return Ok(json!({ "enabled": false }));
    }
    let mut result = menu(payload);
    // The host displays at most twelve tray entries. Search uses the full index.
    if let Some(items) = result["items"].as_array_mut() {
        items.truncate(12);
    }
    Ok(result)
}

pub fn search(payload: &Value) -> Value {
    let query = payload["query"].as_str().unwrap_or("").trim().to_lowercase();
    if query.is_empty() || !enabled() {
        return json!({ "items": [] });
    }
    let labels = menu(payload);
    let mut items = Vec::new();
    for (index, (id, zh, en)) in TOOLS.iter().enumerate() {
        let aliases = match *id {
            "formats" => "json yaml yml xml csv properties env",
            "model" => "java typescript go rust struct entity",
            "sql" => "mysql postgres",
            "path" => "jsonpath",
            "diff" => "compare 对比 差异",
            "text" => "去重 排序 驼峰 正则替换 snake camel crlf",
            "codec" => "url unicode 转义",
            "radix" => "hex binary",
            "storage" => "mb gb kib mib",
            "cidr" => "ip 子网 掩码",
            "dates" => "timezone 时间差",
            "lookup" => "http mime 状态码",
            "file" => "hash sha256 sha512 摘要 编码",
            "certificate" => "pem x509 tls ssl",
            "qr" => "qrcode 扫码",
            _ => "",
        };
        if aliases.contains(&query) || [id, zh, en].iter().any(|text| text.to_lowercase().contains(&query)) {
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
        assert_eq!(items.len(), super::TOOLS.len());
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
