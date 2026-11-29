use serde_json::Value;

use super::model::{valid_token, Installed, Kind, Outdated};

pub fn parse_installed(body: &str) -> Result<Vec<Installed>, ()> {
    let value: Value = serde_json::from_str(body).map_err(|_| ())?;
    let mut packages = Vec::new();
    if let Some(formulae) = value.get("formulae").and_then(Value::as_array) {
        for formula in formulae {
            let Some(name) = text(formula, "name") else {
                continue;
            };
            if !valid_token(&name) {
                continue;
            }
            packages.push(Installed {
                kind: Kind::Formula,
                display_name: name.clone(),
                installed_version: formula_version(formula),
                pinned: formula.get("pinned").and_then(Value::as_bool).unwrap_or(false),
                app_name: None,
                dependencies: formula_dependencies(formula),
                requested: formula_requested(formula),
                name,
            });
        }
    }
    if let Some(casks) = value.get("casks").and_then(Value::as_array) {
        for cask in casks {
            let Some(name) = text(cask, "token") else {
                continue;
            };
            if !valid_token(&name) {
                continue;
            }
            packages.push(Installed {
                kind: Kind::Cask,
                display_name: cask_title(cask, &name),
                installed_version: cask_version(cask),
                pinned: cask.get("pinned").and_then(Value::as_bool).unwrap_or(false),
                app_name: first_app(cask),
                dependencies: cask_dependencies(cask),
                requested: true,
                name,
            });
        }
    }
    Ok(packages)
}

pub fn parse_outdated(body: &str, kind: Option<Kind>) -> Result<Vec<Outdated>, ()> {
    let value: Value = serde_json::from_str(body).map_err(|_| ())?;
    let mut packages = Vec::new();
    if kind != Some(Kind::Cask) {
        push_outdated(&mut packages, value.get("formulae"), Kind::Formula);
    }
    if kind != Some(Kind::Formula) {
        push_outdated(&mut packages, value.get("casks"), Kind::Cask);
    }
    Ok(packages)
}

pub fn parse_search(stdout: &str) -> Vec<String> {
    let mut names = Vec::new();
    for line in stdout.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("==>") || line.starts_with("Error:") {
            continue;
        }
        if valid_token(line) && !names.iter().any(|name| name == line) {
            names.push(line.to_string());
        }
    }
    names
}

pub fn search_is_empty(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("no formulae") || lower.contains("no casks") || lower.contains("did not match")
}

fn push_outdated(packages: &mut Vec<Outdated>, value: Option<&Value>, kind: Kind) {
    let Some(items) = value.and_then(Value::as_array) else {
        return;
    };
    for item in items {
        let Some(name) = text(item, "name").or_else(|| text(item, "token")) else {
            continue;
        };
        if !valid_token(&name) {
            continue;
        }
        packages.push(Outdated {
            kind,
            name,
            installed_version: first_version(item.get("installed_versions")),
            current_version: text(item, "current_version").unwrap_or_default(),
        });
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

fn formula_dependencies(formula: &Value) -> Vec<String> {
    let runtime = formula
        .get("installed")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| item.get("runtime_dependencies"))
        .and_then(Value::as_array);
    if let Some(items) = runtime {
        return unique_ids(items.iter().filter_map(|dep| {
            let direct = dep
                .get("declared_directly")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            if !direct {
                return None;
            }
            let name = text(dep, "full_name").or_else(|| text(dep, "name"))?;
            dependency_id(Kind::Formula, &name)
        }));
    }
    dependency_names(formula.get("dependencies"), Kind::Formula)
}

fn formula_requested(formula: &Value) -> bool {
    formula
        .get("installed")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| item.get("installed_on_request"))
        .and_then(Value::as_bool)
        .unwrap_or(true)
}

fn cask_dependencies(cask: &Value) -> Vec<String> {
    let Some(depends) = cask.get("depends_on") else {
        return Vec::new();
    };
    let mut ids = dependency_names(depends.get("formula"), Kind::Formula);
    ids.extend(dependency_names(depends.get("cask"), Kind::Cask));
    ids
}

fn dependency_names(value: Option<&Value>, kind: Kind) -> Vec<String> {
    let Some(value) = value else {
        return Vec::new();
    };
    match value {
        Value::String(name) => dependency_id(kind, name).into_iter().collect(),
        Value::Array(items) => unique_ids(items.iter().filter_map(|item| {
            item.as_str().and_then(|name| dependency_id(kind, name))
        })),
        _ => Vec::new(),
    }
}

