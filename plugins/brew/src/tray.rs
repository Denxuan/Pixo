use std::collections::HashMap;

#[allow(dead_code)]
fn label(labels: Option<&HashMap<String, String>>, key: &str, fallback: &str) -> String {
    labels.and_then(|map| map.get(key)).cloned().filter(|text| !text.is_empty()).unwrap_or_else(|| fallback.to_string())
}

#[allow(dead_code)]
fn item_label(labels: Option<&HashMap<String, String>>, count: u32) -> String {
    if count == 0 {
        label(labels, "title", "Homebrew")
    } else {
        label(labels, "count", "Homebrew · {count}").replace("{count}", &count.to_string())
    }
}

#[allow(dead_code)]
fn upgrade_label(labels: Option<&HashMap<String, String>>, count: u32) -> String {
    label(labels, "upgrade", "全部升级 · {count}").replace("{count}", &count.to_string())
}

#[allow(dead_code)]
fn owns_tray_id(id: &str) -> bool {
    id == "tray-brew" || id == "tray-brew-upgrade"
}

#[cfg(test)]
mod tests {
    use super::{item_label, owns_tray_id, upgrade_label};

    #[test]
    fn brew_menu_hides_a_zero_count() {
        assert_eq!(item_label(None, 0), "Homebrew");
        assert_eq!(item_label(None, 3), "Homebrew · 3");
        assert_eq!(upgrade_label(None, 3), "全部升级 · 3");
    }

    #[test]
    fn brew_menu_ids_stay_with_the_plugin() {
        assert!(owns_tray_id("tray-brew"));
        assert!(owns_tray_id("tray-brew-upgrade"));
        assert!(!owns_tray_id("tray-docker-open"));
    }
}
