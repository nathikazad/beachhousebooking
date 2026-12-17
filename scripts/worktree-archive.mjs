// T3 has no archive hook. Keep the registrations outside the checkouts and
// run one watcher per registration format during upgrades. A later action
// can restart either watcher after reboot.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withLifecycleLock } from "./worktree-db.mjs";

const cli = process.env.T3CODE_CLI_PATH || join(homedir(), ".t3/bin/t3");
const checkout = resolve(import.meta.dirname, "..");
const read = file => readFileSync(file, "utf8");
export const checkoutId = path => createHash("sha256").update(path).digest("hex").slice(0, 12);

function thread(...args) {
  return JSON.parse(execFileSync(cli, ["thread", ...args, "--json"], {
    encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  }));
}

export function watchArchive(db, origin) {
  const { T3CODE_THREAD_ID, T3CODE_WORKTREE_PATH, T3CODE_PROJECT_ROOT } = process.env;
  if (T3CODE_WORKTREE_PATH !== checkout && !T3CODE_THREAD_ID) return;
  const root = db.root;
  const project = T3CODE_PROJECT_ROOT || dirname(dirname(root));
  if (project === checkout) return;
  const record = {
    checkout, origin, project, generation: randomUUID(),
    instance: JSON.parse(read(db.state)).instance,
  };
  saveRegistration(db.dir, record);
  try {
    const view = snapshot(project);
    if (view.active.has(checkout)) remember(record, db.dir, view.projectId);
    else console.warn("Waiting for this checkout to appear in T3 before enabling automatic cleanup.");
  } catch {
    console.warn("T3 unavailable. Automatic cleanup will retry when the CLI reconnects.");
  }
  resumeWatcher(root);
}

function saveRegistration(dir, record) {
  // A running legacy watcher only accepts records starting with "{". It
  // needs a subnet for backup, which may be unavailable after release.
  const file = join(dir, "watch");
  writeFileSync(file + ".tmp", JSON.stringify([2, record]), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

// Stop can be the first action after updating an old checkout. Keep its
// generation and T3 proof, without registering a previously unseen checkout.
export function upgradeRegistration(db) {
  const file = join(db.dir, "watch");
  if (!existsSync(file) || !existsSync(db.state)) return false;
  const raw = read(file);
  if (!raw.startsWith("{")) return false;
  const record = JSON.parse(raw);
  if (record.checkout !== checkout || record.instance !== JSON.parse(read(db.state)).instance) return false;
  saveRegistration(db.dir, record);
  return true;
}

function remember({ generation }, dir, projectId) {
  const seen = join(dir, "seen");
  const proof = JSON.stringify({ generation, projectId });
  if (!existsSync(seen) || read(seen) !== proof) {
    const tmp = join(dir, "seen-" + randomUUID());
    writeFileSync(tmp, proof);
    renameSync(tmp, seen);
  }
}

function registrations(root) {
  const records = [];
  for (const id of readdirSync(root)) {
    if (!/^[a-f0-9]{12}$/.test(id)) continue;
    const dir = join(root, id);
    const file = join(dir, "watch");
    const state = join(dir, "state.json");
    if (!existsSync(file) || !existsSync(state)) continue;
    try {
      const raw = read(file);
      if (!raw.startsWith("{") && !raw.startsWith("[")) continue; // Legacy watcher token
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed[0] !== 2) continue;
      const [version, record] = Array.isArray(parsed) ? parsed : [1, parsed];
      if (checkoutId(record.checkout) !== id || !/^http:\/\/127\.0\.0\.1:\d+$/.test(record.origin)) continue;
      const current = () => existsSync(state) && read(file) === raw &&
        JSON.parse(read(state)).instance === record.instance;
      if (current()) records.push({ ...record, id, dir, current, version });
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Skipping unreadable worktree registration", id);
    }
  }
  return records;
}

export function resumeWatcher(root) {
  if (!existsSync(root)) return;
  const versions = new Set(registrations(root).map(record => record.version));
  if (!versions.size) return;
  const log = openSync(join(root, "archive.log"), "a", 0o600);
  try {
    for (const version of versions) {
      const args = [join(import.meta.dirname, "worktree.mjs"), "watch-archive", String(version)];
      spawn(process.execPath, args, {
        detached: true, stdio: ["ignore", log, log],
        env: { HOME: homedir(), PATH: process.env.PATH, T3CODE_CLI_PATH: cli, T3CODE_HOME: process.env.T3CODE_HOME },
      }).unref();
    }
  } finally {
    closeSync(log);
  }
}

function snapshot(project) {
  const active = new Set();
  let projectId;
  const rows = thread("list", "--project", project);
  if (!Array.isArray(rows)) throw Error("Invalid T3 thread list");
  for (const row of rows) {
    const t = thread("show", row.threadId, "--messages", "0").thread;
    if (!t?.projectId || t.projectId !== row.projectId || t.threadId !== row.threadId ||
        (projectId && t.projectId !== projectId) || t.archived !== false ||
        !(t.worktreePath === null || typeof t.worktreePath === "string")) {
      throw Error("Incomplete T3 thread list");
    }
    projectId = t.projectId;
    if (t.worktreePath) active.add(t.worktreePath);
  }
  return { active, projectId };
}

export function monitor(root, cleanup, { version = 2, pause = sleep, inspect = snapshot } = {}) {
  // A running v1 process can hold the original lock for days. Leave it and
  // its checkouts alone while the v2 process handles new registrations.
  const lock = version === 2 ? join(root, "watcher-v2") : root;
  return withLifecycleLock(lock, () => observe(root, version, cleanup, pause, inspect), { skipBusy: true });
}

async function observe(root, version, cleanup, pause, inspect) {
  const missing = new Set();
  process.chdir(root);
  for (;;) {
    try {
      const records = registrations(root).filter(record => record.version === version);
      if (!records.length) return;
      const projects = new Map();
      for (const record of records) {
        const { generation, checkout, project, dir, current } = record;
        if (!projects.has(project)) projects.set(project, inspect(project));
        const { active, projectId } = projects.get(project);
        const seen = join(dir, "seen");
        if (active.has(checkout)) {
          missing.delete(generation);
          if (current()) remember(record, dir, projectId);
          continue;
        }
        // Never infer deletion for a manual checkout or one T3 hasn't listed yet.
        if (!existsSync(seen)) continue;
        const owner = JSON.parse(read(seen));
        if (generation !== owner.generation || !owner.projectId) continue;
        const unused = view => (!view.projectId || view.projectId === owner.projectId) &&
          !view.active.has(checkout);
        if (!unused({ active, projectId })) {
          missing.delete(generation);
          continue;
        }
        if (!missing.has(generation)) {
          missing.add(generation);
          continue;
        }
        try {
          await cleanup(record, () => unused(inspect(project)) && current());
        } catch (error) {
          console.error(new Date().toISOString(), record.id, error.message.split("\n")[0]);
        } finally {
          // A late reopening vetoes this attempt. Require two new observations
          // before retrying, just as we do after a failed backup.
          missing.delete(generation);
          process.chdir(root);
        }
      }
    } catch (error) {
      missing.clear();
      console.error(new Date().toISOString(), error.message.split("\n")[0]);
    }
    await pause(30000);
  }
}
