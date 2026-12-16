import { Client } from "pg";
import { staffFixtures } from "./crm-fixtures";
import { savedExamples, weddings, type SavedParticipant } from "./crm-chat-examples";

class DemoError extends Error {}

async function activeStaff(db: Client, checkout: string) {
  for (const { phone } of staffFixtures) {
    const { rows } = await db.query(
      `SELECT s.id, s.auth_user_id FROM crm_staff s JOIN auth.users u ON u.id=s.auth_user_id
       WHERE s.active AND u.phone=$1 AND u.email=$2`,
      [phone.slice(1), `crm-${checkout}-${phone.slice(-3)}@example.invalid`],
    );
    if (rows[0]) return rows[0];
  }
  throw new DemoError("No active demo staff. Run Setup or reactivate a synthetic CRM account in this worktree.");
}

async function createWeddings(db: Client, checkout: string) {
  const staff = await activeStaff(db, checkout);
  await db.query("SELECT set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ sub: staff.auth_user_id }),
  ]);
  for (const cast of weddings) {
    const primaryKey = cast[0].key;
    const contacts = [];
    for (const { key, name, role, phone } of cast) {
      // create_event returns only the event ID. Capture each synthetic person
      // ID here so even identical names and phones cannot swap transcripts.
      const {
        rows: [person],
      } = await db.query(
        "INSERT INTO crm_people(full_name,phone_e164,created_by) VALUES ($1,$2,$3) RETURNING id",
        [name, phone, staff.id],
      );
      contacts.push({
        key,
        existing_person_id: person.id,
        relationship: role,
        is_primary: key === primaryKey,
      });
    }
    const {
      rows: [event],
    } = await db.query("SELECT crm_private.create_event($1)->>'event_id' AS id", [
      {
        request_id: crypto.randomUUID(),
        owner_staff_id: staff.id,
        channel: "whatsapp",
        received_on: "2026-12-09",
        notes: "Synthetic wedding · WhatsApp demo",
        contacts,
        functions: [{ name: "Wedding", event_date: "2027-02-12" }],
        follow_ups: [
          {
            recipient_key: primaryKey,
            action: "call",
            assignee_staff_id: staff.id,
            due_at: "2027-01-15T12:00:00+05:30",
          },
        ],
      },
    ]);
    for (const contact of contacts) {
      const saved = await db.query(
        `INSERT INTO worktree.chat_demo (fixture,event_id,contact_id,person_id)
         SELECT $1,event_id,id,person_id FROM crm_event_contacts WHERE event_id=$2 AND person_id=$3`,
        [contact.key, event.id, contact.existing_person_id],
      );
      if (saved.rowCount !== 1) {
        throw new DemoError("Could not identify a demo contact. Check the local CRM event seed before retrying.");
      }
    }
  }
}

// The whole demo is seeded in one transaction. On restart keep the original
// IDs, including when someone edited or removed a sample in the app.
async function seed() {
  const url = process.env.DATABASE_URL ?? "";
  const checkout = process.env.WORKTREE_ID ?? "";
  if (
    !/^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/postgres$/.test(url) ||
    !/^[a-f0-9]{12}$/.test(checkout)
  ) {
    throw new DemoError("Use node scripts/worktree.mjs dev --whatsapp with a local worktree database.");
  }
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query(`CREATE TABLE IF NOT EXISTS worktree.chat_demo (
      fixture text PRIMARY KEY, event_id uuid, contact_id uuid, person_id uuid)`);
    const existing = await db.query("SELECT 1 FROM worktree.chat_demo LIMIT 1");
    if (!existing.rowCount) await createWeddings(db, checkout);
    const { rows } = await db.query<SavedParticipant>(
      `SELECT fixture, event_id AS "eventId", contact_id AS "contactId", person_id AS "personId"
       FROM worktree.chat_demo`,
    );
    const participants = weddings.flat();
    const examples = savedExamples(participants, rows);
    await db.query("COMMIT");
    if (examples.length < participants.length) {
      console.warn("Skipped unseeded chat participants. Use a fresh worktree to preview new examples.");
    }
    process.stdout.write(JSON.stringify(examples));
  } finally {
    await db.end(); // Closing also rolls back an incomplete seed.
  }
}

seed().catch((error) => {
  console.error(
    error instanceof DemoError
      ? error.message
      : "Could not prepare the CRM chat demo. Check local Docker and run Setup before retrying.",
  );
  process.exitCode = 1;
});
