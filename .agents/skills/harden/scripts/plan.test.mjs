import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

const brief = "Retry a payment without changing the balance twice. Compare the branch to its merge base.";
const run = (args, input = "") => spawnSync(process.execPath,
  [join(import.meta.dirname, "plan.mjs"), ...args], { input, encoding: "utf8" });

for (const [mode, size] of [["--standard", 2], ["--deep-six", 6], ["--deep", 8]]) {
  test(mode + " assigns " + size + " independent roles", () => {
    const args = [mode];
    const preview = JSON.parse(run(args).stdout);
    const tasks = JSON.parse(run([...args, "--tasks"], brief).stdout);
    assert.equal(tasks.length, size);
    assert.deepEqual(preview, tasks.map(({ title, target }) => ({ title, target })));
    assert.equal(new Set(tasks.map(t => t.title)).size, size);
    assert.ok(tasks.some(t => /coverage/.test(t.title)));
    assert.equal(tasks.some(t => t.title === "Permissions and data integrity"), size >= 6);
    const codex = tasks.filter(t => t.target.driverKind === "codex");
    assert.equal(codex.length, size / 2);
    for (const t of tasks) {
      assert.equal(t.role, "review");
      assert.equal(t.isolation, "shared");
      assert.ok(t.task.endsWith(brief));
      assert.deepEqual(t.target, codex.includes(t)
        ? { driverKind: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } }
        : { driverKind: "claudeAgent", model: "claude-opus-5-5", options: { effort: "high" } });
    }
    if (size === 2) {
      assert.deepEqual(preview, JSON.parse(run([]).stdout));
      assert.deepEqual(tasks, JSON.parse(run(["--tasks"], brief).stdout));
    }
  });
}

test("light limits UI review to one independent Astra task", () => {
  const input = "Keep the original photo switch visible on a short phone.";
  const preview = JSON.parse(run(["--light"]).stdout);
  const tasks = JSON.parse(run(["--light", "--tasks"], input).stdout);
  assert.deepEqual(preview, tasks.map(({ title, target }) => ({ title, target })));
  assert.deepEqual(tasks.map(t => t.title), ["UI behavior and accessibility"]);
  assert.deepEqual(tasks.map(t => t.target), [
    { driverKind: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } },
  ]);
  for (const t of tasks) {
    assert.equal(t.role, "review");
    assert.equal(t.isolation, "shared");
    assert.match(t.task, /^Read-only review/);
    assert.ok(t.task.endsWith(input));
  }
});

test("refuse incomplete task requests and unsupported modes", () => {
  for (const args of [["--tasks"], ["--light", "--tasks"], ["--deep", "--light"], ["--standard", "--light"], ["--deep-six", "--deep"], ["--fix"], ["--agents", "20"]]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
});
