---
name: harden
description: Run a requested report-only independent review. Choose Light (1), Standard (2) or Deep (6 or 8) by impact.
---

# Harden

**Report only, even for P0.** Reviewers and lead leave the code, Git state,
database and services alone. Return the report in the conversation. Wait for
a separate request to implement fixes. Do not launch a team when someone is
asking about the skill itself.

| Request | Budget for the entire feature |
| --- | --- |
| `harden light` | One for cosmetic fixes and straightforward navigation |
| `harden` or `harden review` | Two by default for most fixes, minor logic changes and small features |
| `harden deep` | Six with `--deep-six` for large or high-risk work, eight with `--deep` for broad cross-system work |
| `harden plan` | Show the scope, brief and proposed team without dispatching |

The current agent leads. One independent review per role, with no reviewers
of reviewers, retries, follow-up rounds, implementation agents or nested
delegation. Eight children is the absolute ceiling across the whole run.
Count failed launches against the budget. Never sign off without at least
one independent reviewer. Require all assigned reports for completion.
The owner cannot count as a reviewer. Use one review per complete issue
or feature, even when it spans multiple files.

Classify the full issue diff by the likely consequences of a failure using
the [risk rules](../../../README.md#crm-ui-regression-checks). Honor explicit
team limits. Default to Standard. Justify Deep explicitly before dispatch. If the scope exceeds
the budget, report the gap instead of launching another team.

## 1. Establish the scope

Read the [architecture principles](../../../docs/architecture/principles.md).
For CRM QA require the issue ID, verified release ancestor and frozen
candidate SHAs. Review only that range. If missing, resolve it before
dispatch and never fall back to main for CRM QA.
For other work use the user's feature, base or commit range. Otherwise compare the current
worktree against the merge base of HEAD and the local `origin/main` reference.
Inspect `git status --short`, `git diff --stat <merge-base>` and relevant
diffs. Include staged, unstaged and relevant untracked source files for
a worktree review. Keep explicit commit-only reviews pinned. Never include
unrelated drafts, ignored files, production records or secrets in a brief.
If the base is unavailable or there is no identifiable change, resolve the
scope before dispatching. An empty diff alone is not a pass.

Write one short brief for everyone, using the user's words for the goal.
Include the base and head SHAs, local edits, relevant paths, acceptance
criteria, rules that must remain true, non-goals, known risks and available
test evidence. Separate user requirements from inferred behavior and open
questions. Check the smallest relevant example, such as a payment retry or
the same filter on a phone and desktop. Explain the scope and team to the user.

## 2. Dispatch once

Use the [planner](scripts/plan.mjs) from the repository root. It only prints
JSON. Running it never starts agents. Use the same mode for preview and tasks.

```sh
node .agents/skills/harden/scripts/plan.mjs --light
node .agents/skills/harden/scripts/plan.mjs --standard
node .agents/skills/harden/scripts/plan.mjs --deep-six
node .agents/skills/harden/scripts/plan.mjs --deep
```

For dispatch, pass the actual sanitized brief on stdin with `--tasks`.
A quoted here-document keeps the brief out of shell expansion. Replace the
example with the actual feature and exact revision information.

```sh
node .agents/skills/harden/scripts/plan.mjs --tasks <<'BRIEF'
Goal, acceptance criteria, base and head, local changes, files, ownership,
invariants, non-goals, test evidence and unresolved questions.
BRIEF
```

Light uses one Astra High reviewer for UI behavior, accessibility and tests.
Standard uses Astra High for behavior and implementation and Opus High
for workflow and regression coverage. Deep-six adds both architecture
roles, permissions and end-to-end coverage. Deep-eight uses the original
eight specialists. Use one plan only.

- In T3, follow the host's orchestration rules. Use `orchestrator_capabilities` according to the host's per-thread policy before `delegate_task`. Match each target to a configured, eligible provider. Set the corresponding `target.providerInstanceId` on each request. Respect the user's selected account. Never hard-code personal provider IDs in the repo.
- Verify `gpt-6.3-astra` with `reasoningEffort=high` and, except for Light, `claude-opus-5-5` with `effort=high` before launching. If a required model or setting is unavailable, explain what's missing and ask before changing the lineup. No silent substitution or CLI fallback.
- Send each selected row once as an independent read-only task. Keep the shared checkout stable. Use available concurrency, queue remaining roles as needed, track task IDs and honor the host's completion instructions. Record returned model and effort where available. If a task fails, mark that coverage missing. Never claim a complete review with missing reports.
- Outside T3, use an equivalent host-supported review facility only if the requested models and effort can be selected. Otherwise show the plan and explain the limitation. A plan is not a review.

## 3. Verify and report

The lead checks claims against the cited code, callers, tests and provided
evidence. Use non-mutating local checks where helpful. Never exercise a real
payment, access production or change a worktree to reproduce a report.
Group duplicate symptoms by cause. Resolve disagreements by tracing the
smallest counterexample. Keep unproven concerns in a separate section.
Recheck scope if the checkout moved while the team worked.

- **P0** — Immediate severe harm such as ongoing data loss or broad exposure of private records.
- **P1** — A credible release blocker such as double booking, a duplicated payment, unauthorized access or an unusable core workflow.
- **P2** — A bounded defect or demonstrated maintenance risk with a practical workaround.
- **P3** — A small local improvement with a specific benefit. Omit personal taste.

Lead with the highest verified risk. For each finding give location, scenario,
evidence, impact and the smallest proposed remedy. For architecture, cite
the principle, name the next change at risk and compare a simpler alternative.
Summarize coverage for each role, actual models, omitted checks and any open
decisions. If no findings survive, say what was verified and where uncertainty
remains. Stop after the report. A later fix request does not start another team.
