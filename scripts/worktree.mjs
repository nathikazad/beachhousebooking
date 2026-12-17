import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { connect, createServer } from "node:net";
import { resolve } from "node:path";
import { database, withLifecycleLock } from "./worktree-db.mjs";
import { checkoutId, monitor, resumeWatcher, watchArchive } from "./worktree-archive.mjs";
import { prepareDemo, devOptions } from "./worktree-dev.mjs";

const checkout = resolve(import.meta.dirname, "..");
const id = checkoutId(checkout);
const port = Number(process.env.WORKTREE_PORT ?? 12000 + parseInt(id, 16) % 15000);
const host = "127.0.0.1";
const origin = `http://${host}:${port}`;
const socket = ".worktree/dev.sock";

// Next loads dotenv files itself. Refuse mixed configurations and pass only
// the tools' environment, never inherited app, Calendar, GPT or PG credentials.
function appEnvironment() {
  if (readdirSync("spa").some(name => /^\.env(\.(development|production|test))?(\.local)?$/i.test(name))) {
    throw Error("Use a clean worktree without spa/.env files. See README.md.");
  }
  const { HOME, PATH, TMPDIR, LANG, TERM } = process.env;
  const database = "postgresql://disabled:disabled@127.0.0.1:1/disabled";
  return {
    HOME, PATH, TMPDIR, LANG, TERM,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_API_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "disabled",
    JWT_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: database,
    DATABASE_POOLER_URL: database,
  };
}

function run(command, ...args) {
  const result = spawnSync(command, args, {
    cwd: "spa", env: appEnvironment(), stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

async function launchDev(db, { offline, preview, whatsapp }) {
  if (existsSync(socket)) throw Error("A server already owns this checkout. Run Stop first.");
  if (!existsSync("spa/node_modules/next/dist/bin/next")) throw Error("Run Setup first.");
  const env = appEnvironment();
  const reservation = createServer(client => client.destroy());
  let started = false;
  try {
    reservation.listen(port, host);
    await once(reservation, "listening");
    if (!offline) {
      Object.assign(env, await startDatabase(db));
      started = true;
    } else console.log("Database and sign-in disabled.");
    if (whatsapp) env.NEXT_PUBLIC_CRM_CHAT_DEMO = prepareDemo(env, id);
    if (preview) {
      const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
        cwd: "spa", stdio: "inherit", env,
      });
      if (build.status !== 0) throw Error("Local PWA build failed.");
    }
    reservation.close();
    return await startServer(db, env, { offline, preview });
  } catch (error) {
    if (started) {
      try { db.release(); }
      catch (cleanup) { console.warn("Retry Stop:", cleanup.message); }
    }
    if (error.code === "EADDRINUSE") throw Error(`Port ${port} is busy. Set WORKTREE_PORT to a free port.`);
    throw error;
  } finally {
    if (reservation.listening) reservation.close();
  }
}

async function startServer(db, env, { offline, preview }) {
  // A relative Unix socket is exclusive to this checkout, even on long paths.
  // Only the parent that started Next can stop it. Never kill a PID by port.
  const control = createServer();
  control.listen(socket);
  await once(control, "listening");
  try {
    const child = spawn(process.execPath, [
      "node_modules/next/dist/bin/next", preview ? "start" : "dev", "-H", host, "-p", String(port),
    ], { cwd: "spa", stdio: "inherit", env: preview ? env : { ...env, T3_WORKTREE_DEV: "1" } });
    const stop = () => child.kill("SIGTERM");
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, stop);
    control.on("connection", client => {
      client.on("error", () => client.destroy());
      client.once("data", data => {
        if (data.toString() === "stop") stop();
        else client.end();
      });
      child.once("exit", () => client.end());
    });
    console.log(`Starting ${origin}/login (set WORKTREE_PORT if busy)`);
    // Keep the socket until cleanup finishes so a replacement Dev cannot
    // start between child exit and release. Stop/Archive already hold the lock
    // and handle their own cleanup while waiting for this child to exit.
    const exited = once(child, "exit").finally(async () => {
      try {
        if (!offline) await withLifecycleLock(db.dir, db.release, { skipBusy: true });
      } finally {
        control.close();
      }
    });
    return { exited };
  } catch (error) {
    control.close();
    throw error;
  }
}

async function stop() {
  if (lstatSync(".worktree", { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw Error("Refusing to stop a server through a shared .worktree directory.");
  }
  const entry = lstatSync(socket, { throwIfNoEntry: false });
  if (!entry) return console.log("No worktree server running.");
  if (!entry.isSocket()) throw Error("Refusing unexpected worktree server socket.");
  const client = connect(socket);
  try {
    client.write("stop");
    await once(client, "close");
  } catch (error) {
    if (!["ECONNREFUSED", "ENOENT"].includes(error.code)) throw error;
    if (lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(socket);
  }
  console.log("Worktree server stopped.");
}

function startDatabase(db) {
  // Arm cleanup before launching Docker, even when a migration fails.
  return db.start(() => watchArchive(db, origin));
}

function archive(target, checkout, canRemove) {
  return withLifecycleLock(target.dir, async () => {
    if (canRemove && !canRemove()) return false;
    if (existsSync(checkout)) {
      process.chdir(checkout);
      if (process.cwd() !== checkout) throw Error("Checkout path changed during archive.");
      await stop();
    }
    return target.archive(canRemove);
  });
}

async function main() {
  const [action, ...flags] = process.argv.slice(2);
  const options = action === "dev" ? devOptions(flags) : undefined;
  process.chdir(checkout);
  const db = database(id, origin);
  if (action === "watch-archive") {
    // The OS releases the repository-wide watcher lock after a crash or reboot.
    return withLifecycleLock(db.root, () => monitor(db.root, (record, canRemove) =>
      archive(database(record.id, record.origin, db.root), record.checkout, canRemove)
    ), { skipBusy: true });
  }
  resumeWatcher(db.root);
  for (const path of [".worktree", "spa/node_modules", "spa/.next", "spa/.next-dev"]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw Error(`Refusing shared output or dependencies at ${path}.`);
    }
  }
  if (action === "stop") return withLifecycleLock(db.dir, async () => {
    await stop();
    db.release();
  });
  if (action === "archive") return archive(db, process.cwd());
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid WORKTREE_PORT");
  mkdirSync(".worktree", { recursive: true, mode: 0o700 });
  switch (action) {
    case "setup":
      return withLifecycleLock(db.dir, async () => {
        if (existsSync(socket)) throw Error("Stop this worktree's server before reinstalling.");
        run("npm", "ci", "--prefer-offline", "--no-audit", "--no-fund");
        if (!process.exitCode) {
          await startDatabase(db);
          db.release();
          console.log("Local database ready and idle. Dev will start its services and the app.");
        }
      });
    case "dev": {
      const { exited } = await withLifecycleLock(db.dir, () => launchDev(db, options));
      const [code] = await exited;
      process.exitCode = code ?? 1;
      break;
    }
    case "check":
      run(process.execPath, "--test", "../scripts/worktree.test.mjs", "../scripts/worktree-db.test.mjs");
      run("npm", "test");
      run(process.execPath, "node_modules/typescript/bin/tsc", "--noEmit");
      run("npm", "run", "lint");
      break;
    case "build":
      run("npm", "run", "build");
      if (!process.exitCode) run(process.execPath, "scripts/check-crm-pwa.mjs");
      break;
    default:
      throw Error("Usage: node scripts/worktree.mjs setup|dev [--offline | [--pwa] [--whatsapp]]|check|build|stop|archive");
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
