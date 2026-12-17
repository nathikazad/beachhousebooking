import { spawnSync } from "node:child_process";
import { once } from "node:events";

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
