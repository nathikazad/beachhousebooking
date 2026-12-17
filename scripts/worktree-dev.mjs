import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function readPackage(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // An interrupted install can leave a missing or truncated package.json.
    return null;
  }
}

export function checkDevInstall(spa) {
  const recovery = "Run Setup (node scripts/worktree.mjs setup), then retry Dev.";
  if (!existsSync(join(spa, "node_modules/next/dist/bin/next"))) {
    throw Error(`Next.js is missing in this worktree. ${recovery}`);
  }

  // npm's hidden lockfile can outlive an installed package. Check the direct
  // dependencies on disk against the exact versions selected for this branch.
  const packages = readPackage(join(spa, "package-lock.json"))?.packages;
  const root = packages?.[""];
  if (!root?.dependencies) throw Error("Restore spa/package-lock.json before running Setup.");
  const direct = { ...root.dependencies, ...root.devDependencies };
  for (const name of Object.keys(direct)) {
    const path = `node_modules/${name}`;
    const expected = packages[path]?.version;
    if (!expected) {
      throw Error(`Missing ${name} in spa/package-lock.json. Restore the lockfile before running Setup.`);
    }
    if (readPackage(join(spa, path, "package.json"))?.version !== expected) {
      throw Error(`This worktree needs ${name}@${expected}. ${recovery}`);
    }
  }

  // The right sharp version can still lack its platform-specific native binary.
  if (direct.sharp) {
    const probe = spawnSync(process.execPath, ["-e", "require('./node_modules/sharp')"], {
      cwd: spa, env: { HOME: process.env.HOME, PATH: process.env.PATH }, stdio: "ignore", timeout: 10000,
    });
    if (probe.status !== 0) {
      throw Error(`Cannot load sharp in this worktree. ${recovery} If this persists, see README.md troubleshooting.`);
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
