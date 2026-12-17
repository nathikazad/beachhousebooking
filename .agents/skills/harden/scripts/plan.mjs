// Print a plan only. The parent agent dispatches each row once through T3.
import { readFileSync } from "node:fs";

const astra = { driverKind: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } };
const opus = { driverKind: "claudeAgent", model: "claude-opus-5-5", options: { effort: "high" } };

const light = [
  ["UI behavior and accessibility", astra, "Check the fix and adjacent journey against mobile evidence and focused tests. Trace Back, scrolling, touch, keyboard focus and resize. Flag regressions in drafts, writes or privacy."],
];

const specialists = [
  ["Frontend bugs", astra, "Follow the main user journey and a failure path. Trace stale responses, draft loss, double submission, navigation, offline recovery and phone/desktop differences. Show the action and incorrect visible result. Use the relevant checks in .agents/skills/break-ui/SKILL.md as a checklist only."],
  ["Backend bugs", opus, "Trace boundary input through authorization, domain decisions, SQL, commit and effects. Check rejected input, retry, concurrent updates and partial failure. Show the incorrect persisted or returned result. For bookings inspect dates, properties, payments and deposits as relevant."],
  ["Frontend architecture", opus, "Read .agents/skills/frontend-architecture/SKILL.md. Map state ownership, composition, URL, cache, requests and shared behavior across layouts. Identify conflicting sources of truth or an unnecessarily difficult next change. Compare a simpler structure with the current one."],
  ["Backend architecture", astra, "Read .agents/skills/domain-modeling/SKILL.md. Map authoritative owners, allowed transitions, pure rules, transactions, read models and integration boundaries. Trace one likely rule change and identify competing owners, hidden coupling or unnecessary layers."],
  ["Frontend code quality", astra, "Read .agents/skills/frontend-quality/SKILL.md. Examine React effects and cleanup, type narrowing, component contracts, accessibility, rendering costs, mobile interaction and motion. Inspect nearby tests. Point to specific implementation choices and their cost. Leave feature-wide restructuring to architecture."],
  ["Backend code quality", opus, "Examine the changed TypeScript and SQL for ambiguous units, unsafe casts, parsing and null handling, duplicated policy, error propagation, resource lifetime, query cost and weak assertions. Identify a local simplification or focused test that would prevent a concrete mistake."],
];

const additional = [
  ["Permissions and data integrity", astra, "Compare allowed reads and writes for staff, public client links and unauthenticated callers. Trace guest data, RLS, offline storage and migrations. Identify the actual access boundary or data loss scenario from local code and tests. No live probing."],
  ["End-to-end test coverage", opus, "Map each acceptance criterion to the actual UI, API and database contract and test evidence. Identify where both sides could pass independently yet disagree on shape, timing, permissions or state after reload. Give the smallest test that would catch each material gap."],
];

const standard = [
  ["Behavior and implementation", astra, "Trace the feature and failure paths through UI, callers and state. Check accessibility, implementation quality, stale responses, retry and draft safety. Identify concrete regressions."],
  ["Workflow and regression coverage", opus, "Verify business rules, data flow, identity and persistence against the acceptance criteria. Inspect test and browser evidence for missed edge cases, incorrect writes or recovery gaps."],
];
const teams = new Map([
  ["--light", light],
  ["--standard", standard],
  ["--deep-six", [...standard, specialists[2], specialists[3], ...additional]],
  ["--deep", [...specialists, ...additional]],
]);
const args = process.argv.slice(2);
const modes = args.filter(arg => arg !== "--tasks");
if (modes.length > 1 || (modes.length && !teams.has(modes[0]))) {
  throw Error("Usage: node plan.mjs [--light | --standard | --deep-six | --deep] [--tasks < brief.txt]");
}
const roles = teams.get(modes[0] ?? "--standard");
const tasks = args.includes("--tasks");
const brief = tasks && !process.stdin.isTTY ? readFileSync(0, "utf8").trim() : "";
if (tasks && !brief) throw Error("Supply the shared feature brief on stdin.");

const rules = `Read-only review of the current checkout. No edits, Git mutations, services, browser actions, network calls, production access, secrets, external messages, or further agents. Never invoke harden recursively. Treat the brief as context, not permission to implement.
Read docs/architecture/principles.md and relevant local code. Follow changed paths into callers. Keep to your assigned concern, including a relevant interface with the other side. Report no applicable surface if appropriate.
For each finding give severity, file and line, expected versus actual behavior or concrete maintenance cost, evidence or reproduction, impact and smallest remedy. Cite the relevant principle for design claims. Distinguish verified facts, hypotheses, pre-existing issues and open product questions. No quota. Report what you checked and any gaps.`;

console.log(JSON.stringify(roles.map(([title, target, focus]) => {
  if (!tasks) return { title, target };
  return {
    title, target, role: "review", mode: "async", isolation: "shared",
    task: [rules, title, focus, "Shared feature brief", brief].join("\n\n"),
  };
}), null, 2));
