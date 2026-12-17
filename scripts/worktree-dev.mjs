import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";
import { resumeWatcher, upgradeRegistration } from "./worktree-archive.mjs";
import { withLifecycleLock } from "./worktree-db.mjs";

const terminationSignals = ["SIGINT", "SIGTERM", "SIGHUP"];

// A signal must let the worktree owner finish releasing its Docker resources.
export async function withCancellation(operation, signals = process) {
  const controller = new AbortController();
  const cancel = () => controller.abort(Error("Worktree command cancelled."));
  for (const signal of terminationSignals) signals.on(signal, cancel);
  try {
    return await operation(controller.signal);
  } finally {
    for (const signal of terminationSignals) signals.off(signal, cancel);
  }
}

// Setup and Dev already own the lifecycle lock. Database startup handles its
// own failures. After it succeeds, only a running Dev can keep the runtime.
export function startDatabase(db, onPrepared, launch, signals) {
  return withCancellation(async signal => {
    const env = await db.start(onPrepared);
    if (!launch) db.release();
    try {
      // Synchronous Docker commands can defer signal delivery until the next
      // poll phase. Give pending signals a turn before starting another child.
      await setImmediate();
      await setImmediate();
      signal.throwIfAborted();
      if (launch) return await launch(env, signal);
    } catch (error) {
      if (launch) {
        try { db.release(); }
        catch (cleanup) { console.warn("Retry Stop:", cleanup.message); }
      }
      throw error;
    }
  }, signals);
}

// Two T3 threads can share a checkout. A guest's Settle must not stop the
// owner's Dev. Manual Stop and the last-thread archive watcher have no ID.
const stopRequest = thread => thread ? "stop " + thread : "stop";

function handleStop(client, child, thread, handoff) {
  client.on("error", () => client.destroy());
  client.once("data", data => {
    const request = data.toString();
    if (request !== "stop" && request !== stopRequest(thread)) return client.end("busy");
    const stopped = () => {
      if (client.destroyed) return;
      handoff();
      client.end(request === "stop" ? "" : "stopped");
    };
    if (child.exitCode !== null || child.signalCode !== null) return stopped();
    child.once("exit", stopped);
    child.kill("SIGTERM");
  });
}

export function superviseDev(control, child, thread, db, signals = process) {
  const stop = () => child.kill("SIGTERM");
  for (const signal of terminationSignals) signals.on(signal, stop);
  // Only an authorized Stop/Archive holding the lock may take over cleanup.
  // Close before acknowledging exit so we can never release a successor.
  const close = () => { if (control.listening) control.close(); };
  control.on("connection", client => handleStop(client, child, thread, close));
  return once(child, "exit").finally(async () => {
    try {
      // A guest Stop, duplicate Dev or vetoed archive can hold the lock
      // without taking over. Keep serving the socket between attempts.
      while (db && control.listening) {
        const released = await withLifecycleLock(db.dir, () => {
          db.release();
          return true;
        }, { skipBusy: true });
        if (released) break;
        await sleep(50);
      }
    } finally {
      close();
      for (const signal of terminationSignals) signals.off(signal, stop);
    }
  });
}

export async function requestStop(client, thread) {
  let response = "";
  client.on("data", data => { response += data; });
  client.write(stopRequest(thread));
  await once(client, "close");
  if (thread && response !== "stopped") {
    throw Error("Another thread or an older runner owns Dev. Stop it from its original thread or terminal.");
  }
}

export function stopAndRelease(db, stop) {
  return withLifecycleLock(db.dir, async () => {
    await stop();
    const hasData = db.release();
    if (upgradeRegistration(db)) resumeWatcher(db.root);
    return hasData;
  });
}

function readPackage(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // An interrupted install can leave a missing or truncated package.json.
    return null;
  }
}