fn dependency_id(kind: Kind, name: &str) -> Option<String> {
    let leaf = name.rsplit('/').next().unwrap_or(name);
    if !valid_token(leaf) {
        return None;
    }
    Some(format!("{}:{}", kind.as_str(), leaf))
}

fn unique_ids(ids: impl Iterator<Item = String>) -> Vec<String> {
    let mut out = Vec::new();
    for id in ids {
        if !out.iter().any(|item| item == &id) {
            out.push(id);
        }
    }
    out
}

fn formula_version(value: &Value) -> String {
    value
        .get("installed")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| text(item, "version"))
        .unwrap_or_default()
}

fn cask_version(value: &Value) -> String {
    match value.get("installed") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

fn cask_title(value: &Value, fallback: &str) -> String {
    match value.get("name") {
        Some(Value::Array(items)) => items
            .iter()
            .find_map(Value::as_str)
            .unwrap_or(fallback)
            .to_string(),
        Some(Value::String(text)) => text.clone(),
        _ => fallback.to_string(),
    }
}

fn first_app(value: &Value) -> Option<String> {
    let artifacts = value.get("artifacts")?.as_array()?;
    for artifact in artifacts {
        let apps = artifact.get("app")?.as_array()?;
        for app in apps {
            let Some(name) = app.as_str() else {
                continue;
            };
            if let Some(stripped) = name.strip_suffix(".app") {
                if !stripped.is_empty() {
                    return Some(stripped.to_string());
                }
            }
        }
    }
    None
}

fn first_version(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_json_keeps_formulae_casks_and_apps() {
        let body = r#"{
          "formulae": [{"name": "wget", "pinned": false, "installed": [{"version": "1.25.0"}]}],
          "casks": [{
            "token": "firefox",
            "name": ["Firefox"],
            "pinned": true,
            "installed": "133.0",
            "artifacts": [{"app": ["Firefox.app"], "target": "/Applications/Firefox.app"}]
          }]
        }"#;
        let packages = parse_installed(body).unwrap();
        assert_eq!(packages.len(), 2);
        assert_eq!(packages[0].name, "wget");
        assert_eq!(packages[0].installed_version, "1.25.0");
        assert_eq!(packages[1].display_name, "Firefox");
        assert!(packages[1].pinned);
        assert_eq!(packages[1].app_name.as_deref(), Some("Firefox"));
        assert!(packages[0].dependencies.is_empty());
        assert!(packages[0].requested);
    }

    #[test]
    fn installed_json_keeps_direct_dependencies() {
        let body = r#"{
          "formulae": [{
            "name": "git",
            "installed": [{
              "version": "2.47.0",
              "installed_on_request": true,
              "runtime_dependencies": [
                {"full_name": "homebrew/core/curl", "declared_directly": true},
                {"full_name": "ca-certificates", "declared_directly": false}
              ]
            }]
          }],
          "casks": [{
            "token": "ghostty",
            "name": ["Ghostty"],
            "installed": "1.0",
            "depends_on": {"formula": ["libyaml"], "cask": ["font-hack"]}
          }]
        }"#;
        let packages = parse_installed(body).unwrap();
        assert_eq!(packages[0].dependencies, vec!["formula:curl".to_string()]);
        assert!(packages[0].requested);
        assert_eq!(
            packages[1].dependencies,
            vec!["formula:libyaml".to_string(), "cask:font-hack".to_string()]
        );
    }

    #[test]
    fn outdated_json_reads_both_lists() {
        let body = r#"{
          "formulae": [{"name": "wget", "installed_versions": ["1.25.0"], "current_version": "1.25.1"}],
          "casks": [{"name": "firefox", "installed_versions": ["133"], "current_version": "134"}]
        }"#;
        let packages = parse_outdated(body, None).unwrap();
        assert_eq!(packages.len(), 2);
        assert_eq!(packages[1].kind, Kind::Cask);
        assert_eq!(packages[1].current_version, "134");
    }

    #[test]
    fn search_output_skips_headings_and_duplicates() {
        let stdout = "==> Formulae\nwget\nwget\nError: ignored\n==> Casks\n";
        assert_eq!(parse_search(stdout), vec!["wget".to_string()]);
        assert!(search_is_empty("Error: No formulae or casks found for query"));
    }
}
