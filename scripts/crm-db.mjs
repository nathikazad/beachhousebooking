// Runs only against an isolated disposable Compose stack owned by this invocation.
import assert from "node:assert/strict";
import { prepareDemo } from "./worktree-dev.mjs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, existsSync, lstatSync } from "node:fs";
import { resolve } from "node:path";
import { database } from "./worktree-db.mjs";
import { checkoutId } from "./worktree-archive.mjs";

process.chdir(resolve(import.meta.dirname, ".."));
const action = process.argv[2];
if (!["test", "types"].includes(action)) throw Error("Expected test or types");
for (const dir of [".worktree", "spa/node_modules"]) {
  if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("Shared directory");
}
mkdirSync(".worktree", { recursive: true });
const root = mkdtempSync(resolve(".worktree/crm-db-"));
const db = database(checkoutId(root), "http://127.0.0.1:18001", root);
try {
  const env = db.start(() => {});
  if (action === "test") db.start(() => {}); // Also exercise repeat migration and seed.
  execFileSync(process.execPath, ["--import", "tsx", "scripts/crm-db.ts", action], {
    cwd: "spa",
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ...env },
    stdio: "inherit",
  });
  if (action === "test") {
    // Run last so the optional examples never change the baseline fixtures.
    const preview = () => prepareDemo({ HOME: process.env.HOME, PATH: process.env.PATH, DATABASE_URL: env.DATABASE_URL }, checkoutId(root));
    const first = preview();
    const rows = JSON.parse(first);
    assert(new Set(rows.map(row => row.eventId)).size >= 2);
    assert.equal(new Set(rows.map(row => row.contactId)).size, rows.length);
    assert.equal(new Set(rows.map(row => row.personId)).size, rows.length);
    assert(first === preview(), "Demo identities or messages changed on repeat launch");
    console.log("Local CRM demo seed and repeat launch preserved separate participants");
  }
} finally {
  if (existsSync(db.state)) db.archive();
  rmSync(root, { recursive: true });
}
