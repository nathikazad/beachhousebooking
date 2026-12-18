# Beachhouse Booking

Before designing, changing or reviewing application code, read the relevant
parts of [our architecture principles](docs/architecture/principles.md).
Keep each business decision with its owner. Prefer the simplest design
that protects the behavior. Explain trade-offs in plain English.

Use the [worktree guide](README.md) for local commands and synthetic data.
Keep development isolated from production and other threads.

Use [Harden](.agents/skills/harden/SKILL.md) only when the user asks for
that team review. Its reviewers report findings only. Ordinary development
and individual reviews do not launch a team.

Use [Ship it](.agents/skills/shipit/SKILL.md) only when the user asks to ship
or deploy. Production deploys from `main`; there is no release branch.
