import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync,
  readdirSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Use a local file lock that the OS releases even after a crash. The SQLite
// file holds no data. Only this worktree's lifecycle operations contend.
export async function withLifecycleLock(dir, operation, { skipBusy = false } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(dir, "lifecycle.sqlite"));
  try {
    try {
      lock.exec("BEGIN IMMEDIATE");
    } catch (error) {
      if (error.errcode === 5 && skipBusy) return;
      if (error.errcode === 5) throw Error("Worktree setup or cleanup in progress. Retry shortly.");
      throw error;
    }
    return await operation();
  } finally {
    lock.close();
  }
}

// Keep private runtime state outside the checkout. T3 can remove the folder
// before an archive finishes. Never use credentials from a checked-out .env.
function databaseRoot() {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  return join(common, "booking-local");
}

export function database(id, origin, root = databaseRoot()) {
  const dir = join(root, id);
  const state = join(dir, "state.json");
  const pending = join(dir, "initializing");
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  const docker = (args, options = {}) => execFileSync("docker", args, {
    cwd: dir, encoding: "utf8", env, stdio: ["pipe", "pipe", "inherit"], ...options,
  });
  let project;
  function connect() {
    const host = docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).trim();
    if (!host.startsWith("unix:///")) throw Error("A local Docker socket is required.");
    env.DOCKER_HOST = host;
    const keys = JSON.parse(readFileSync(state, "utf8"));
    if (![keys.password, keys.jwt].every(k => /^[a-f0-9]{64}$/.test(k))) throw Error("Invalid local credentials.");
    project = `bhb-${id}-${keys.instance}`;
    if (!/^[a-f0-9]{12}$/.test(keys.instance)) throw Error("Invalid local database ID.");
    Object.assign(env, {
      LOCAL_ORIGIN: origin, LOCAL_DB_PASSWORD: keys.password, LOCAL_JWT_SECRET: keys.jwt,
      LOCAL_CONFIG_REVISION: createHash("sha256").update(readFileSync(join(dir, "kong.yml"))).digest("hex"),
    });
  }
  function compose(args, options) {
    return docker(["compose", "--env-file", "/dev/null", "--progress", "quiet",
      "-p", project, "-f", "compose.yaml", ...args], options);
  }
  const psql = (input) => compose(["exec", "-T", "db", "psql", "-XAtq", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-1"], { input }).trim();

  function port(service, internal) {
    const result = compose(["port", service, String(internal)]).trim();
    if (!/^127\.0\.0\.1:\d+$/.test(result)) throw Error(`Expected a loopback port for ${service}.`);
    return result;
  }

  function start(onPrepared) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of ["compose.yaml", "roles.sql"]) {
      copyFileSync(join(import.meta.dirname, "local-db", name), join(dir, name));
    }
    const kong = readFileSync(join(import.meta.dirname, "local-db/kong.yml"), "utf8");
    writeFileSync(join(dir, "kong.yml"), kong.replaceAll("APP_PORT", new URL(origin).port));
    if (!existsSync(state)) {
      const hex = n => randomBytes(n).toString("hex");
      const instance = hex(6);
      writeFileSync(state, JSON.stringify({ instance, password: hex(32), jwt: hex(32) }),
        { flag: "wx", mode: 0o600 });
      writeFileSync(pending, instance);
    }
    onPrepared();
    connect();
    try {
      docker(["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore" });
    } catch (error) {
      if (process.platform !== "darwin") throw error;
      docker(["desktop", "start", "--timeout", "100"]);
    }
    compose(["up", "-d", "--wait", "--wait-timeout", "120", "db"]);
    if (existsSync(pending)) unlinkSync(pending);
    psql("CREATE SCHEMA IF NOT EXISTS worktree; CREATE TABLE IF NOT EXISTS worktree.applied (name text PRIMARY KEY);");
    const applied = new Set(psql("SELECT name FROM worktree.applied").split("\n"));
    for (const name of readdirSync("supabase/migrations").sort()) {
      if (!name.endsWith(".sql") || applied.has(name)) continue;
      if (!/^\d+_[\w-]+\.sql$/.test(name)) throw Error(`Unexpected migration name: ${name}`);
      console.log("Applying", name);
      psql(readFileSync(join("supabase/migrations", name), "utf8") +
        `\nINSERT INTO worktree.applied VALUES ('${name}');`);
    }
    compose(["up", "-d", "--wait", "--wait-timeout", "120"]);
    psql("NOTIFY pgrst, 'reload schema';");
    const api = "http://" + port("api", 8000);
    const url = `postgresql://postgres:${env.LOCAL_DB_PASSWORD}@${port("db", 5432)}/postgres`;
    const jwt = createJwt(env.LOCAL_JWT_SECRET);
    execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-worktree.ts"], {
      cwd: "spa", env: { HOME: env.HOME, PATH: env.PATH },
      input: JSON.stringify({ api, url, anon: jwt("anon"), service: jwt("service_role"), id }),
      stdio: ["pipe", "inherit", "inherit"],
    });
    return { NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("anon"),
      JWT_SECRET: env.LOCAL_JWT_SECRET, DATABASE_URL: url, DATABASE_POOLER_URL: url };
  }

  function archive(canRemove) {
    if (!existsSync(state)) return;
    connect();
    const volume = project + "_data";
    const volumes = docker(["volume", "ls", "--format", "{{.Name}}"]).split("\n");
    if (!volumes.includes(volume)) {
      // A failed initial image pull can leave only a registration. Never
      // interpret a Docker outage as proof of an empty project.
      if (!existsSync(pending) || readFileSync(pending, "utf8") !== JSON.parse(readFileSync(state, "utf8")).instance ||
          docker(["ps", "-aq", "--filter", "label=com.docker.compose.project=" + project]).trim()) {
        throw Error("Missing data volume for an existing database. Check Docker before retrying.");
      }
      if (canRemove && !canRemove()) return false;
      unlinkSync(state);
      unlinkSync(pending);
      return true;
    }
    if (docker(["volume", "inspect", "--format", '{{index .Labels "com.docker.compose.project"}}', volume]).trim() !== project) {
      throw Error("Refusing to archive an unrecognized volume.");
    }
    compose(["stop", "api", "rest", "auth"]);
    compose(["up", "-d", "--no-recreate", "--wait", "db"]);
    const archives = join(root, "archives");
    mkdirSync(archives, { recursive: true, mode: 0o700 });
    const path = join(archives, project + "-" + Date.now() + ".dump");
    const temporary = path + ".partial";
    const fd = openSync(temporary, "wx", 0o600);
    try {
      try {
        compose(["exec", "-T", "db", "pg_dump", "-U", "supabase_admin", "-Fc", "postgres"],
          { stdio: ["ignore", fd, "inherit"] });
      } finally { closeSync(fd); }
      const input = openSync(temporary, "r");
      try {
        compose(["exec", "-T", "db", "pg_restore", "--file=/dev/null"],
          { stdio: [input, "ignore", "inherit"] });
      } finally { closeSync(input); }
      renameSync(temporary, path);
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
    console.log("Saved", path);
    // The user can reopen the thread while pg_dump is running.
    if (canRemove && !canRemove()) return false;
    compose(["down", "--volumes"]);
    unlinkSync(state);
    return true;
  }
  return { start, archive, dir, state, root };
}

function createJwt(secret) {
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return role => {
    const data = encode({ alg: "HS256", typ: "JWT" }) + "." +
      encode({ role, iss: "supabase", exp: Math.floor(Date.now() / 1000) + 365 * 86400 });
    return data + "." + createHmac("sha256", secret).update(data).digest("base64url");
  };
}
