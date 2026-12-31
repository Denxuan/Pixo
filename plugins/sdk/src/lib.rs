use pixo_plugin_abi::{API_VERSION, HostFns};
use serde_json::{Value, json};
use std::{
    ffi::{CStr, CString, c_char},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
mod client;
mod environment;
mod host;
mod project;
mod runtime;
mod transfer;
type Result<T> = std::result::Result<T, &'static str>;
static OP: Mutex<()> = Mutex::new(());
/// # Safety
/// The host table must remain valid until the plugin stops.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_start(table: *const HostFns) -> i32 {
    if table.is_null() {
        return 1;
    }
    let api = unsafe { (*table).api };
    let size = unsafe { (*table).size };
    if api != API_VERSION || size < std::mem::size_of::<HostFns>() {
        return 1;
    }
    host::set_host(table);
    0
}

/// # Safety
/// The host must provide valid NUL-terminated inputs and a writable output pointer.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_call(
    command: *const c_char,
    payload: *const c_char,
    out: *mut *mut c_char,
) -> i32 {
    if out.is_null() {
        return 1;
    }
    unsafe { *out = std::ptr::null_mut() };
    let Some(command) = c_text(command) else {
        return 1;
    };
    let payload_text = c_text(payload).unwrap_or_else(|| "null".to_string());
    let payload: Value = serde_json::from_str(&payload_text).unwrap_or(Value::Null);
    let (code, value) = match std::panic::catch_unwind(|| dispatch(&command, &payload)) {
        Ok(Ok(result)) => (0, result),
        Ok(Err(code)) => (1, json!({"code":code})),
        Err(_) => (1, json!({"code":"failed"})),
    };
    let Ok(body) = serde_json::to_string(&value) else {
        return 1;
    };
    let Ok(text) = CString::new(body) else {
        return 1;
    };
    unsafe { *out = text.into_raw() };
    code
}

/// # Safety
/// Pass only null or a still-owned pointer returned by pixo_plugin_call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe { drop(CString::from_raw(ptr)) };
    }
}

/// # Safety
/// The host must finish all calls before unloading the plugin.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_stop() {
    host::set_host(std::ptr::null());
}

fn c_text(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .ok()
        .map(str::to_string)
}

struct Pending {
    path: PathBuf,
    request: Value,
    plan: Value,
    created: std::time::Instant,
}
static PLAN: Mutex<Option<Pending>> = Mutex::new(None);

fn tool(p: &Value) -> Result<&str> {
    p["tool"]
        .as_str()
        .filter(|s| {
            matches!(
                *s,
                "java" | "nodejs" | "go" | "maven" | "mvnd" | "rust" | "gradle"
            )
        })
        .ok_or("invalid")
}
fn validate_version(version: &str, optional: bool) -> Result<()> {
    if (!optional && version.is_empty())
        || version.len() > 100
        || version.starts_with(['.', '-'])
        || version.contains("..")
        || !version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".+-_".contains(&b))
    {
        return Err("invalid");
    }
    Ok(())
}

fn change(p: &Value, confirm: bool) -> Result<(&'static str, Value)> {
    let name = match p["action"].as_str() {
        Some("install") => "sdk_install",
        Some("uninstall") => "sdk_uninstall",
        Some("set_default") => "sdk_set_default",
        Some("update") => "sdk_update",
        Some("finish_update") => {
            let name = tool(p)?;
            let previous = p["previous"].as_str().ok_or("invalid")?;
            let version = p["version"].as_str().ok_or("invalid")?;
            validate_version(previous, false)?;
            validate_version(version, false)?;
            if previous == version
                || name == "rust"
                || (p["migrate"] == true && !matches!(name, "nodejs" | "maven"))
            {
                return Err("invalid");
            }
            return Ok((
                "sdk_finish_update",
                json!({"tool":name,"version":version,"previous":previous,"migrate":p["migrate"]==true,"prune":p["prune"]==true,"dry_run":!confirm,"confirm":confirm}),
            ));
        }
        _ => return Err("invalid"),
    };
    let version = p["version"].as_str().unwrap_or_default();
    validate_version(version, name == "sdk_update")?;
    Ok((
        name,
        json!({"tool":tool(p)?,"version":version,"set_default":p["setDefault"]==true && matches!(name,"sdk_install"|"sdk_update"),"dry_run":!confirm,"confirm":confirm}),
    ))
}
fn preview(path: &Path, p: &Value) -> Result<Value> {
    let (name, args) = change(p, false)?;
    if p["cleanup"] == true {
        if name != "sdk_uninstall" {
            return Err("invalid");
        }
        environment::guard_cleanup(path, p)?;
    }
    let data = client::call(path, name, args)?;
    let plan = if name == "sdk_update" {
        &data["items"][0]
    } else {
        &data
    };
    if plan["tool"] != p["tool"] || plan["version"].as_str().is_none_or(str::is_empty) {
        return Err("protocol");
    }
    Ok(plan.clone())
}

