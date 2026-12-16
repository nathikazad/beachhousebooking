// T3 has a settle action, but a direct Archive closes terminals without
// running it. Use the public CLI to watch only this worktree's owning thread.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const checkout = process.cwd();
const cli = process.env.T3CODE_CLI_PATH || join(homedir(), ".t3/bin/t3");
function thread(...args) {
  return JSON.parse(execFileSync(cli, ["thread", ...args, "--json"], {
    encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
  }));
}
const show = id => thread("show", id, "--messages", "0").thread;

export function watchArchive(db) {
  // Agent commands can have only a thread ID. Project actions also supply paths.
  const { T3CODE_THREAD_ID, T3CODE_WORKTREE_PATH, T3CODE_PROJECT_ROOT } = process.env;
  let owner = T3CODE_THREAD_ID && show(T3CODE_THREAD_ID);
  if (!owner || owner.archived || owner.worktreePath !== checkout) {
    if (!T3CODE_WORKTREE_PATH || !T3CODE_PROJECT_ROOT) return;
    owner = thread("list", "--project", T3CODE_PROJECT_ROOT)
      .find(t => show(t.threadId)?.worktreePath === checkout);
  }
  if (!owner) throw Error("Cannot identify this T3 worktree for automatic database cleanup.");
  const generation = randomUUID();
  const log = openSync(join(db.dir, "archive.log"), "a", 0o600);
  writeFileSync(join(db.dir, "watch"), generation);
  const child = spawn(process.execPath, [process.argv[1], "watch-archive", owner.threadId, generation], {
    detached: true, stdio: ["ignore", log, log],
    env: { HOME: homedir(), PATH: process.env.PATH, T3CODE_CLI_PATH: cli, T3CODE_HOME: process.env.T3CODE_HOME },
  });
  child.unref();
  closeSync(log);
}

export async function monitor(db, cleanup, id, generation, pause = sleep) {
  process.chdir(db.dir);
  const current = () => existsSync(db.state) && readFileSync(join(db.dir, "watch"), "utf8") === generation;
  function canRemove() {
    if (!current()) return false;
    const owner = show(id);
    if (!owner.archived || (owner.worktreePath && owner.worktreePath !== checkout)) return false;
    // Another thread may have adopted the same checkout.
    const active = thread("list", "--project", owner.projectId);
    return !active.some(t => show(t.threadId)?.worktreePath === checkout);
  }
  console.log("Watching", checkout, "for archive");
  for (;;) {
    try {
      if (!current()) return;
      if (show(id).archived) {
        if (existsSync(checkout)) process.chdir(checkout);
        if (await cleanup(canRemove)) return;
      }
    } catch (error) {
      // A T3 or Docker outage must never be interpreted as an archive.
      console.error(new Date().toISOString(), error.message.split("\n")[0]);
    } finally {
      process.chdir(db.dir);
    }
    await pause(30000);
  }
}
