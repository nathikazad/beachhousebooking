# Beachhouse Booking

One Next.js app in `spa/` serves two products on one Supabase database.

| | Booking | CRM |
| --- | --- | --- |
| Job | Run reservations | Win event customers |
| Owns | Availability, holds, confirmations, payments | Inquiries, contacts, quotes, visits, reminders |
| Path | `/` | `/crm` |
| Code | Outside the `crm` folders | `crm` folders in `spa/src` |
| Tables | Existing tables | `crm_*` and `crm_private` |

They meet at the hold. Holding a date in the CRM creates a real Preconfirmed
reservation in Booking. Booking decides what is confirmed, and the CRM shows it.
Don't change Booking for a CRM feature without asking.

## Read before you change

- **Any code:** [architecture principles](docs/architecture/principles.md)
- **How the apps connect:** [Booking and CRM](docs/product/booking-and-crm.md)
- **CRM behavior:** [product guide](docs/product/README.md)
- **CRM screens:** [design guide](docs/product/design.md) · [design a feature in Paper](.agents/skills/design-feature/SKILL.md)
- **CRM data:** [data model](docs/architecture/crm-data-model.md)
- **Running it locally:** [worktree guide](README.md)

## Rules

Keep each business decision with its owner. Prefer the simplest design that
protects the behavior. Explain trade-offs in plain English.

Use synthetic data. Keep development isolated from production and other threads.
This repository is public, so keep customer details and secrets out of it.

Use [Harden](.agents/skills/harden/SKILL.md) only when the user asks for
that team review. Its reviewers report findings only. Ordinary development
and individual reviews do not launch a team.

Use [Ship it](.agents/skills/shipit/SKILL.md) only when the user asks to ship
or deploy. Production deploys from `main`; there is no release branch.