export function checkDevInstall(spa, action = "dev") {
  const retryDev = action === "dev" ? " Run Setup (node scripts/worktree.mjs setup), then retry Dev." : "";
  const recovery = retryDev || " npm ci finished but validation failed. Check npm warnings and settings for omitted packages.";
  if (!existsSync(join(spa, "node_modules/next/dist/bin/next"))) {
    throw Error(`Next.js is missing in this worktree.${recovery}`);
  }

  // An older lockfile can omit a new direct dependency. Take names from the
  // manifest and exact versions from the lockfile, then check files on disk.
  const manifest = readPackage(join(spa, "package.json"));
  if (!manifest?.dependencies) throw Error("Restore spa/package.json from this branch.");
  const direct = { ...manifest.dependencies, ...manifest.devDependencies };
  const packages = readPackage(join(spa, "package-lock.json"))?.packages;
  const restoreLock = `Restore the spa/package-lock.json that matches spa/package.json.${retryDev}`;
  if (!packages?.[""]) throw Error(restoreLock);
  for (const name of Object.keys(direct)) {
    const path = `node_modules/${name}`;
    const expected = packages[path]?.version;
    if (!expected) throw Error(`Missing locked version for ${name}. ${restoreLock}`);
    if (readPackage(join(spa, path, "package.json"))?.version !== expected) {
      throw Error(`This worktree needs ${name}@${expected}.${recovery}`);
    }
  }

  // The right sharp version can still lack its platform-specific native binary.
  if (direct.sharp) {
    const probe = spawnSync(process.execPath, ["-e", "require('./node_modules/sharp')"], {
      cwd: spa, env: { HOME: process.env.HOME, PATH: process.env.PATH }, stdio: "ignore", timeout: 10000,
    });
    if (probe.error?.code === "ETIMEDOUT") {
      throw Error(`The sharp load check timed out after 10 seconds.${recovery}`);
    }
    if (probe.error) throw Error("Could not start Node.js to check sharp. Check process limits and permissions.");
    if (probe.status !== 0) {
      const hint = `Use Node.js 24 and verify npm installed the optional binaries for ${process.platform}-${process.arch}.`;
      throw Error(`Cannot load sharp in this worktree.${retryDev} ${hint}`);
    }
  }
}

export function devOptions(flags) {
  if (flags.some(flag => !["--offline", "--pwa", "--whatsapp"].includes(flag))) {
    throw Error("Dev supports --offline or a combination of --pwa and --whatsapp.");
  }
  const offline = flags.includes("--offline");
  const preview = flags.includes("--pwa");
  const whatsapp = flags.includes("--whatsapp");
  if (offline && (preview || whatsapp)) {
    throw Error("--offline cannot be combined with --whatsapp or --pwa. Both require the local database.");
  }
  return { offline, preview, whatsapp };
}

export function demoOutput(stdout) {
  try {
    const examples = JSON.parse(stdout);
    if (Array.isArray(examples)) return JSON.stringify(examples);
  } catch {
    // Parse errors can include seed output. Never echo it to the terminal.
  }
  throw Error("Invalid CRM demo output. Ensure seed-chat-demo.ts writes only a JSON array to stdout.");
}

export async function prepareDemo({ HOME, PATH, DATABASE_URL }, id, signal) {
  const output = await runLocalScript(["--import", "tsx", "scripts/seed-chat-demo.ts"], {
    cwd: "spa", env: { HOME, PATH, DATABASE_URL, WORKTREE_ID: id },
    stdio: ["ignore", "pipe", "inherit"],
  }, "Local CRM chat demo unavailable. Omit --whatsapp to start without it.", signal);
  return demoOutput(output);
}

// Wait for the child to finish even on cancellation. Releasing Docker while
// a seed or build is still running would race its database access.
export async function runLocalScript(args, options, failure, signal) {
  signal.throwIfAborted();
  const child = spawn(process.execPath, args, options);
  const cancel = () => child.kill("SIGTERM");
  signal.addEventListener("abort", cancel, { once: true });
  try {
    // Only the demo captures stdout. Limit the public payload to 1 MiB.
    const limit = 1024 * 1024;
    const output = [];
    let bytes = 0;
    child.stdout?.on("data", chunk => {
      bytes += chunk.length;
      if (bytes <= limit) output.push(chunk);
      else cancel();
    });
    const [code] = await once(child, "close");
    signal.throwIfAborted();
    if (code !== 0 || bytes > limit) throw Error(failure);
    return Buffer.concat(output).toString("utf8");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function prepareDev(env, id, { whatsapp, preview }, signal) {
  if (whatsapp) env.NEXT_PUBLIC_CRM_CHAT_DEMO = await prepareDemo(env, id, signal);
  if (preview) {
    await runLocalScript(["node_modules/next/dist/bin/next", "build"],
      { cwd: "spa", stdio: "inherit", env }, "Local PWA build failed.", signal);
  }
}
