import { Client } from "pg";
import { staffFixtures } from "./crm-fixtures";
import { weddings } from "./crm-chat-examples";
import type { Example } from "../src/utils/lib/crm/whatsapp";

// Only the opt-in local Dev command calls this. Store the original IDs in
// the runner's private schema so edits/restarts never reassign transcripts.
async function seed() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/postgres$/.test(url)) throw Error();
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query(`CREATE TABLE IF NOT EXISTS worktree.chat_demo (
      fixture text PRIMARY KEY, event_id uuid, contact_id uuid, person_id uuid)`);
    const examples: Example[] = [];
    for (const cast of weddings) {
      const fixture = cast[0].name;
      const existing = await db.query("SELECT 1 FROM worktree.chat_demo WHERE fixture=$1", [fixture]);
      if (!existing.rowCount) {
        const {
          rows: [staff],
        } = await db.query(
          "SELECT s.id,s.auth_user_id FROM crm_staff s JOIN auth.users u ON u.id=s.auth_user_id WHERE u.phone=$1",
          [staffFixtures[0].phone.slice(1)],
        );
        await db.query("SELECT set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: staff.auth_user_id }),
        ]);
        const contacts = [];
        for (const { name, role, phone } of cast) {
          const {
            rows: [person],
          } = await db.query(
            "INSERT INTO crm_people(full_name,phone_e164,created_by) VALUES ($1,$2,$3) RETURNING id",
            [name, phone, staff.id],
          );
          contacts.push({
            key: name,
            existing_person_id: person.id,
            relationship: role,
            is_primary: name === fixture,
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
                recipient_key: fixture,
                action: "call",
                assignee_staff_id: staff.id,
                due_at: "2027-01-15T12:00:00+05:30",
              },
            ],
          },
        ]);
        for (const contact of contacts) {
          await db.query(
            `INSERT INTO worktree.chat_demo SELECT $1,event_id,id,person_id
            FROM crm_event_contacts WHERE event_id=$2 AND person_id=$3`,
            [contact.key, event.id, contact.existing_person_id],
          );
        }
      }
      for (const { name, phone, conversation } of cast) {
        const {
          rows: [ids],
        } = await db.query(
          `SELECT event_id AS "eventId", contact_id AS "contactId",
          person_id AS "personId" FROM worktree.chat_demo WHERE fixture=$1`,
          [name],
        );
        if (!ids) throw Error();
        examples.push({ ...ids, name, phone, conversation });
      }
    }
    await db.query("COMMIT");
    process.stdout.write(JSON.stringify(examples));
  } finally {
    await db.end();
  }
}
seed().catch(() => {
  console.error("Could not prepare the local CRM chat examples.");
  process.exitCode = 1;
});
