import { localPassword as password, staffFixtures } from "./crm-fixtures";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { mutateBookingState } from "../src/utils/lib/booking";
import { defaultForm, Property } from "../src/utils/lib/bookingType";
import type { QueryExecutor } from "../src/utils/lib/helper";

// Intentionally public fixtures for the loopback-only stack.
const phone = "+919000000001";
const samples = [
  ["Demo Anya", Property.Bluehouse, "Inquiry", 2, 12000],
  ["Demo Ravi", Property.Glasshouse, "Quotation", 4, 18000],
  ["Demo Noor", Property.Castle, "Confirmed", 7, 24000],
  ["Demo Dev", Property.MeadowLane, "Preconfirmed", 12, 15000],
] as const;

// Compose can report a healthy gateway while Auth is still migrating.
async function waitForService(endpoint: string) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(1500), redirect: "error",
    }).catch(() => null);
    await response?.body?.cancel();
    if (response?.ok) return;
    await sleep(500);
  }
  throw Error(`Local service unavailable at ${endpoint}`);
}

async function seed() {
  const { api, url, service, anon, id } = JSON.parse(readFileSync(0, "utf8"));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(api) ||
      !/^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/postgres$/.test(url)) {
    throw Error("The worktree seed requires local Docker endpoints.");
  }
  await Promise.all(["auth/v1/health", "rest/v1/"].map(route => waitForService(`${api}/${route}`)));
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query("BEGIN");
    const marker = await db.query(
      "INSERT INTO worktree.applied VALUES ('fixtures-v1') ON CONFLICT DO NOTHING RETURNING name"
    );
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const client = createClient(api, anon, options);
    if (marker.rowCount) {
      const existing = await db.query("SELECT id FROM auth.users WHERE phone = $1", [phone.slice(1)]);
      const displayName = "Local " + id.slice(0, 5);
      if (!existing.rowCount) {
        const admin = createClient(api, service, options);
        const { error } = await admin.auth.admin.createUser({
          phone, password, phone_confirm: true, email_confirm: true,
          email: `local-${id}@example.invalid`, user_metadata: { display_name: displayName },
        });
        if (error) throw error;
      }
      const { data, error } = await client.auth.signInWithPassword({ phone, password });
      if (error) throw error;
      // createBooking owns a transaction. Use a savepoint for each booking
      // so only the outer COMMIT can publish the samples and their marker.
      const commands = new Map([
        ["BEGIN", "SAVEPOINT sample"],
        ["COMMIT", "RELEASE SAVEPOINT sample"],
        ["ROLLBACK", "ROLLBACK TO SAVEPOINT sample"],
      ]);
      const executor: QueryExecutor = {
        query: (sql, params) => db.query(commands.get(sql) ?? sql, params),
      };
      const date = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString();
      for (const [index, [name, property, status, days, total]] of Array.from(samples.entries())) {
        const paid = status === "Confirmed" ? total / 2 : 0;
        await mutateBookingState({
          ...defaultForm(), status, properties: [property],
          client: { name, phone: `900000010${index}` }, notes: "Synthetic worktree booking",
          startDateTime: date(days), endDateTime: date(days + 1),
          costs: [{ name: "Stay", property, amount: total }], totalCost: total,
          paid, payments: paid ? [{ amount: paid, paymentMethod: "Cash", dateTime: date(0) }] : [],
        }, { id: data.user.id, displayName }, { executor });
      }
      await client.auth.signOut({ scope: "local" });
    }
    const crm = await db.query(
      "INSERT INTO worktree.applied VALUES ('crm-fixtures-v1') ON CONFLICT DO NOTHING RETURNING name"
    );
    if (crm.rowCount) {
      const admin = createClient(api, service, options);
      for (const fixture of staffFixtures) {
        // Auth writes survive a failed seed transaction. Reuse only our own fixture.
        const email = `crm-${id}-${fixture.phone.slice(-3)}@example.invalid`;
        const existing = await db.query("SELECT id FROM auth.users WHERE email=$1 AND phone=$2",
          [email, fixture.phone.slice(1)]);
        let userId = existing.rows[0]?.id;
        if (!userId) {
          const { data, error } = await admin.auth.admin.createUser({
            email, phone: fixture.phone, password, phone_confirm: true, email_confirm: true,
            user_metadata: { display_name: fixture.name },
          });
          if (error) throw error;
          userId = data.user.id;
        }
        await db.query("INSERT INTO public.crm_staff(auth_user_id, display_name, active) VALUES ($1,$2,true)",
          [userId, fixture.name]);
      }
    }
    await db.query("COMMIT");
    if (marker.rowCount) console.log("Created the local test login and four sample bookings.");
  } finally {
    await db.end(); // Closing also rolls back an incomplete seed.
  }
}

seed().catch(error => {
  console.error("Local seed failed:", error.message);
  process.exitCode = 1;
});
