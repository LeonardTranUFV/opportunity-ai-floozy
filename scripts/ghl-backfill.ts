// Send existing Opportunity AI accounts (and unsent /start sign-ups) to GoHighLevel.
//
// Dry run by default: prints COUNTS only, never an email, a name or a number,
// and sends nothing.
//
//   npx tsx scripts/ghl-backfill.ts                       # dry run, accounts with a trial
//   npx tsx scripts/ghl-backfill.ts --waitlist            # also count /start rows not yet in GHL
//   npx tsx scripts/ghl-backfill.ts --send [--waitlist]   # actually push (needs GHL_API_KEY + GHL_LOCATION_ID)
//   npx tsx scripts/ghl-backfill.ts --env .env.worker     # another credentials file (default .env)
//   npx tsx scripts/ghl-backfill.ts --send --limit 1      # just one, to try it
//
// Accounts: confirmed email, trial started (a trial_grant credit row), not an
// operator (ADMIN_USER_IDS / ADMIN_EMAILS) and not a Floozy collector. Tag oa-signup
// (plus oa-test for +oatest / +oademo aliases). GHL upserts by email, so running it
// twice updates the same contacts rather than duplicating them.

import path from "path";
import { fileURLToPath } from "url";
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : undefined;
};
config({ path: path.resolve(__dirname, "..", value("--env") ?? ".env") });

async function main() {
  // Imported after dotenv so the modules read the loaded env.
  const { ghlConfig, pushToGhl, signupPerson } = await import("../lib/ghl");
  const { planSignupBackfill } = await import("../lib/ghl-backfill");
  const { isAdminIdentity } = await import("../lib/privileges");
  const { collectorIds } = await import("../lib/floozy-collect");
  const { signupName } = await import("../lib/signup-ghl");
  const { waitlistPerson, WAITLIST_TRADES } = await import("../lib/waitlist");

  const send = flag("--send");
  const limit = Number(value("--limit") ?? Infinity);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.log("FAIL  NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing from the env file");
    process.exit(1);
  }
  const ghl = ghlConfig();
  if (send && !ghl) {
    console.log("FAIL  --send needs GHL_API_KEY and GHL_LOCATION_ID in the env file");
    process.exit(1);
  }
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

  // Every auth user, a page at a time.
  const users: { id: string; email?: string | null; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> }[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers: ${error.message}`);
    users.push(...data.users);
    if (data.users.length < 200) break;
  }

  const { data: grants, error: grantErr } = await db
    .from("credit_transactions")
    .select("user_id")
    .eq("reason", "trial_grant");
  if (grantErr) throw new Error(`credit_transactions: ${grantErr.message}`);
  const trialIds = new Set((grants ?? []).map((g: { user_id: string }) => g.user_id));

  const collectors = new Set(await collectorIds(db as never));
  const plan = planSignupBackfill(users, trialIds, (id, email) => collectors.has(id) || isAdminIdentity(id, email));

  console.log(`mode                     : ${send ? "SEND" : "dry run (nothing sent)"}`);
  console.log(`GHL configured           : ${ghl ? "yes" : "no"}`);
  console.log(`accounts                 : ${plan.accounts}`);
  console.log(`  no trial started       : ${plan.noTrial}`);
  console.log(`  email not confirmed    : ${plan.unconfirmed}`);
  console.log(`  operator / collector   : ${plan.operators}`);
  console.log(`  to send (oa-signup)    : ${plan.send.length}  (of which test aliases, also oa-test: ${plan.testAliases})`);

  let waitlistRows: Record<string, unknown>[] = [];
  if (flag("--waitlist")) {
    const { data, error } = await db.from("waitlist_signups").select("*").is("ghl_synced_at", null);
    if (error) console.log(`waitlist                 : not readable (${/waitlist_signups/.test(error.message) ? "migration 0026 not applied" : "error"})`);
    else {
      waitlistRows = data ?? [];
      console.log(`waitlist rows not in GHL : ${waitlistRows.length}`);
    }
  }

  if (!send) {
    console.log("\nDry run. Add --send to push these to GoHighLevel.");
    return;
  }

  let ok = 0;
  let failed = 0;
  for (const u of plan.send.slice(0, limit)) {
    const r = await pushToGhl(signupPerson({ email: u.email!, name: signupName(u) }), { config: ghl });
    if (r.ok) ok++;
    else failed++;
  }
  for (const row of waitlistRows.slice(0, limit)) {
    const utm = (row.utm ?? {}) as Record<string, string>;
    const person = waitlistPerson(
      {
        name: String(row.name),
        trade: WAITLIST_TRADES.some((t) => t.id === row.trade) ? String(row.trade) : "other",
        area: String(row.area),
        email: String(row.email),
        phone: String(row.phone),
        emailConsent: !!row.email_consent_at,
        smsConsent: !!row.sms_consent_at,
        source: String(row.source || "direct"),
        utm,
        landing: (row.landing_page as string) ?? null,
        referrer: (row.referrer as string) ?? null,
      },
      new Date(String(row.updated_at ?? row.created_at))
    );
    const r = await pushToGhl(person, { config: ghl });
    if (r.ok) {
      ok++;
      await db
        .from("waitlist_signups")
        .update({ ghl_contact_id: r.contactId, ghl_synced_at: new Date().toISOString(), ghl_error: null })
        .eq("id", row.id as string);
    } else failed++;
  }
  console.log(`\nsent: ${ok}   failed: ${failed}`);
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
