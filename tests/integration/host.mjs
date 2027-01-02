import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

// Ask Cargo for the executable path. This also works with custom target directories
// and Windows executable suffixes.
export function buildHost() {
  const result = spawnSync("cargo", [
    "build", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
    "--example", "hot_reload_host", "--features", "hot-reload-test",
    "--message-format=json-render-diagnostics",
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Cargo could not build the integration host");
  const artifact = result.stdout.trim().split("\n").map(line => JSON.parse(line))
    .find(item => item.target?.name === "hot_reload_host" && item.executable);
  if (!artifact) throw new Error("Missing integration host executable");
  return artifact.executable;
}

function deadline(promise, label, ms = 10000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out waiting for " + label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function startHost(executable, { root, id }) {
  const child = spawn(executable, [], {
    cwd: root, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    env: { ...process.env, CARGO_NET_OFFLINE: "true" },
  });
  // Compilation errors are expected in the rollback cases. Report them on failure only.
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", chunk => {
    diagnostics = (diagnostics + chunk).slice(-24000);
  });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  async function receive(label) {
    const line = await deadline(lines.next(), label);
    if (line.done) throw new Error("Host exited during " + label);
    return JSON.parse(line.value);
  }

  async function request(action, revision = 0, pluginId = id) {
    child.stdin.write(JSON.stringify({ action, id: pluginId, revision }) + "\n");
    const reply = await receive(action);
    if ("error" in reply) throw new Error(reply.error);
    return reply.value;
  }

  let terminated = false;
  return {
    pid: child.pid,
    request,
    diagnostics: () => diagnostics,
    async ready() {
      const { pid } = await receive("host startup");
      if (pid !== child.pid) throw new Error("Unexpected host process");
    },
    async terminate() {
      if (!child.kill("SIGKILL")) throw new Error("Cannot terminate integration host");
      await deadline(exited, "host termination");
      terminated = true;
    },
    async stop() {
      if (terminated) return;
      child.stdin.end();
      try {
        const [code] = await deadline(exited, "host shutdown", 5000);
        if (code !== 0) throw new Error("Host exited with code " + code);
      } finally {
        if (child.exitCode === null && !child.signalCode) {
          child.kill();
          await exited;
        }
      }
    },
  };
}
