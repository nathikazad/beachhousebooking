// Exercise an actual populated upgrade using the *same* disposable database
// and migration ledger as crm-db test. No CLI URL or ambient database access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("../spa/package.json", import.meta.url))("pg");
const migration = "20261217190000_crm_event_quote_and_overnight.sql";
const matchReview = "20261217190100_crm_quote_match_review.sql";
const retiredNotes = "20261218100000_crm_retire_next_step_and_service_notes.sql";
const functionDates = "20261218140000_crm_function_dates.sql";
const bookingStages = "20261218150000_crm_booking_stages.sql";
const eventQuotes = "20261225190000_crm_saved_event_quotes.sql";
const read = file => readFileSync("supabase/" + file, "utf8");

export async function rehearseUpgrade(stack, signal) {
  const start = async beforeMigration => {
    signal.throwIfAborted();
    const { DATABASE_URL } = await stack.start(() => {}, { beforeMigration });
    assert(/^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/postgres$/.test(DATABASE_URL));
    return DATABASE_URL;
  };
  const db = new Client({ connectionString: await start(migration) });
  await db.connect();
  const query = sql => db.query(sql);
  // Only locally defined stages and table names are safe to print on failure.
  let stage = "pre-migration inventory";
  const equalRows = async (original, copy) => {
    stage = "compare " + original;
    const { rows } = await query(`select not exists (table ${original} except all table ${copy})
      and not exists (table ${copy} except all table ${original}) as identical`);
    assert(rows[0].identical, "Unexpected change to " + original);
  };
  const checkLegacy = async () => {
    for (const [table, old] of [["crm_quote_options", "old_option"], ["crm_quote_versions", "old_version"],
      ["crm_stays", "old_stay"], ["crm_events", "old_events"], ["crm_event_history", "old_history"]])
      await equalRows("public." + table, old);
    await equalRows("crm_private.function_undo", "old_function_undo");
    await equalRows("public.crm_function_choices", "old_choices");
    const { rows } = await query("select to_regclass('crm_private.bh101_recovery') is null as rolled_back");
    assert(rows[0].rolled_back);
  };
  async function recover() {
    for (const name of ["stay", "undo", "option", "version", "event"]) {
      stage = "recover " + name;
      await query(`create temp table recovered_${name} as
        select r.* from crm_private.bh101_recovery a,
          lateral jsonb_populate_record(null::old_${name},a.payload) r where a.source='${name}'`);
      await equalRows("old_" + name, "recovered_" + name);
      await query("drop table recovered_" + name);
    }
    await equalRows("public.crm_event_history", "old_history");
    await equalRows("public.crm_function_choices", "old_choices");
    for (const table of bookingTables) await equalRows("public." + table, "old_" + table);
    stage = "reconcile versions, matches, pricing guards and Undo";
    await query(read("tests/upgrades/bh101-verify.sql"));
  }
  const bookingTables = ["bookings", "booking_occupancies", "booking_payments",
    "booking_cost_items", "booking_security_deposits"];
  try {
    await query(read("tests/upgrades/bh101.sql"));
    const [counts, routines, dependencies, policies, grants] = await query(read("audits/pre_migration_crm_event_quote.sql"));
    console.log("Populated CRM inventory", counts.rows[0], routines.rowCount, "routines,",
      dependencies.rowCount, "catalog dependencies,", policies.rowCount, "policies,", grants.rowCount, "grants");
    for (const table of bookingTables) await query(`create temp table old_${table} as table public.${table}`);

    const sql = [migration, matchReview].map(name => read("migrations/" + name)).join("\n");
    stage = "reject unknown dependencies";
    await query("begin");
    await query(`create function crm_private.unexpected_reader() returns bigint language plpgsql as
      $$ begin return (select count(*) from public.crm_stays); end $$`);
    await assert.rejects(query(sql), { code: "CR101" });
    await query("rollback");
    await checkLegacy();

    stage = "apply both migrations in the rollback trial";
    await query("begin");
    await query(sql);
    await recover();
    await assert.rejects(query("select 1/0"), { code: "22012" });
    await query("rollback");
    await checkLegacy();
    console.log("Dependency guard, typed recovery and rollback after storage retirement passed");

    stage = "populated quote upgrade";
    await start("20261217195900_crm_legacy_blank_notes.sql");
    await recover();
    stage = "seed reminders on the prior release";
    await query(read("tests/upgrades/bh102.sql"));
    for (const step of ["populated reminder upgrade", "repeat startup"]) {
      stage = step;
      await start(retiredNotes);
      await recover();
      stage = "verify reminder upgrade";
      await query(read("tests/upgrades/bh102-verify.sql"));
      await equalRows("old_reminders", "upgraded_reminders");
    }
    console.log("Reminder backfill and repeat startup preserved all legacy fields and lifecycle states");
    // The previous migration retires a column still used in BH-101's typed
    // checkpoint. Compare that checkpoint before retirement, then advance
    // to the release immediately preceding the new date fields.
    stage = "advance past retired service notes";
    await start(functionDates);
    await query(`create temp view retained_choices as
      select function_id,venues,dj,kitchen,valet,beach_setup,stay_requested from old_choices`);
    await equalRows("public.crm_function_choices", "retained_choices");
    stage = "prepare populated date upgrade";
    await query(read("tests/upgrades/bh108.sql"));
    const verifyDates = async (upgraded) => {
      stage = "verify date " + (upgraded ? "upgrade" : "rollback");
      if (upgraded) await query(read("tests/upgrades/bh108-verify.sql"));
      else {
        const { rows } = await query(`select count(*) from information_schema.columns
          where table_schema='public' and table_name='crm_functions' and column_name='event_month'`);
        assert.equal(rows[0].count, "0");
      }
      await query(`create or replace temp view date_functions as
        select to_jsonb(f)-'event_month' as body from public.crm_functions f;
        create or replace temp view date_undo as
        select to_jsonb(u) #- '{removed,event_month}' as body from crm_private.function_undo u`);
      await equalRows("date_functions", "prior_functions");
      await equalRows("date_undo", "prior_undo");
      await equalRows("crm_private.booking_references", "prior_references");
      await equalRows("crm_private.booking_coverage", "prior_coverage");
      await equalRows("public.crm_event_history", "prior_history");
      for (const table of bookingTables) await equalRows("public." + table, "old_" + table);
    };
    stage = "trial function date migration";
    await query("begin");
    await query(read("migrations/" + functionDates));
    await verifyDates(true);
    await query("rollback");
    await verifyDates(false);
    for (const step of ["populated function date upgrade", "repeat function date startup"]) {
      stage = step;
      await start(bookingStages);
      await verifyDates(true);
    }
    console.log("Date upgrade, rollback, old-client replay, protected links and pending time-only Undo passed");
    stage = "populated Booking stage upgrade and rollback";
    const [fixture, verify] = read("tests/upgrades/bh110.sql").split("-- APPLY BH-110");
    await query(fixture);
    await query(read("migrations/" + bookingStages));
    await query(verify);
    await start(eventQuotes);
    stage = "saved-event quote upgrade";
    await query(`create temp table prior_prices as select to_jsonb(v) as original from public.crm_quote_versions v;
      create temp table prior_quote_events as table public.crm_events;
      create temp table prior_quote_history as table public.crm_event_history`);
    const checkPrices = async () => {
      await equalRows("public.crm_events", "prior_quote_events");
      await equalRows("public.crm_event_history", "prior_quote_history");
      const { rows } = await query(`select count(*) as changed from public.crm_quote_versions v
        full join prior_prices p on p.original->>'id'=v.id::text
        where (to_jsonb(v) - array['title','notes','previous_version_id','request_id','event_revision'])
          is distinct from p.original`);
      assert.equal(rows[0].changed, "0");
    };
    await query("begin");
    await query(read("migrations/" + eventQuotes));
    await checkPrices();
    await query("rollback");
    await checkPrices();
    assert.equal((await query("select count(*) from information_schema.columns where table_schema='public' and table_name='crm_quote_versions' and column_name='title'")).rows[0].count,"0");
    await start();
    await start();
    await checkPrices();
    console.log("Saved-event quote migration, rollback, restart and original history passed");
    for (const table of bookingTables) await equalRows("public." + table, "old_" + table);
    console.log("Booking stage upgrade, legacy work retention, rollback and repeat startup passed");
    stage = "verify ledger entries";
    const { rows } = await query(`select (select count(*) from public.crm_quote_versions) as versions,
      (select count(current_quote_version_id) from public.crm_events) as selected,
      (select count(*) from public.crm_events where quote_needs_review) as flagged,
      (select count(*) from crm_private.bh101_recovery) as recovered,
      (select count(*) from worktree.applied where name='${migration}') as deployments,
      (select count(*) from worktree.applied where name='${matchReview}') as match_deployments,
      (select count(*) from worktree.applied where name='${functionDates}') as date_deployments`);
    assert.equal(rows[0].deployments, "1");
    assert.equal(rows[0].match_deployments, "1");
    assert.equal(rows[0].date_deployments, "1");
    console.log("CRM upgrade, recovery, repeat deployment and unchanged Booking rows passed", rows[0]);
  } catch (error) {
    // Do not print driver errors containing SQL values or connection details.
    const code = /^[A-Z0-9_]+$/.test(error.code) ? error.code : "unknown error";
    const position = /^\d+$/.test(error.position) ? " at character " + error.position : "";
    throw Error("Local upgrade failed during " + stage + " with " + code + position);
  } finally {
    await db.end();
  }
}
