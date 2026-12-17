import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Two T3 threads can share a checkout. A guest's Settle must not stop the
// owner's Dev. Manual Stop and the last-thread archive watcher have no ID.
const stopRequest = thread => thread ? "stop " + thread : "stop";

export function handleStop(client, child, thread) {
  client.on("error", () => client.destroy());
  client.once("data", data => {
    const request = data.toString();
    if (request !== "stop" && request !== stopRequest(thread)) return client.end("busy");
    const stopped = () => client.end(request === "stop" ? "" : "stopped");
    if (child.exitCode !== null || child.signalCode !== null) return stopped();
    child.once("exit", stopped);
    child.kill("SIGTERM");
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

export function prepareDemo({ HOME, PATH, DATABASE_URL }, id) {
  const demo = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-chat-demo.ts"], {
    cwd: "spa", env: { HOME, PATH, DATABASE_URL, WORKTREE_ID: id },
    stdio: ["ignore", "pipe", "inherit"], encoding: "utf8",
  });
  if (demo.status !== 0) throw Error("Local CRM chat demo unavailable. Omit --whatsapp to start without it.");
  return demoOutput(demo.stdout);
}
