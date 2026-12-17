import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkoutId, monitor } from "./worktree-archive.mjs";
import { withLifecycleLock } from "./worktree-db.mjs";
import { demoOutput, devOptions, handleStop, requestStop } from "./worktree-dev.mjs";

test("Dev treats WhatsApp and PWA as independent flags in either order", () => {
  const both = { offline: false, preview: true, whatsapp: true };
  assert.deepEqual(devOptions(["--pwa", "--whatsapp"]), both);
  assert.deepEqual(devOptions(["--whatsapp", "--pwa"]), both);
  assert.deepEqual(devOptions(["--offline"]), { offline: true, preview: false, whatsapp: false });
  assert.deepEqual(devOptions([]), { offline: false, preview: false, whatsapp: false });
});

test("Dev rejects incompatible and unknown flags before launch", () => {
  for (const flag of ["--whatsapp", "--pwa"]) {
    assert.throws(() => devOptions(["--offline", flag]), /--offline cannot/);
    assert.throws(() => devOptions([flag, "--offline"]), /--offline cannot/);
  }
  assert.throws(() => devOptions(["--whatsapp", "--offine"]), /Dev supports/);
});

test("only a JSON array can enter the public demo environment", () => {
  assert.equal(demoOutput(' [{"eventId":"demo"}]\n'), '[{"eventId":"demo"}]');
  for (const output of ["", "null", "{}", '"text"', "private log\n[]", "[]\nprivate log"]) {
    assert.throws(() => demoOutput(output), error =>
      error.message.includes("JSON array") && !error.message.includes("private log"));
  }
});

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "booking-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a busy worktree blocks cleanup only for itself and releases the lock on failure", async t => {
  const dir = scratch(t);
  const other = scratch(t);
  await assert.rejects(withLifecycleLock(dir, async () => {
    await assert.rejects(withLifecycleLock(dir, () => assert.fail()), /in progress/);
    await withLifecycleLock(dir, () => assert.fail("duplicate watcher"), { skipBusy: true });
    assert.equal(await withLifecycleLock(other, () => true), true);
    throw Error("interrupted setup");
  }), /interrupted setup/);
  assert.equal(await withLifecycleLock(dir, () => true), true);
});

test("Settle leaves another thread's Dev alone and the owner waits for actual exit", async t => {
  const socket = join(scratch(t), "dev.sock");
  const child = Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, kill: signal => child.emit("signal", signal),
  });
  const server = createServer(client => handleStop(client, child, "owner"));
  server.listen(socket);
  await once(server, "listening");
  t.after(() => server.close());
  await assert.rejects(requestStop(connect(socket), "guest"), /Another thread/);
  assert.equal(child.listenerCount("exit"), 0);
  const sent = once(child, "signal");
  let done = false;
  const stop = requestStop(connect(socket), "owner").then(() => { done = true; });
  assert.deepEqual(await sent, ["SIGTERM"]);
  assert(!done);
  child.exitCode = 0;
  child.emit("exit");
  await stop;
  assert(done);
  // The archive watcher can connect just as Next finishes exiting.
  await requestStop(connect(socket), undefined);
});

function fixture(t) {
  const root = scratch(t);
  const checkout = join(root, "feature");
  const dir = join(root, checkoutId(checkout));
  mkdirSync(dir);
  const record = { checkout, project: "test", generation: "first", origin: "http://127.0.0.1:12345", instance: "example" };
  const state = join(dir, "state.json");
  writeFileSync(state, JSON.stringify({ instance: record.instance }));
  const register = () => writeFileSync(join(dir, "watch"), JSON.stringify(record));
  register();
  const before = process.cwd();
  const active = { active: new Set([checkout]), projectId: "test" };
  const absent = { active: new Set(), projectId: "test" };
  async function run(inspect, cleanup, until = 10) {
    let tick = 0;
    try {
      await monitor(root, cleanup, () => {
        if (++tick === until) throw Error("end of test");
      }, () => inspect(tick));
    } finally {
      process.chdir(before);
    }
  }
  return { root, record, active, absent, state, run, register };
}

test("restart remembers previously observed checkouts and ignores an unregistered replacement", async t => {
  const { run, active, absent, state } = fixture(t);
  let calls = 0;
  const cleanup = () => { calls++; unlinkSync(state); };
  await assert.rejects(run(() => active, cleanup, 1), /end of test/);
  await run(() => absent, cleanup);
  assert.equal(calls, 1);
  writeFileSync(state, JSON.stringify({ instance: "replacement" }));
  await run(() => absent, cleanup);
  assert.equal(calls, 1);
});

test("a shared checkout, missing CLI, or one absent snapshot cannot trigger cleanup", async t => {
  const { run, active, absent, state } = fixture(t);
  const errors = t.mock.method(console, "error", () => {});
  const snapshots = [absent, absent, active, absent, null, absent, active, absent, absent];
  let tick;
  const attempts = [];
  await run(i => {
    tick = i;
    if (!snapshots[i]) throw Error("CLI unavailable");
    return snapshots[i];
  }, (_, canRemove) => {
    attempts.push([tick, canRemove()]);
    unlinkSync(state);
  });
  assert.deepEqual(attempts, [[8, true]]);
  assert.equal(errors.mock.callCount(), 1);
});

test("a failed backup retries and a new registration vetoes removal", async t => {
  const { root, run, active, absent, record, register, state } = fixture(t);
  const errors = t.mock.method(console, "error", () => {});
  const checks = [];
  await run(i => i ? absent : active, (_, canRemove) => {
    checks.push(canRemove());
    if (checks.length === 1) {
      process.chdir(dirname(root));
      throw Error("Docker unavailable");
    }
    record.generation = "second";
    register();
    checks.push(canRemove());
    unlinkSync(state);
  });
  assert.deepEqual(errors.mock.calls.map(call => call.arguments.at(-1)), ["Docker unavailable"]);
  assert.deepEqual(checks, [true, true, false]);
});

test("one checkout can disappear while another stays active in the same project", async t => {
  const { root, run, record, active, state } = fixture(t);
  const other = join(root, "other");
  const dir = join(root, checkoutId(other));
  mkdirSync(dir);
  writeFileSync(join(dir, "state.json"), JSON.stringify({ instance: "example" }));
  writeFileSync(join(dir, "watch"), JSON.stringify({ ...record, checkout: other, generation: "other" }));
  const both = { ...active, active: new Set([record.checkout, other]) };
  const archived = [];
  await assert.rejects(run(i => i ? active : both, (target, canRemove) => {
    if (canRemove()) archived.push(target.checkout);
    unlinkSync(join(target.dir, "state.json"));
  }, 4), /end of test/);
  assert.deepEqual(archived, [other]);
  assert.ok(existsSync(state));
});
