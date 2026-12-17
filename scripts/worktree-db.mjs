import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync,
  readdirSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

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

export function database(id, origin, root = databaseRoot(), { execute = execFileSync, wait = sleep } = {}) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw Error("Invalid checkout ID.");
  const dir = join(root, id);
  const state = join(dir, "state.json");
  const pending = join(dir, "initializing");
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  const docker = (args, options = {}) => execute("docker", args, {
    cwd: dir, encoding: "utf8", env, stdio: ["pipe", "pipe", "inherit"], ...options,
  });
  let project, instance;
  function connect() {
    const host = docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).trim();
    if (!host.startsWith("unix:///")) throw Error("A local Docker socket is required.");
    env.DOCKER_HOST = host;
    const keys = JSON.parse(readFileSync(state, "utf8"));
    if (![keys.password, keys.jwt].every(k => /^[a-f0-9]{64}$/.test(k))) throw Error("Invalid local credentials.");
    if (!/^[a-f0-9]{12}$/.test(keys.instance)) throw Error("Invalid local database ID.");
    if (instance && instance !== keys.instance) throw Error("Local database identity changed.");
    instance = keys.instance;
    project = `bhb-${id}-${instance}`;
    Object.assign(env, {
      LOCAL_ORIGIN: origin, LOCAL_DB_PASSWORD: keys.password, LOCAL_JWT_SECRET: keys.jwt,
      LOCAL_CONFIG_REVISION: createHash("sha256").update(readFileSync(join(dir, "kong.yml"))).digest("hex"),
    });
  }
  function compose(args, options, file = "compose.yaml") {
    return docker(["compose", "--env-file", "/dev/null", "--progress", "quiet",
      "-p", project, "-f", file, ...args], options);
  }
  const psql = (input) => compose(["exec", "-T", "db", "psql", "-XAtq", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-1"], { input }).trim();

  function port(service, internal) {
    const result = compose(["port", service, String(internal)]).trim();
    if (!/^127\.0\.0\.1:\d+$/.test(result)) throw Error(`Expected a loopback port for ${service}.`);
    return result;
  }

  // Never let Compose adopt a same-named resource or silently seed a fresh
  // database when an established volume is missing (e.g. wrong Docker context).
  function resources() {
    function owned(kind, key) {
      const name = project + "_" + key;
      const result = docker([kind, "ls", "--filter", "name=^" + name + "$", "--format",
        `{{.Name}} {{.Label "com.docker.compose.project"}} {{.Label "com.docker.compose.${kind}"}}`]).trim();
      if (!result) return false;
      if (result !== `${name} ${project} ${key}`) throw Error(`Unrecognized worktree ${kind}: ${name}`);
      return true;
    }
    const volume = owned("volume", "data");
    const network = owned("network", "default");
    const containers = filter => docker(["ps", "-a", "--filter", filter,
      "--format", '{{.Names}}\t{{.Label "com.docker.compose.service"}}\t{{.Label "com.docker.compose.project.working_dir"}}']).split("\n").filter(Boolean);
    const members = containers("label=com.docker.compose.project=" + project);
    if (!volume && (members.length || !existsSync(pending) || readFileSync(pending, "utf8") !== instance)) {
      throw Error("Missing data volume for an existing database. Check Docker before retrying.");
    }
    for (const row of members) {
      const [name, service, cwd] = row.split("\t");
      if (!["db", "rest", "api", "auth"].includes(service) || cwd !== dir || name !== project + "-" + service + "-1") {
        throw Error("Refusing to manage an unrecognized worktree container.");
      }
    }
    if (network && containers("network=" + project + "_default").some(row => !members.includes(row))) {
      throw Error("Worktree network has another consumer. Leave it intact and check Docker.");
    }
    if (volume) {
      const users = containers("volume=" + project + "_data");
      const db = members.find(row => row.startsWith(project + "-db-1\t"));
      if (users.length > 1 || users[0] !== db) {
        throw Error("Unexpected worktree data volume attachment. Check Docker before retrying.");
      }
    }
    return { volume, runtime: network || members.length > 0 };
  }

  // Only the checkout holding the lifecycle lock may retire its runtime.
  // Keep the named volume, keys, registration and incomplete setup marker.
  function release() {
    if (!existsSync(state)) return;
    connect();
    const before = resources();
    if (before.runtime) {
      compose(["down"]);
      const after = resources();
      if (after.runtime || before.volume !== after.volume) throw Error("Worktree release incomplete. Retry Stop.");
    }
    return before.volume;
  }

  async function up(...services) {
    for (let attempt = 0; ; attempt++) {
      try {
        compose(["up", "-d", "--wait", "--wait-timeout", "120", ...services], { stdio: "pipe" });
        return;
      } catch (error) {
        const full = /all predefined address pools have been fully subnetted|could not find an available, non-overlapping IPv4 address pool/i;
        if (!full.test(error.stderr)) throw error;
        if (attempt) {
          throw Error("Docker has no free network range. Run Stop in an idle worktree you own with the updated runner, " +
            "then retry the failed command here. Do not prune Docker.");
        }
        // Another concurrent Setup may be just about to release its bridge.
        await wait(3000);
      }
    }
  }

  async function start(onPrepared) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of ["compose.yaml", "roles.sql"]) {
      copyFileSync(join(import.meta.dirname, "local-db", name), join(dir, name));
    }
    const kong = readFileSync(join(import.meta.dirname, "local-db/kong.yml"), "utf8");
    writeFileSync(join(dir, "kong.yml"), kong.replaceAll("APP_PORT", new URL(origin).port));
    if (!existsSync(state)) {
      const hex = n => randomBytes(n).toString("hex");
      const initial = hex(6);
      writeFileSync(state, JSON.stringify({ instance: initial, password: hex(32), jwt: hex(32) }),
        { flag: "wx", mode: 0o600 });
      writeFileSync(pending, initial);
    }
    onPrepared();
    connect();
    try {
      docker(["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore" });
    } catch (error) {
      if (process.platform !== "darwin") throw error;
      docker(["desktop", "start", "--timeout", "100"]);
    }
    resources();
    try {
      return await migrateAndSeed();
    } catch (error) {
      try { release(); }
      catch (cleanup) { console.warn("Retry Stop:", cleanup.message); }
      throw error;
    }
  }

  async function migrateAndSeed() {
    await up("db");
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
    await up();
    psql("NOTIFY pgrst, 'reload schema';");
    const api = "http://" + port("api", 8000);
    const url = `postgresql://postgres:${env.LOCAL_DB_PASSWORD}@${port("db", 5432)}/postgres`;
    const jwt = createJwt(env.LOCAL_JWT_SECRET);
    execute(process.execPath, ["--import", "tsx", "scripts/seed-worktree.ts"], {
      cwd: "spa", env: { HOME: env.HOME, PATH: env.PATH },
      input: JSON.stringify({ api, url, anon: jwt("anon"), service: jwt("service_role"), id }),
      stdio: ["pipe", "inherit", "inherit"],
    });
    return { NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("anon"),
      JWT_SECRET: env.LOCAL_JWT_SECRET, DATABASE_URL: url, DATABASE_POOLER_URL: url };
  }

  function archive(canRemove) {
    if (!existsSync(state)) return;
    const hasData = release();
    if (hasData) {
      // Reuse the saved image and health check even if T3 deleted the checkout.
      // The dump needs neither a published port nor a free Docker subnet.
      const { db } = JSON.parse(compose(["config", "--format", "json", "db"])).services;
      delete db.networks;
      delete db.ports;
      db.network_mode = "none";
      const input = JSON.stringify({
        services: { db }, volumes: { data: { external: true, name: project + "_data" } },
      });
      try {
        compose(["up", "-d", "--wait", "--wait-timeout", "120", "db"], { input }, "-");
        dump();
      } finally {
        release();
      }
    }
    // Reopening the thread during the dump vetoes removal. A failed initial
    // launch can leave just a registration and no data to back up.
    if (canRemove && !canRemove()) return false;
    if (hasData) {
      const current = resources();
      if (current.runtime || !current.volume) throw Error("Database changed during archive. Retry cleanup.");
      docker(["volume", "rm", project + "_data"]);
    }
    unlinkSync(state);
    if (existsSync(pending)) unlinkSync(pending);
    return true;
  }

  function dump() {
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
  }
  return { start, release, archive, dir, state, root };
}

function createJwt(secret) {
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return role => {
    const data = encode({ alg: "HS256", typ: "JWT" }) + "." +
      encode({ role, iss: "supabase", exp: Math.floor(Date.now() / 1000) + 365 * 86400 });
    return data + "." + createHmac("sha256", secret).update(data).digest("base64url");
  };
}
