import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";

const directory = ".worktree/supabase";
const configPath = `${directory}/config.toml`;
const project = id => `beachhouse-${id}`;
const basePort = id => 28000 + (parseInt(id, 16) % 2100) * 10;

// Give each local stack its own Docker project and block of ten ports.
// Never link the hosted project's .temp metadata or copy any environment.
export function prepareDatabase(id, origin) {
  const base = basePort(id);
  const config = readFileSync("supabase/config.toml", "utf8")
    .replace(/^project_id = .*$/m, `project_id = "${project(id)}"`)
    .replace(/^(\w*port = )5432(\d)$/gm, (_, key, offset) => key + (base + Number(offset)))
    .replace(/^inspector_port = .*$/m, `inspector_port = ${base + 8}`)
    .replaceAll(/https?:\/\/127\.0\.0\.1:3000/g, origin);
  mkdirSync(directory, { recursive: true });
  writeFileSync(configPath, config);
  for (const name of ["migrations", "seed.sql", "tests"]) {
    const link = `${directory}/${name}`;
    if (!existsSync(link)) symlinkSync(`../../supabase/${name}`, link);
  }
  console.log(`${project(id)}: ports ${base}–${base + 9}, app ${origin}`);
}

// Only use credentials reported in memory by this checkout's local stack.
export function localDatabase(id) {
  if (!existsSync(configPath) || !readFileSync(configPath, "utf8").includes(`project_id = "${project(id)}"`)) {
    throw Error("Run db-config and start this worktree's local Supabase first.");
  }
  let status;
  try {
    status = JSON.parse(execFileSync("supabase", ["--workdir", ".worktree", "status", "-o", "json"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }));
  } catch {
    throw Error("Cannot read local Supabase status. Check the CLI and start this worktree's stack.");
  }
  const base = basePort(id);
  const api = `http://127.0.0.1:${base + 1}`;
  const db = new URL(status.DB_URL);
  if (status.API_URL !== api || db.protocol !== "postgresql:" || db.host !== `127.0.0.1:${base + 2}` ||
      db.search || !status.ANON_KEY || !status.JWT_SECRET) {
    throw Error("Expected this worktree's local Supabase URLs, anon key and JWT secret.");
  }
  return {
    NEXT_PUBLIC_SUPABASE_URL: api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    JWT_SECRET: status.JWT_SECRET,
    DATABASE_URL: db.href,
    DATABASE_POOLER_URL: db.href,
  };
}
