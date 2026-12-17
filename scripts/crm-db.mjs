// Runs only against an isolated disposable Compose stack owned by this invocation.
import assert from "node:assert/strict";
import { prepareDemo, runLocalScript, withCancellation } from "./worktree-dev.mjs";
import { mkdtempSync, mkdirSync, rmSync, existsSync, lstatSync } from "node:fs";
import { resolve } from "node:path";
import { database } from "./worktree-db.mjs";
import { checkoutId } from "./worktree-archive.mjs";

process.chdir(resolve(import.meta.dirname, ".."));
const action = process.argv[2];
if (!["test", "types", "upgrade"].includes(action)) throw Error("Expected test, types or upgrade");
for (const dir of [".worktree", "spa/node_modules"]) {
  if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("Shared directory");
}
mkdirSync(".worktree", { recursive: true });
const root = mkdtempSync(resolve(".worktree/crm-db-"));
const id = checkoutId(root);
const db = database(id, "http://127.0.0.1:18001", root);

async function runSuite(signal) {
  if (action === "upgrade") {
    const { rehearseUpgrade } = await import("./crm-upgrade.mjs");
    return rehearseUpgrade(db, signal);
  }
  const env = await db.start(() => {});
  signal.throwIfAborted();
  if (action === "test") await db.start(() => {}); // Also exercise repeat migration and seed.
  await runLocalScript(["--import", "tsx", "scripts/crm-db.ts", action], {
    cwd: "spa",
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ...env },
    stdio: "inherit",
  }, `Local CRM database ${action} failed.`, signal);
  if (action === "test") {
    // Run last so the optional examples never change the baseline fixtures.
    const preview = ({ DATABASE_URL }) => prepareDemo({ HOME: process.env.HOME, PATH: process.env.PATH, DATABASE_URL }, id, signal);
    const first = await preview(env);
    const rows = JSON.parse(first);
    assert(new Set(rows.map(row => row.eventId)).size >= 2);
    assert.equal(new Set(rows.map(row => row.contactId)).size, rows.length);
    assert.equal(new Set(rows.map(row => row.personId)).size, rows.length);
    // Release as Setup does. A new volume would yield different participant IDs.
    db.release();
    const restarted = await db.start(() => {});
    assert(restarted.JWT_SECRET === env.JWT_SECRET, "Restart changed database identity");
    assert(first === await preview(restarted), "Demo identities or messages changed on restart");
    console.log("Local CRM demo participants and messages survived network release and restart");
  }
}

await withCancellation(async signal => {
  try {
    await runSuite(signal);
  } finally {
    if (existsSync(db.state)) db.archive();
    rmSync(root, { recursive: true });
  }
});
