import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { database } from "./worktree-db.mjs";

const full = "failed to create network example_default: Error response from daemon: all predefined address pools have been fully subnetted";
const oldFull = "could not find an available, non-overlapping IPv4 address pool among the defaults to assign to the network";

// A private registry and a fake Docker CLI. Never consume real address pools
// or access the host's Docker daemon, even if a command is unexpected.
function fixture(t, { fresh = false, live = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "booking-db-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = "a".repeat(12);
  const reopen = () => database(id, "http://127.0.0.1:12345", root, {
    execute, wait: async ms => { assert(ms > 0); actions.push("wait"); },
  });
  const db = reopen();
  const pending = join(db.dir, "initializing");
  const watch = join(db.dir, "watch");
  const archives = join(root, "archives");
  const dumps = () => existsSync(archives) ? readdirSync(archives) : [];
  const actions = [];
  let checksAfterDown = 0;
  const host = {
    volume: !fresh, network: live, services: live ? ["db", "auth", "api", "rest"] : [],
    failures: [], socket: "unix:///docker.sock", daemon: "server",
  };
  mkdirSync(db.dir);
  writeFileSync(watch, "registration");
  if (!fresh) {
    writeFileSync(db.state, JSON.stringify({ instance: "b".repeat(12), password: "c".repeat(64), jwt: "d".repeat(64) }));
    writeFileSync(join(db.dir, "kong.yml"), "saved configuration");
  }
  function execute(command, args, options) {
    assert.equal(command, "docker");
    assert.equal(options.cwd, db.dir);
    assert(!args.includes("prune") && !args.includes("--remove-orphans") && !args.includes("--volumes"));
    if (args[0] === "context") return host.socket;
    assert.equal(options.env.DOCKER_HOST, host.socket);
    const project = "bhb-" + id + "-" + JSON.parse(readFileSync(db.state)).instance;
    const name = project + "_data";
    const row = service => `${project}-${service}-1\t${service}\t${host.cwd ?? db.dir}`;
    const filter = args[args.indexOf("--filter") + 1];
    if (args[0] === "info") return args.at(-1) === "{{.ID}}" ? host.daemon : "version";
    if (args[1] === "ls") {
      if (host.offline) throw Object.assign(Error("Docker unavailable"), { status: 1 });
      // The first scan checks Compose down. The second precedes removal.
      if (args[0] === "volume" && actions.at(-1) === "down" && ++checksAfterDown === 2) host.onFinalCheck?.();
      const key = args[0] === "volume" ? "data" : "default";
      assert.equal(filter, "name=^" + project + "_" + key + "$");
      const owner = host.foreign === args[0] ? "other" : project;
      return host[args[0]] ? `${project}_${key} ${owner} ${key}` : "";
    }
    if (args[0] === "ps") {
      if (filter === "label=com.docker.compose.project=" + project) return host.services.map(row).join("\n");
      if (filter === "network=" + project + "_default") return host.foreign === "endpoint" ? "another" : host.services.map(row).join("\n");
      assert.equal(filter, "volume=" + name);
      if (host.foreign === "mount") return "another";
      return host.services.includes("db") ? row("db") : "";
    }
    if (args[0] === "volume") {
      assert.deepEqual(args, ["volume", "rm", name]);
      assert(dumps().some(file => file.endsWith(".dump")));
      assert.equal(host.services.length, 0);
      actions.push("remove data");
      if (host.failRemoval) throw Error("removal failed");
      host.volume = false;
      if (!host.silentRemoval) writeFileSync(options.stdio[1], name + "\n");
      host.afterRemoval?.();
      return "";
    }
    assert.equal(args[0], "compose");
    assert.equal(args[args.indexOf("-p") + 1], project);
    const file = args[args.indexOf("-f") + 1];
    if (args.includes("down")) {
      actions.push("down");
      checksAfterDown = 0;
      if (host.failDown) throw Error("cleanup failed");
      host.network = false;
      host.services = [];
    } else if (args.includes("config")) {
      return JSON.stringify({ services: { db: { image: "saved", networks: { default: {} }, ports: [5432] } } });
    } else if (args.includes("up")) {
      if (file === "-") {
        const plan = JSON.parse(options.input);
        assert.deepEqual(plan.services, { db: { image: "saved", network_mode: "none" } });
        assert.deepEqual(plan.volumes, { data: { external: true, name } });
        assert(host.volume && !host.network);
        actions.push("private db");
      } else {
        actions.push("up");
        assert.equal(options.stdio, "pipe");
        const stderr = host.failures.shift();
        if (stderr) throw Object.assign(Error("Compose failed"), { stderr });
        host.volume = host.network = true;
      }
      host.services = ["db"];
    } else if (args.includes("psql")) {
      throw Error("migration failed");
    } else if (args.includes("pg_dump")) {
      actions.push("dump");
      writeFileSync(options.stdio[1], "fixture");
    } else if (args.includes("pg_restore")) {
      actions.push("verify");
      assert.equal(readFileSync(options.stdio[0], "utf8"), "fixture");
      host.onVerify?.();
      if (host.corrupt) throw Error("corrupt dump");
    } else assert.fail("Unexpected Compose operation");
    return "";
  }
  return { db, reopen, host, actions, pending, dumps, watch, archives };
}

test("first setup publishes private credentials only after its marker and replaces interrupted drafts", async t => {
  const { db, reopen, pending, actions } = fixture(t, { fresh: true });
  mkdirSync(pending);
  await assert.rejects(db.start(() => assert.fail("published too soon")), { code: "EISDIR" });
  assert(!existsSync(db.state));
  rmSync(pending, { recursive: true });
  writeFileSync(pending, "stale");
  writeFileSync(db.state + ".tmp", "{");
  await assert.rejects(reopen().start(() => {
    const keys = JSON.parse(readFileSync(db.state));
    assert.equal(readFileSync(pending, "utf8"), keys.instance);
    assert.equal(statSync(db.state).mode & 0o777, 0o600);
    assert(!existsSync(db.state + ".tmp"));
    throw Error("interrupted before Docker");
  }), /interrupted before Docker/);
  assert.deepEqual(actions, []);
  const state = readFileSync(db.state);
  await assert.rejects(reopen().start(() => {}), /migration failed/);
  assert.deepEqual(readFileSync(db.state), state);
});

test("Stop releases just the owned runtime, preserves identity and registration, and is repeatable", t => {
  const { db, host, actions, watch } = fixture(t, { live: true });
  const state = readFileSync(db.state);
  db.release();
  db.release();
  assert.deepEqual(actions, ["down"]);
  assert(host.volume && !host.network && !host.services.length);
  assert.deepEqual(readFileSync(db.state), state);
  assert.equal(readFileSync(watch, "utf8"), "registration");
});

test("a full pool retries once without visiting siblings and retains an interrupted first setup", async t => {
  const { db, host, actions, pending } = fixture(t, { fresh: true });
  db.release();
  host.failures.push(full, oldFull);
  await assert.rejects(db.start(() => {}), /no free network range.*Stop.*merge the updated runner.*retry/);
  assert.deepEqual(actions, ["up", "wait", "up"]);
  assert.equal(readFileSync(pending, "utf8"), JSON.parse(readFileSync(db.state)).instance);
  const state = readFileSync(db.state);
  host.failures.push(oldFull);
  await assert.rejects(db.start(() => {}), /migration failed/);
  assert.deepEqual(actions.slice(3), ["up", "wait", "up", "down"]);
  assert.deepEqual(readFileSync(db.state), state);
  assert(host.volume && !host.network && !existsSync(pending));
});

test("other failures are not retried and an empty initial network can be released", async t => {
  const { db, host, actions, pending } = fixture(t, { fresh: true });
  host.network = true;
  host.failures.push("image unavailable");
  await assert.rejects(db.start(() => {}), /Compose failed/);
  assert.deepEqual(actions, ["up", "down"]);
  assert(existsSync(pending));
  assert.equal(db.archive(), true);
  assert(!existsSync(db.state) && !existsSync(pending));
});

test("Stop explains how to release an unreachable runtime without touching its data", t => {
  const { db, host, actions } = fixture(t, { live: true });
  host.offline = true;
  assert.throws(db.release, /Make sure Docker is running.*retry Stop.*Docker unavailable/);
  assert.deepEqual(actions, []);
  host.offline = false;
  db.release();
  assert.deepEqual(actions, ["down"]);
  assert(host.volume && existsSync(db.state));
});

test("unknown ownership, active foreign consumers, a missing volume and Docker errors fail closed", async t => {
  for (const [overrides, error] of [
    [{ foreign: "volume" }, /volume/], [{ foreign: "network" }, /network/],
    [{ foreign: "endpoint" }, /another consumer/], [{ foreign: "mount" }, /attachment/],
    [{ cwd: "/other" }, /container/], [{ services: ["unexpected"] }, /container/],
    [{ volume: false, services: [] }, /Missing data/], [{ offline: true }, /unavailable/],
    [{ socket: "tcp://remote" }, /local Docker/],
  ]) {
    const { db, host, actions } = fixture(t, { live: true });
    Object.assign(host, overrides);
    assert.throws(db.release, error);
    assert.throws(() => db.archive(), error);
    await assert.rejects(db.start(() => {}), error);
    assert.deepEqual(actions, []);
    assert(existsSync(db.state));
  }
});

for (const live of [false, true]) {
  test(`archive from ${live ? "live" : "released"} verifies a network-free dump before deleting the volume`, t => {
    const { db, host, actions, dumps, archives } = fixture(t, { live });
    assert.equal(db.archive(() => {
      assert.equal(dumps().length, 1);
      assert.match(dumps()[0], /\.dump$/);
      assert.equal(statSync(join(archives, dumps()[0])).mode & 0o777, 0o600);
      assert(host.volume && existsSync(db.state));
      actions.push("authorized");
      return true;
    }), true);
    assert.deepEqual(actions, [...(live ? ["down"] : []), "private db", "dump", "verify", "down", "authorized", "remove data"]);
    assert(!host.volume && !existsSync(db.state));
  });
}

test("failed verification and a reopened thread preserve data and release the backup runtime", t => {
  const { db, host, actions, dumps } = fixture(t);
  host.corrupt = true;
  assert.throws(() => db.archive(), /corrupt dump/);
  assert.deepEqual(dumps(), []);
  host.corrupt = false;
  assert.equal(db.archive(() => false), false);
  assert.equal(dumps().length, 1);
  assert(!actions.includes("remove data"));
  assert(host.volume && existsSync(db.state) && !host.network && !host.services.length);
});

test("a verified removal survives interruption before state retirement only for the same database and daemon", t => {
  const { db, reopen, host, actions, archives, dumps } = fixture(t);
  const saved = db.state + ".saved";
  host.afterRemoval = () => {
    // Make the following unlink fail, then restore exactly the pre-crash state.
    renameSync(db.state, saved);
    mkdirSync(db.state);
  };
  assert.throws(() => db.archive(() => true), /EISDIR|EPERM/);
  rmSync(db.state, { recursive: true });
  renameSync(saved, db.state);
  assert(!host.volume);
  const state = readFileSync(db.state);
  const dump = join(archives, dumps()[0]);
  const before = actions.slice();
  host.daemon = "different daemon on the same socket";
  assert.throws(() => reopen().archive(), /Missing data/);
  host.daemon = "server";
  host.socket = "unix:///other.sock";
  assert.throws(() => reopen().archive(), /Missing data/);
  host.socket = "unix:///docker.sock";
  writeFileSync(db.state, JSON.stringify({ ...JSON.parse(state), instance: "e".repeat(12) }));
  assert.throws(() => reopen().archive(), /Missing data/);
  writeFileSync(db.state, state);
  renameSync(dump, dump + ".missing");
  assert.throws(() => reopen().archive(), /Missing data/);
  renameSync(dump + ".missing", dump);
  host.network = true;
  assert.throws(() => reopen().archive(), /changed during archive/);
  host.network = false;
  assert.equal(reopen().archive(() => false), false);
  assert.deepEqual(readFileSync(db.state), state);
  assert.equal(reopen().archive(() => true), true);
  assert(!existsSync(db.state));
  assert.deepEqual(actions, before);
  assert(existsSync(dump));
});

test("a failed removal or late veto cannot explain a subsequently missing volume", t => {
  for (const failure of ["veto", "rm"]) {
    const { db, reopen, host, pending, actions } = fixture(t);
    writeFileSync(pending, JSON.parse(readFileSync(db.state)).instance);
    host.onFinalCheck = () => { host.reopened = true; };
    if (failure === "veto") {
      assert.equal(db.archive(() => !host.reopened), false);
      assert(!actions.includes("remove data"));
    } else {
      host.failRemoval = true;
      assert.throws(() => db.archive(), /removal failed/);
    }
    assert(host.volume && existsSync(db.state));
    host.volume = false;
    assert.throws(() => reopen().archive(), /Missing data/);
    assert(existsSync(db.state));
  }
});

test("a removal intent without Docker's acknowledgement cannot retire state", t => {
  const { db, reopen, host } = fixture(t);
  host.silentRemoval = true;
  assert.throws(() => db.archive(), /confirm volume removal/);
  assert(!host.volume);
  assert.throws(() => reopen().archive(), /Missing data/);
  assert(existsSync(db.state));
});

test("a runtime returning during the final checks blocks authorization and removal", t => {
  const { db, host, actions } = fixture(t);
  host.onFinalCheck = () => { host.services = ["auth"]; };
  assert.throws(() => db.archive(() => assert.fail("runtime returned")), /changed during archive/);
  assert(host.volume && existsSync(db.state));
  assert(!actions.includes("remove data"));
});

test("failed partial dump cleanup and Compose down preserve the verification error", t => {
  const { db, host, actions, dumps, archives } = fixture(t);
  host.corrupt = host.failDown = true;
  host.onVerify = () => rmSync(join(archives, dumps()[0]));
  assert.throws(() => db.archive(), /corrupt dump/);
  assert.equal(actions.at(-1), "down");
  assert(host.volume && existsSync(db.state));
  host.corrupt = false;
  host.onVerify = undefined;
  host.services = [];
  assert.throws(() => db.archive(), /cleanup failed/);
  assert(host.volume && existsSync(db.state));
});