fn independent(command: &str) -> bool {
    matches!(
        command,
        "sdk.installed"
            | "sdk.available"
            | "sdk.updates"
            | "sdk.doctor"
            | "sdk.disk"
            | "sdk.folders"
            | "sdk.mirrors"
            | "sdk.notify"
    )
}
#[test]
fn only_stateless_queries_bypass_mutation_lock() {
    for cmd in [
        "sdk.installed",
        "sdk.available",
        "sdk.updates",
        "sdk.doctor",
        "sdk.disk",
    ] {
        assert!(independent(cmd));
    }
    for cmd in [
        "sdk.plan",
        "sdk.apply",
        "sdk.save_project",
        "sdk.select",
        "sdk.mirror",
        "sdk.set_enabled",
        "sdk.project",
    ] {
        assert!(!independent(cmd));
    }
}
fn dispatch(command: &str, p: &Value) -> Result<Value> {
    let root = host::data_dir()?;
    fs::create_dir_all(&root).map_err(|_| "storage")?;
    let off = root.join("disabled");
    if command == "sdk.status" {
        return Ok(json!({"enabled":!off.exists()}));
    }
    if matches!(command, "sdk.progress" | "sdk.cancel") {
        return transfer::status(command == "sdk.cancel");
    }
    let _guard = if independent(command) {
        None
    } else {
        Some(OP.try_lock().map_err(|_| "busy")?)
    };
    if command == "sdk.set_enabled" {
        let enabled = p["enabled"].as_bool().ok_or("invalid")?;
        if enabled {
            if off.exists() {
                fs::remove_file(off).map_err(|_| "storage")?
            }
        } else {
            fs::write(off, []).map_err(|_| "storage")?;
            project::clear();
            PLAN.lock().unwrap_or_else(|e| e.into_inner()).take();
        }
        host::emit("enabled", &enabled);
        return Ok(json!({"enabled":enabled}));
    }
    if off.exists() {
        return Err("disabled");
    }
    match command {
        "sdk.connect" => return runtime::connect(&root),
        "sdk.select" => return runtime::choose(&root),
        "sdk.reset" => {
            let file = root.join("executable.json");
            if file.exists() {
                fs::remove_file(file).map_err(|_| "storage")?
            }
            return runtime::connect(&root);
        }
        "sdk.bootstrap" if p["confirm"] == true => return runtime::bootstrap(&root),
        _ => {}
    }
    let path = runtime::find(&root)?.ok_or("missing")?;
    match command {
        "sdk.folders" | "sdk.pin" | "sdk.reopen" | "sdk.forget" => {
            environment::folders(&root, &path, command, p)
        }
        "sdk.mirrors" | "sdk.mirror" => environment::mirrors(p, command == "sdk.mirror"),
        "sdk.notify" => environment::notify(p),
        "sdk.disk" => environment::disk(&path),
        "sdk.export" => environment::export(&path),
        "sdk.import" => environment::import(),
        "sdk.installed" => client::call(&path, "sdk_list_installed", json!({})),
        "sdk.available" => client::call(&path, "sdk_available_versions", json!({"tool":tool(p)?})),
        "sdk.updates" => client::call(&path, "sdk_check_updates", json!({})),
        "sdk.doctor" => client::call(&path, "sdk_doctor", json!({})),
        "sdk.project" => match host::pick(true)? {
            Some(dir) => project::open(&path, dir),
            None => Ok(Value::Null),
        },
        "sdk.refresh_project" => project::open(&path, project::selected(p)?),
        "sdk.save_project" if p["confirm"] == true => project::save(&path, p),
        "sdk.plan" => {
            let plan = preview(&path, p)?;
            *PLAN.lock().unwrap_or_else(|e| e.into_inner()) = Some(Pending {
                path,
                request: p.clone(),
                plan: plan.clone(),
                created: std::time::Instant::now(),
            });
            Ok(plan)
        }
        "sdk.apply" if p["confirm"] == true => {
            let pending = PLAN
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take()
                .ok_or("expired")?;
            if pending.path != path
                || pending.request != p["request"]
                || pending.plan != p["plan"]
                || pending.created.elapsed().as_secs() > 300
                || preview(&path, &pending.request)? != pending.plan
            {
                return Err("expired");
            }
            let (name, args) = change(&pending.request, true)?;
            client::call(&path, name, args)
        }
        _ => Err("invalid"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finish_update_requires_bound_versions() {
        let mut request = json!({"action":"finish_update","tool":"nodejs","previous":"20.1.0","version":"22.2.0","migrate":true,"prune":true,"confirm":true,"path":"/tmp"});
        let (name, args) = change(&request, false).unwrap();
        assert_eq!(name, "sdk_finish_update");
        assert_eq!(args["dry_run"], true);
        assert_eq!(args["confirm"], false);
        assert!(args.get("path").is_none());
        assert_eq!(change(&request, true).unwrap().1["prune"], true);
        request["previous"] = json!("../bad");
        assert!(change(&request, true).is_err());
    }
    #[test]
    fn changes_are_scoped() {
        for v in ["../x", "a/b", "--help", "x y", ""] {
            assert!(change(&json!({"action":"install","tool":"java","version":v}), true).is_err());
        }
        assert!(change(&json!({"action":"update"}), true).is_err());
        assert!(change(&json!({"action":"exec","tool":"go"}), true).is_err());
        let (_,p)=change(&json!({"action":"install","tool":"java","version":"21-zulu","confirm":true,"path":"/bad"}),false).unwrap();
        assert_eq!(p["dry_run"], true);
        assert_eq!(p["confirm"], false);
        assert!(p.get("path").is_none());
    }
    #[test]
    #[ignore = "requires an existing SDK executable"]
    fn real_sdk() {
        let exe = runtime::find(Path::new(env!("CARGO_MANIFEST_DIR")))
            .unwrap()
            .unwrap();
        let info = client::call(&exe, "", json!({})).unwrap();
        assert_eq!(info["connected"], true);
        let items = client::call(&exe, "sdk_list_installed", json!({})).unwrap();
        let row = &items["items"][0];
        if row.is_object() {
            let plan = preview(
                &exe,
                &json!({"action":"set_default","tool":row["tool"],"version":row["version"]}),
            )
            .unwrap();
            assert_eq!(plan["version"], row["version"]);
        }
        let report = client::call(&exe, "sdk_doctor", json!({})).unwrap();
        assert!(report["checks"].is_array());
    }
}
