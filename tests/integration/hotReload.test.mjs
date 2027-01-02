import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeAll, expect, test, vi } from "vitest";
import { discardCandidate, invalidatePluginSurfaces, loadPluginSurface, prepareCandidate } from "@/plugins/surface";
import { createFixture, createLibrary } from "./fixture.mjs";
import { buildHost, startHost } from "./host.mjs";

let executable;
beforeAll(() => { executable = buildHost(); });

const environment = { t: key => key, navigate() {}, i18n: { addResourceBundle() {} } };

// Run the real registrar for every candidate, including concurrent builds.
async function check(host, id, next) {
  const { source } = await host.request("candidate", next, id);
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValueOnce(
    "data:text/javascript," + encodeURIComponent(source),
  );
  try {
    await prepareCandidate(id, next, source, environment);
  } catch (error) {
    await host.request("reject", next, id);
    if (error.message !== "intentional registration failure") throw error;
    return;
  } finally {
    url.mockRestore();
  }
  await host.request("accept", next, id);
  return source;
}

test("one host discovers, updates, rolls back, removes and rediscovers a local plugin", async () => {
  const fixture = createFixture();
  const { id } = fixture;
  let host;
  let revision = 0;
  let active;
  let activeSource;
  let candidateSource;
  const staged = new Set();

  // Read real scheduler state instead of assuming how long Cargo or the watcher needs.
  async function waitFor(expected) {
    const started = Date.now();
    const until = started + 45000;
    let row;
    while (Date.now() < until) {
      row = (await host.request("list")).find(item => item.id === id);
      if (expected === "removed" && !row) return;
      if (row && row.revision > revision) {
        if (row.state === "checking" && !staged.has(row.revision)) {
          staged.add(row.revision);
          candidateSource = await check(host, id, row.revision);
        }
        if (row.state === "ready" || row.state === "failed") {
          expect(row.state, row.error || row.log).toBe(expected);
          revision = row.revision;
          console.info(`Revision ${revision} · ${expected} · ${Date.now() - started} ms`);
          expect(await host.request("changes")).toEqual(expected === "ready" ? [id] : []);
          if (expected === "ready") {
            invalidatePluginSurfaces(id);
            const records = await host.request("installed");
            expect(records).toHaveLength(1);
            active = records[0];
            expect(active).toMatchObject({ id, workspace: true, workspaceRevision: revision, ready: true });
            activeSource = await host.request("ui");
            expect(staged.has(revision)).toBe(true);
            expect(activeSource).toBe(candidateSource);
          } else {
            discardCandidate(revision);
          }
          return row;
        }
      }
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${expected}: ${JSON.stringify(row)}`);
  }

  async function verify(native, page) {
    expect(await host.request("call")).toBe(native);
    expect(await host.request("ui")).toBe(activeSource);
    expect(await host.request("installed")).toEqual([active]);
    const result = await loadPluginSurface(active, environment);
    expect(result.status).toBe("ready");
    expect(result.surface.Page()).toBe(page);
  }

  async function remove() {
    fixture.remove();
    await waitFor("removed");
    expect(await host.request("changes")).toEqual([id]);
    invalidatePluginSurfaces(id);
    expect(await host.request("installed")).toEqual([]);
    expect(await host.request("ui")).toBeNull();
    await expect(host.request("call")).rejects.toThrow("not_loaded");
  }

  try {
    fixture.setup();
    host = startHost(executable, fixture);
    await host.ready();
    expect(await host.request("installed")).toEqual([]);
    fixture.add(1, { descendants: true });
    await waitFor("ready");
    expect(revision, "creating Cargo.lock must not cause a second build").toBe(1);
    await verify(1, 1);

    await host.request("reload");
    await waitFor("ready");
    await verify(1, 1);

    const original = fixture.pid();
    fixture.ui(2);
    await waitFor("ready");
    expect(fixture.starts()).toEqual([1, 1]);
    await verify(1, 2);
    expect(fixture.pid()).toBe(original);
    fixture.native(2);
    await waitFor("ready");
    await verify(2, 2);

    const running = fixture.pid();
    const runningChild = fixture.childPid();
    expect(exited(original)).toBe(true);
    fixture.native(3, { failStart: true });
    expect((await waitFor("failed")).error).toBe("load");
    expect(exited(fixture.pid())).toBe(true);
    await assertExited(fixture.childPid());
    expect(exited(runningChild)).toBe(false);
    expect(exited(running)).toBe(false);
    await verify(2, 2);

    fixture.write("src/lib.rs", 'compile_error!("intentional native failure");');
    expect((await waitFor("failed")).error).toContain("intentional native failure");
    await verify(2, 2);

    // The new library exists, but its matching frontend did not build.
    fixture.native(3);
    fixture.write("ui/index.ts", "export function register( {");
    expect((await waitFor("failed")).error).toContain("index.ts");
    await expect(host.request("reload")).rejects.toThrow("rebuild_required");
    await verify(2, 2);

    fixture.write("ui/index.ts", 'export function register(){ throw Error("intentional registration failure") }');
    expect((await waitFor("failed")).error).toBe("ui_registration_failed");
    await verify(2, 2);

    expect(fixture.starts()).toEqual([1, 1, 2]);
    fixture.ui(3);
    await waitFor("ready");
    await verify(3, 3);
    const previous = revision;
    for (const version of [4, 5, 6]) fixture.ui(version);
    await waitFor("ready");
    expect(revision).toBe(previous + 1);
    await verify(3, 6);

    await remove();
    fixture.add(7);
    await waitFor("ready");
    await verify(7, 7);
    expect(fixture.starts()).toEqual([1, 1, 2, 3, 7]);
    await remove();
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  } finally {
    invalidatePluginSurfaces(id);
    for (const token of staged) discardCandidate(token);
    try { await host?.stop(); } finally { fixture.cleanup(); }
  }
});

// A single reader drives acknowledgements for all IDs in the same host process.
async function inWorkspace(run) {
  const workspace = createFixture();
  const plugins = [workspace];
  const staged = new Set();
  let host;
  const create = shared => {
    const plugin = createFixture(workspace.root, shared);
    plugins.push(plugin);
    return plugin;
  };
  async function until(label, condition) {
    const deadline = Date.now() + 60000;
    let rows;
    while (Date.now() < deadline) {
      rows = await host.request("list");
      for (const row of rows) {
        if (row.state === "failed") throw new Error(row.error || row.log);
        if (row.state === "checking" && !staged.has(row.revision)) {
          staged.add(row.revision);
          await check(host, row.id, row.revision);
        }
      }
      if (condition(rows)) return rows;
      await sleep(80);
    }
    throw new Error(`Timeout waiting for ${label}: ${JSON.stringify(rows)}`);
  }
  try {
    workspace.setup();
    host = startHost(executable, workspace);
    await host.ready();
    await run({ workspace, create, host, until, staged });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  } finally {
    for (const plugin of plugins) {
      plugin.release();
      invalidatePluginSurfaces(plugin.id);
    }
    for (const revision of staged) discardCandidate(revision);
    try { await host?.stop(); } finally { workspace.cleanup(); }
  }
}

test("two real Cargo builds overlap while a third waits for a free slot", () =>
  inWorkspace(async ({ workspace, create, host, until }) => {
    const plugins = [workspace, create(), create()];
    for (const [index, plugin] of plugins.entries()) {
      plugin.add(index + 1, { blocked: true });
    }
    const rows = await until("two build scripts", rows => {
      expect(rows.filter(row => row.state === "building").length).toBeLessThanOrEqual(2);
      return plugins.filter(p => p.entered()).length === 2;
    });
    expect(rows).toHaveLength(2);
    const [first, second] = plugins.filter(p => p.entered());
    const third = plugins.find(p => !p.entered());
    first.release();
    await until("queued plugin to start", rows => third.entered() &&
      rows.some(row => row.id === first.id && row.state === "ready"));
    expect(await host.request("changes")).toEqual([first.id]);
    second.release();
    third.release();
    await until("all publications", rows => rows.length === 3 && rows.every(row => row.state === "ready"));
    expect((await host.request("changes")).sort()).toEqual([second.id, third.id].sort());
    for (const [index, plugin] of plugins.entries()) {
      expect(await host.request("call", 0, plugin.id)).toBe(index + 1);
      expect(plugin.starts()).toEqual([index + 1]);
    }
  }));

test("a shared Cargo edit updates direct and transitive consumers only", () =>
  inWorkspace(async ({ workspace, create, host, until }) => {
    const library = createLibrary(workspace.root);
    const direct = create(library);
    const indirect = create(createLibrary(workspace.root, library));
    const dependents = [direct, indirect];
    workspace.add(9);
    for (const plugin of dependents) plugin.add(1);
    const before = await until("initial builds", rows => rows.length === 3 && rows.every(r => r.state === "ready"));
    expect((await host.request("changes")).sort()).toEqual([workspace.id, direct.id, indirect.id].sort());
    for (const plugin of dependents) expect(await host.request("call", 0, plugin.id)).toBe(1);
    const revisions = new Map(before.map(row => [row.id, row.revision]));
    library.update(123);
    const after = await until("dependent rebuilds", rows => rows.length === 3 && rows.every(row =>
      row.state === "ready" && (row.id === workspace.id || row.revision > revisions.get(row.id))));
    expect(after.find(row => row.id === workspace.id).revision).toBe(revisions.get(workspace.id));
    expect((await host.request("changes")).sort()).toEqual(dependents.map(p => p.id).sort());
    expect(await host.request("call")).toBe(9);
    expect(workspace.starts()).toEqual([9]);
    for (const plugin of dependents) {
      expect(await host.request("call", 0, plugin.id)).toBe(123);
      expect(plugin.starts()).toHaveLength(2);
    }
  }));

test("removing a plugin during compilation invalidates the old build even after identical restoration", () =>
  inWorkspace(async ({ workspace, host, until, staged }) => {
    workspace.add(1);
    await until("first version", rows => rows[0]?.state === "ready");
    expect(await host.request("changes")).toEqual([workspace.id]);
    workspace.blockBuild();
    const [building] = await until("Cargo entry", rows => rows[0]?.state === "building" && workspace.entered());
    expect(await host.request("call")).toBe(1);
    // Preserve timestamps so comparing source snapshots alone cannot pass this test.
    workspace.withdraw();
    await until("unload during build", rows => rows.length === 0);
    expect(await host.request("changes")).toEqual([workspace.id]);
    expect(await host.request("installed")).toEqual([]);
    expect(await host.request("ui")).toBeNull();
    await expect(host.request("call")).rejects.toThrow("not_loaded");
    workspace.restore();
    workspace.release();
    await until("fresh build after restoration", rows =>
      rows[0]?.state === "ready" && rows[0].revision > building.revision);
    expect(staged.has(building.revision), "the withdrawn build reached UI validation").toBe(false);
    expect(await host.request("changes")).toEqual([workspace.id]);
    expect(workspace.starts()).toEqual([1, 1]);
    expect(await host.request("call")).toBe(1);
  }));

test("deleting a first build cannot publish a ghost plugin or leak a worker slot", () =>
  inWorkspace(async ({ workspace, create, host, until, staged }) => {
    workspace.add(1, { blocked: true });
    const [building] = await until("first build", rows => rows[0]?.state === "building" && workspace.entered());
    workspace.removeDuringBuild();
    await until("removed before first publication", rows => !rows.length);
    expect(await host.request("changes")).toEqual([]);

    // Two blocked peers can only enter together once the removed worker exits.
    const peers = [create(), create()];
    for (const peer of peers) peer.add(2, { blocked: true });
    await until("one remaining slot", () => peers.some(p => p.entered()));
    expect(peers.filter(p => p.entered())).toHaveLength(1);
    workspace.release();
    await until("both slots available", () => peers.every(p => p.entered()));
    workspace.remove();
    for (const peer of peers) peer.release();
    await until("remaining plugins ready", rows => rows.length === 2 && rows.every(row => row.state === "ready"));
    expect(staged.has(building.revision)).toBe(false);
    const ids = peers.map(p => p.id).sort();
    expect((await host.request("changes")).sort()).toEqual(ids);
    expect((await host.request("installed")).map(item => item.id).sort()).toEqual(ids);
    expect(await host.request("ui")).toBeNull();
    await expect(host.request("call")).rejects.toThrow("not_loaded");
  }));

function exited(pid) {
  try { process.kill(pid, 0); return false; }
  catch (error) { return error.code === "ESRCH"; }
}

async function assertExited(pid) {
  await vi.waitFor(() => expect(exited(pid), `PID ${pid} still alive`).toBe(true), { timeout: 3000 });
}

const rounds = Number(process.env.PIXO_STRESS_ROUNDS ?? 8);
test("stress repeated plugin creation, burst edits and removal", { timeout: 60000 * rounds + 60000 }, async () => {
  expect(Number.isSafeInteger(rounds) && rounds >= 4).toBe(true);
  const navigate = vi.spyOn(environment, "navigate");
  try {
    await inWorkspace(async ({ workspace, create, host, until, staged }) => {
      let baseline;
      for (let round = 0; round < rounds; round++) {
        const plugin = round % 2 ? create() : workspace;
        const { id, root } = plugin;
        const runtime = join(root, "runtime");
        const request = action => host.request(action, 0, id);
        let revision = 0;
        async function probe(expected) {
          expect(await request("changes")).toEqual([id]);
          expect(await request("pulse")).toBe(expected);
          navigate.mockClear();
          process.emit("pixo-test-pulse");
          expect(navigate).toHaveBeenCalledTimes(expected);
          expect(process.listenerCount("pixo-test-pulse")).toBe(expected);
        }
        let previous, previousChild;
        async function verify(version) {
          const [row] = await until("stress publication", rows =>
            rows[0]?.id === id && rows[0].state === "ready" && rows[0].revision > revision);
          revision = row.revision;
          invalidatePluginSurfaces(id);
          const [record] = await request("installed");
          const result = await loadPluginSurface(record, environment);
          expect(result.surface.Page()).toBe(version);
          expect(await request("call")).toBe(version);
          const pid = plugin.pid();
          expect(pid).toBeGreaterThan(0);
          expect(pid).not.toBe(host.pid);
          expect(exited(pid)).toBe(false);
          if (previous) expect(exited(previous)).toBe(true);
          if (previousChild) await assertExited(previousChild);
          previousChild = plugin.childPid();
          expect(previousChild).toBeGreaterThan(0);
          expect([pid, host.pid]).not.toContain(previousChild);
          expect(exited(previousChild)).toBe(false);
          previous = pid;
          expect(readdirSync(join(runtime, ".runtime", id))).toHaveLength(1);
          expect(await request("live_streams")).toBe(0);
          await request("open_unused");
          expect(await request("live_streams")).toBe(1);
          await probe(1);
          staged.delete(revision);
        }
        plugin.add(1, { resources: true, descendants: true });
        await verify(1);
        for (let v = 2; v <= 12; v++) {
          plugin.native(v);
          plugin.ui(v);
        }
        await verify(12);
        plugin.remove();
        await until("stress removal", rows => !rows.length);
        invalidatePluginSurfaces(id);
        expect(await request("installed")).toEqual([]);
        await probe(0);
        expect(await request("live_streams")).toBe(0);
        await assertExited(previousChild);
        expect(exited(previous)).toBe(true);
        const stops = readFileSync(join(runtime, "stops-" + id), "utf8").trim().split(/\s+/).map(Number);
        expect(stops).toEqual(plugin.starts());
        const slots = join(runtime, ".runtime", id);
        expect(existsSync(slots) ? readdirSync(slots) : []).toEqual([]);
        global.gc();
        const sample = { ...await request("resources"), heap: process.memoryUsage().heapUsed };
        console.info("Post-unload", round + 1, sample);
        if (round === 1) baseline = sample;
        if (!baseline) continue;
        expect(sample.threads).toBeLessThanOrEqual(baseline.threads + 2);
        expect(sample.handles).toBeLessThanOrEqual(baseline.handles + 3);
        expect(sample.rss).toBeLessThanOrEqual(baseline.rss + 32 * 1024 ** 2);
        if (process.platform === "darwin") {
          expect(sample.images).toBe(baseline.images);
          expect(sample.nativeHeap).toBeLessThanOrEqual(baseline.nativeHeap + 4 * 1024 ** 2);
        }
        expect(sample.heap).toBeLessThanOrEqual(baseline.heap + 8 * 1024 ** 2);
      }
    });
  } finally {
    navigate.mockRestore();
  }
});

test("worker crash and unresponsive stop leave the host and a sibling usable", () =>
  inWorkspace(async ({ workspace, create, host, until }) => {
    const sibling = create();
    workspace.add(1, { descendants: true });
    sibling.add(9, { descendants: true });
    const ready = revision => until("both workers", rows => rows.length === 2 &&
      rows.every(r => r.state === "ready") && rows.find(r => r.id === workspace.id).revision > revision)
      .then(rows => rows.find(r => r.id === workspace.id).revision);
    const initial = await ready(0);
    expect(workspace.pid()).not.toBe(sibling.pid());
    workspace.native(2, { crash: true });
    const crashed = await ready(initial);
    const pid = workspace.pid();
    const child = workspace.childPid();
    const siblingChild = sibling.childPid();
    expect(exited(child)).toBe(false);
    await expect(host.request("call")).rejects.toThrow("worker_exited");
    await until("crashed worker reaped", () => exited(pid));
    await assertExited(child);
    expect(exited(siblingChild)).toBe(false);
    expect((await host.request("installed")).find(r => r.id === workspace.id).ready).toBe(false);
    expect(await host.request("call", 0, sibling.id)).toBe(9);
    workspace.native(3, { hangStop: true });
    await ready(crashed);
    expect(await host.request("call")).toBe(3);
    const stuck = workspace.pid();
    const stuckChild = workspace.childPid();
    expect(exited(stuckChild)).toBe(false);
    workspace.remove();
    await until("forced worker shutdown", rows => rows.length === 1 && rows[0].id === sibling.id);
    expect(exited(stuck)).toBe(true);
    await assertExited(stuckChild);
    expect(exited(siblingChild)).toBe(false);
    expect(await host.request("call", 0, sibling.id)).toBe(9);
  }));

test("workers exit on pipe EOF when the host dies without sending stop", () =>
  inWorkspace(async ({ workspace, create, host, until }) => {
    const plugins = [workspace, create()];
    for (const plugin of plugins) plugin.add(1, { resources: true, descendants: true });
    await until("active workers", rows => rows.length === plugins.length && rows.every(r => r.state === "ready"));
    const pids = plugins.flatMap(plugin => [plugin.pid(), plugin.childPid()]);
    expect(new Set(pids).size).toBe(plugins.length * 2);
    expect(pids.every(pid => pid !== host.pid && !exited(pid))).toBe(true);
    await host.terminate();
    await vi.waitFor(() => expect(pids.every(exited)).toBe(true), { timeout: 10000 });
  }));

test("IPC forwards nested commands, binary streams and events across two workers", () =>
  inWorkspace(async ({ workspace, create, host, until }) => {
    const target = create();
    target.add(47);
    workspace.add(1, { resources: true, callTarget: target });
    await until("two responsive workers", rows => rows.length === 2 && rows.every(r => r.state === "ready"));
    expect(await host.request("bridge")).toEqual({ result: 47, bytes: [0, 255, 42], hits: 1 });
    const pid = workspace.pid();
    const old = target.pid();
    target.native(48);
    await until("replacement worker", rows => exited(old) &&
      rows.every(r => r.state === "ready") && target.pid() !== old);
    expect(workspace.pid()).toBe(pid);
    expect(await host.request("bridge")).toEqual({ result: 48, bytes: [0, 255, 42], hits: 1 });
  }));
