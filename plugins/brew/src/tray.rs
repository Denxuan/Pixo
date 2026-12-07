use serde_json::{Value, json};

use super::host;
use super::service::{self, menu_busy, menu_upgrade};

pub fn handle(payload: &Value) -> Result<Value, ()> {
    let kind = payload.get("kind").and_then(|value| value.as_str()).unwrap_or("menu");
    if kind == "activate" {
        return activate(payload);
    }
    let Some(state) = service::state() else {
        return Ok(json!({ "enabled": false }));
    };
    let Some(count) = state.updatable_count() else {
        return Ok(json!({ "enabled": false }));
    };
    Ok(menu(payload, count, menu_busy()))
}

fn activate(payload: &Value) -> Result<Value, ()> {
    match payload.get("item").and_then(|value| value.as_str()).unwrap_or("") {
        "open" => host::show()?,
        "upgrade" => menu_upgrade(&text(payload.get("labels"), "password", zh(payload), PASSWORD_ZH, PASSWORD_EN)),
        _ => return Err(()),
    }
    Ok(Value::Null)
}

fn menu(payload: &Value, count: u32, busy: bool) -> Value {
    let labels = payload.get("labels");
    let zh = zh(payload);
    let mut items = Vec::new();
    if count > 0 {
        items.push(json!({
            "id": "upgrade",
            "title": fill(&text(labels, "upgrade", zh, UPGRADE_ZH, UPGRADE_EN), count),
            "enabled": !busy,
        }));
    }
    items.push(json!({
        "id": "open",
        "title": text(labels, "open", zh, OPEN_ZH, OPEN_EN),
        "enabled": true,
    }));
    let title_key = if count > 0 { "count" } else { "title" };
    let title_zh = if count > 0 { COUNT_ZH } else { TITLE };
    let title_en = if count > 0 { COUNT_EN } else { TITLE };
    let mut menu = json!({
        "title": fill(&text(labels, title_key, zh, title_zh, title_en), count),
        "enabled": true,
        "items": items,
    });
    if count > 0 {
        menu["tooltip"] = json!(fill(&text(labels, "tooltip", zh, TOOLTIP_ZH, TOOLTIP_EN), count));
    }
    menu
}

fn zh(payload: &Value) -> bool {
    payload
        .get("language")
        .and_then(|value| value.as_str())
        .unwrap_or("zh-CN")
        .to_ascii_lowercase()
        .starts_with("zh")
}

fn text(labels: Option<&Value>, key: &str, zh: bool, zh_text: &str, en_text: &str) -> String {
    labels
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(if zh { zh_text } else { en_text })
        .to_string()
}

fn fill(template: &str, count: u32) -> String {
    template.replace("{count}", &count.to_string())
}

const TITLE: &str = "Homebrew";
const COUNT_ZH: &str = "Homebrew · {count}";
const COUNT_EN: &str = "Homebrew · {count}";
const UPGRADE_ZH: &str = "全部升级 · {count}";
const UPGRADE_EN: &str = "Upgrade all · {count}";
const OPEN_ZH: &str = "打开 Homebrew";
const OPEN_EN: &str = "Open Homebrew";
const TOOLTIP_ZH: &str = "Homebrew {count}";
const TOOLTIP_EN: &str = "Homebrew {count}";
const PASSWORD_ZH: &str = "Pixo 需要你的密码，才能让 Homebrew 完成这次更改。";
const PASSWORD_EN: &str = "Pixo needs your password so Homebrew can finish this change.";

#[cfg(test)]
mod tests {
    use super::menu;
    use serde_json::json;

    #[test]
    fn a_quiet_homebrew_menu_offers_the_page() {
        let menu = menu(&json!({ "language": "zh-CN" }), 0, false);
        assert_eq!(menu["title"], "Homebrew");
        assert!(menu.get("tooltip").is_none());
        assert_eq!(menu["items"][0]["id"], "open");
        assert_eq!(menu["items"][0]["title"], "打开 Homebrew");
        assert_eq!(menu["items"].as_array().map(|items| items.len()), Some(1));
    }

    #[test]
    fn updates_add_an_upgrade_action_and_a_count() {
        let menu = menu(&json!({ "language": "en" }), 3, true);
        assert_eq!(menu["title"], "Homebrew · 3");
        assert_eq!(menu["tooltip"], "Homebrew 3");
        assert_eq!(menu["items"][0]["id"], "upgrade");
        assert_eq!(menu["items"][0]["title"], "Upgrade all · 3");
        assert_eq!(menu["items"][0]["enabled"], false);
        assert_eq!(menu["items"][1]["id"], "open");
        assert_eq!(menu["items"][1]["title"], "Open Homebrew");
    }

    #[test]
    fn supplied_labels_replace_the_fallback_copy() {
        let menu = menu(
            &json!({
                "language": "zh-CN",
                "labels": { "count": "可更新 {count}", "upgrade": "升级 {count}", "open": "查看", "tooltip": "还有 {count}" }
            }),
            2,
            false,
        );
        assert_eq!(menu["title"], "可更新 2");
        assert_eq!(menu["tooltip"], "还有 2");
        assert_eq!(menu["items"][0]["title"], "升级 2");
        assert_eq!(menu["items"][0]["enabled"], true);
        assert_eq!(menu["items"][1]["title"], "查看");
    }
}
