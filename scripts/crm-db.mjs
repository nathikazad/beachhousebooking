// Runs only against an isolated disposable Compose stack owned by this invocation.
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
} finally {
  if (existsSync(db.state)) db.archive();
  rmSync(root, { recursive: true });
}
