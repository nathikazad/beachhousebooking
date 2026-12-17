import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

const brief = "Retry a payment without changing the balance twice. Compare the branch to its merge base.";
const run = (args, input = "") => spawnSync(process.execPath,
  [join(import.meta.dirname, "plan.mjs"), ...args], { input, encoding: "utf8" });

for (const deep of [false, true]) {
  test(deep ? "deep extends one team to eight" : "standard assigns six independent roles", () => {
    const args = deep ? ["--deep"] : [];
    const preview = JSON.parse(run(args).stdout);
    const tasks = JSON.parse(run([...args, "--tasks"], brief).stdout);
    const size = deep ? 8 : 6;
    assert.equal(tasks.length, size);
    assert.deepEqual(preview, tasks.map(({ title, target }) => ({ title, target })));
    assert.equal(new Set(tasks.map(t => t.title)).size, size);
    for (const concern of ["bugs", "architecture", "code quality"]) {
      const pair = tasks.filter(t => ["Frontend " + concern, "Backend " + concern].includes(t.title));
      assert.equal(new Set(pair.map(t => t.target.model)).size, 2);
    }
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
    if (deep) {
      assert.deepEqual(tasks.slice(0, 6), JSON.parse(run(["--tasks"], brief).stdout));
      assert.deepEqual(tasks.slice(6).map(t => t.title), ["Permissions and data integrity", "End-to-end test coverage"]);
    }
  });
}

test("light limits UI review to one read-only task per provider", () => {
  const input = "Keep the original photo switch visible on a short phone.";
  const preview = JSON.parse(run(["--light"]).stdout);
  const tasks = JSON.parse(run(["--light", "--tasks"], input).stdout);
  assert.deepEqual(preview, tasks.map(({ title, target }) => ({ title, target })));
  assert.deepEqual(tasks.map(t => t.title), ["UI behavior", "Accessibility and regression coverage"]);
  assert.deepEqual(tasks.map(t => t.target), [
    { driverKind: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } },
    { driverKind: "claudeAgent", model: "claude-opus-5-5", options: { effort: "high" } },
  ]);
  for (const t of tasks) {
    assert.equal(t.role, "review");
    assert.equal(t.isolation, "shared");
    assert.match(t.task, /^Read-only review/);
    assert.ok(t.task.endsWith(input));
  }
});

test("refuse incomplete task requests and unsupported modes", () => {
  for (const args of [["--tasks"], ["--light", "--tasks"], ["--deep", "--light"], ["--fix"], ["--agents", "20"]]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
});
