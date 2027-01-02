import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Both Cargo and the plugin protocol accept a lowercase alphanumeric identifier.
const randomId = () => "p" + randomBytes(10).toString("hex");

function dependency(crate) {
  return crate ? `[dependencies]\n${crate.id} = { path = "../${crate.id}" }\n` : "";
}

// A workspace-local Cargo library, optionally forwarding another local library.
export function createLibrary(root, upstream) {
  const id = randomId();
  const dir = join(root, "plugins", id);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "Cargo.toml"), `[package]
name = "${id}"
version = "1.0.0"
edition = "2021"
${dependency(upstream)}`);
  function update(version) {
    const expression = upstream ? `${upstream.id}::value()` : String(version);
    writeFileSync(join(dir, "src/lib.rs"), `pub fn value() -> u32 { ${expression} }\n`);
  }
  update(1);
  return { id, update };
}

export function createFixture(root = mkdtempSync(join(tmpdir(), "pixo-integration-")), shared) {
  const id = randomId();
  const dir = join(root, "plugins", id);
  const write = (path, text) => writeFileSync(join(dir, path), text);
  const remove = path => rmSync(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });

  function setup() {
    for (const folder of ["plugins", "scripts", "plugin-sdk"]) mkdirSync(join(root, folder));
    for (const script of ["build-plugins.mjs", "watch-plugins.mjs"]) {
      copyFileSync(resolve("scripts", script), join(root, "scripts", script));
    }
    // A junction needs no Windows developer-mode symlink privilege.
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  }

  let stress = false;
  let spawnChild = false;
  let target;
  function native(version, { failStart = false, crash = false, hangStop = false } = {}) {
    write("src/lib.rs", `
use std::ffi::{c_char, c_void, CString};
${stress ? `mod abi { include!(${JSON.stringify(resolve("plugins/abi/src/lib.rs").replaceAll("\\", "/"))}); }
static HOST: std::sync::OnceLock<&'static abi::HostFns> = std::sync::OnceLock::new();` : ""}
${stress ? `static WORKER: std::sync::Mutex<Option<(std::sync::mpsc::Sender<()>, std::thread::JoinHandle<()>)>> = std::sync::Mutex::new(None);` : ""}
#[no_mangle]
pub extern "C" fn pixo_plugin_start(_host: *const c_void) -> i32 {
    use std::io::Write;
    std::fs::write("runtime/pid-${id}", std::process::id().to_string()).unwrap();
    ${spawnChild ? `// Deliberately drop the handle without killing the subprocess.
    let child = std::process::Command::new(${JSON.stringify(process.execPath.replaceAll("\\", "/"))})
        .args(["-e", "setInterval(()=>{if(!require('fs').existsSync('runtime'))process.exit()},250);setTimeout(()=>process.exit(),120000)"])
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
        .spawn().unwrap();
    std::fs::write("runtime/child-${id}", child.id().to_string()).unwrap();` : ""}
    ${failStart ? "return 1;" : ""}
    ${stress ? `let host = unsafe { &*_host.cast::<abi::HostFns>() };
    let _ = HOST.set(host);
    // These callbacks must be serviced even before startup has returned.
    if unsafe { (host.data_dir)(host.user, std::ptr::null_mut(), 0) } != -1 { return 1; }
    let mut reply = std::ptr::null_mut();
    let status = unsafe { (host.op)(host.user, c"app:dependents".as_ptr(), cr#"{"hostId":1}"#.as_ptr(), &mut reply) };
    if status != 0 || reply.is_null() { return 1; }
    unsafe { (host.free)(reply) };` : ""}
    // The host runs with the isolated workspace as its working directory.
    let result = std::fs::OpenOptions::new().create(true).append(true).open("runtime/starts-${id}")
        .and_then(|mut file| writeln!(file, "${version}"));
    ${stress ? `let file = std::fs::File::open("runtime/starts-${id}").unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || { let _ = rx.recv(); drop(file); });
    *WORKER.lock().unwrap() = Some((tx, worker));` : ""}
    i32::from(result.is_err())
}
#[no_mangle]
pub extern "C" fn pixo_plugin_stop() {
    ${hangStop ? "std::thread::sleep(std::time::Duration::from_secs(60));" : ""}
    ${stress ? `use std::io::Write;
    if let Some((tx, worker)) = WORKER.lock().unwrap().take() {
        let _ = tx.send(());
        if worker.join().is_ok() {
            let _ = std::fs::OpenOptions::new().create(true).append(true).open("runtime/stops-${id}")
                .and_then(|mut file| writeln!(file, "${version}"));
        }
    }` : ""}
}
#[no_mangle]
pub unsafe extern "C" fn pixo_plugin_call(_: *const c_char, _payload: *const c_char, out: *mut *mut c_char) -> i32 {
    ${crash ? "std::process::exit(23);" : ""}
    ${stress ? `let host = HOST.get().unwrap();
    if (host.emit)(host.user, c"pulse".as_ptr(), c"{}".as_ptr()) != 0 { return 1; }
    if (host.stream)(host.user, 0, 0, [0,255,42].as_ptr(), 3) == 0 { return 1; }` : ""}
    ${target ? `let stream = std::ffi::CStr::from_ptr(_payload).to_str().unwrap().parse::<u64>().unwrap();
    if (host.stream)(host.user, stream, 0, [0,255,42].as_ptr(), 3) != 0 { return 1; }
    let mut reply = std::ptr::null_mut();
    let status = (host.op)(host.user, c"plugin:call".as_ptr(),
        cr#"{"id":"${target.id}","command":"${target.id}.status"}"#.as_ptr(), &mut reply);
    if status != 0 || reply.is_null() { return 1; }
    *out = std::ffi::CStr::from_ptr(reply).to_owned().into_raw();
    (host.free)(reply);
    return 0;` : ""}
    *out = CString::new((${shared ? `${shared.id}::value()` : version}).to_string()).unwrap().into_raw();
    0
}
#[no_mangle]
pub unsafe extern "C" fn pixo_plugin_free(value: *mut c_char) { drop(CString::from_raw(value)); }
`);
  }

  function ui(version) {
    write("ui/index.ts", `export function register(host) {
      ${stress ? `const handler = () => host.navigate("pulse");
      host.onCommit(() => process.on("pixo-test-pulse", handler));
      host.onDispose(() => process.off("pixo-test-pulse", handler));` : ""}
      return { Page: () => ${version} }; }`);
  }

  function add(version, { blocked = false, resources = false, descendants = false, callTarget } = {}) {
    spawnChild = descendants;
    target = callTarget;
    stress = resources;
    for (const folder of ["src", "ui"]) mkdirSync(join(dir, folder), { recursive: true });
    write("package.json", JSON.stringify({ private: true, type: "module" }));
    write("Cargo.toml", `[package]
name = "${id}"
version = "1.0.0"
edition = "2021"
[lib]
crate-type = ["cdylib"]
${dependency(shared)}`);
    write("vite.config.ts", `export default {
      build: { outDir: "target/ui", lib: { entry: "ui/index.ts", formats: ["es"], fileName: () => "ui.js" } }
    };`);
    native(version);
    ui(version);
    if (blocked) blockBuild();
    // Publish the manifest last so the watcher sees a complete directory.
    const main = { macos: `lib${id}.dylib`, windows: `${id}.dll`, linux: `lib${id}.so` };
    const label = { en: id, "zh-CN": id };
    write("plugin.json", JSON.stringify({
      manifestVersion: 1, name: id, version: "1.0.0", order: 1,
      displayName: label, description: label, engines: { pixo: "^1.0.0" },
      activationEvents: ["onStartupFinished"], platforms: Object.keys(main), main,
      browser: "ui.js", permissions: [], process: [],
      contributes: {
        views: [{ id, group: "more", icon: "CodeOutlined" }],
        commands: [{ command: id + ".status", title: "Status" }],
        events: stress ? [id + ".pulse"] : [],
        ...(stress && { menus: { tray: [{ command: id + ".status" }] } }),
      },
    }));
  }

  function starts() {
    return readFileSync(join(root, "runtime", "starts-" + id), "utf8").trim().split(/\s+/).map(Number);
  }

  // Synchronize with Cargo itself, outside watched source trees. Changing build.rs
  // forces a new build even when the plugin version has not changed.
  const gate = join(root, "runtime", "hold-" + id);
  const marker = join(root, "runtime", "entered-" + id);
  function blockBuild() {
    rmSync(marker, { force: true });
    writeFileSync(gate, "");
    write("build.rs", `
fn main() {
    use std::{fs, path::Path, thread, time::{Duration, Instant}};
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().parent().unwrap().join("runtime");
    let gate = dir.join("hold-${id}");
    if !gate.exists() { return; }
    fs::write(dir.join("entered-${id}"), "").unwrap();
    let start = Instant::now();
    while gate.exists() {
        assert!(start.elapsed() < Duration::from_secs(75), "test did not release build");
        thread::sleep(Duration::from_millis(30));
    }
}
`);
  }
  // Windows holds a lock on the working directory of a running compiler.
  // Withdrawing just the manifest there uses the same host removal path.
  const parked = join(root, "runtime", "parked-" + id);
  const entry = process.platform === "win32" ? join(dir, "plugin.json") : dir;
  return {
    id, root, setup, add, native, ui, write, starts, blockBuild,
    childPid: () => Number(readFileSync(join(root, "runtime", "child-" + id), "utf8")),
    pid: () => Number(readFileSync(join(root, "runtime", "pid-" + id), "utf8")),
    entered: () => existsSync(marker),
    release: () => rmSync(gate, { force: true }),
    withdraw: () => renameSync(entry, parked),
    restore: () => renameSync(parked, entry),
    removeDuringBuild: () => remove(entry),
    remove: () => remove(dir),
    cleanup: () => remove(root),
  };
}
