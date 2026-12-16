import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { withLifecycleLock } from "./worktree-db.mjs";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "booking-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a busy worktree blocks cleanup only for itself and releases the lock on failure", async t => {
  const dir = scratch(t);
  const other = scratch(t);
  await assert.rejects(withLifecycleLock(dir, async () => {
    await assert.rejects(withLifecycleLock(dir, () => assert.fail()), /in progress/);
    assert.equal(await withLifecycleLock(other, () => true), true);
    throw Error("interrupted setup");
  }), /interrupted setup/);
  assert.equal(await withLifecycleLock(dir, () => true), true);
});

test("archive retries after a transient failure and stops if a new setup takes over", async t => {
  t.mock.method(console, "log", () => {});
  const errors = t.mock.method(console, "error", () => {});
  const checkout = process.cwd();
  const dir = scratch(t);
  const state = join(dir, "state.json");
  const watch = join(dir, "watch");
  writeFileSync(state, "{}");
  writeFileSync(watch, "first");
  const cli = join(dir, "t3");
  writeFileSync(cli, `#!/bin/sh
if [ "$2" = show ]; then
  echo '{"thread":{"archived":true,"projectId":"test"}}'
else
  echo '[]'
fi
`, { mode: 0o700 });
  const previous = process.env.T3CODE_CLI_PATH;
  process.env.T3CODE_CLI_PATH = cli;
  const { monitor } = await import("./worktree-archive.mjs");
  if (previous) process.env.T3CODE_CLI_PATH = previous;
  else delete process.env.T3CODE_CLI_PATH;

  let attempts = 0;
  let pauses = 0;
  const checks = [];
  try {
    await monitor({ dir, state }, canRemove => {
      checks.push(canRemove());
      if (++attempts === 1) throw Error("Docker unavailable");
      writeFileSync(watch, "second");
      checks.push(canRemove());
      return false;
    }, "owner", "first", () => assert.ok(++pauses <= 2));
  } finally {
    process.chdir(checkout);
  }
  assert.equal(attempts, 2);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments[1]), ["Docker unavailable"]);
  assert.deepEqual(checks, [true, true, false]);
});
