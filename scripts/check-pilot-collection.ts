import { draftBudget, PILOT, LEAD_COST, DRAFT_COST } from "../lib/pilot-plans";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pilotLeadRemaining } from "../lib/pilot-capacity";
import { evaluateAgentPosts } from "../lib/scan-agent";
import { matchAreaPosts, tradeAgent } from "../lib/lead-matcher";
import { collectPublicAreaGroups } from "../lib/floozy-collect";

const collector = "00000000-0000-0000-0000-00000000000a";
const env = { FLOOZY_COLLECTOR_USER_IDS: collector, APIFY_TOKEN: "fake" };
const area = "metro-vancouver";
const posts = ["Burnaby", "Vancouver"].map((city, i) => ({
  id: String(i), platform: "facebook", group_id: "group", area_id: area,
  groups: { owner_kind: "floozy", area_id: area },
  raw_text: `Can anyone recommend a good roofer to repair our leaking roof in ${city}?`,
}));
const verdicts = posts.map((_, i) => ({
  index: i + 1, relevant: true, intent_score: 90, urgency: "high" as const,
  estimated_value: "Unknown", ai_summary: "Roof leak", category: "Roofing",
  location_mentioned: null, phone_number: null,
}));

function fixture(slots: number | null, status = "active", balance = 50) {
  const writes: string[] = [];
  const marked: string[] = [];
  const tables: Record<string, unknown[]> = {
    posts, user_credits: [{ balance }], subscriptions: status ? [{ status, plan: "weekly" }] : [],
    company_profiles: [{ user_id: "client", trades: ["roofing"] }],
    client_service_areas: [{ user_id: "client", area_id: area }],
    groups: [{ id: "group", area_id: area, last_scraped_at: null }],
  };
  const db = {
    rpc(name: string) {
      assert.equal(name, "pilot_lead_remaining");
      return { data: slots, error: slots === null ? { code: "PGRST202" } : null };
    },
    from(table: string) {
      let rows = tables[table] ?? [];
      const q = {
        select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q,
        limit: () => q, gte: () => q, update: () => q,
        lt() { rows = []; return q; },
        maybeSingle: () => ({ data: rows[0] ?? null }),
        single: () => ({ data: rows[0] }),
        upsert(items: { source_post_id: string }[]) {
          marked.push(...items.map((item) => item.source_post_id));
          return { error: null };
        },
        insert(payload: { source_post_id: string } | { source_post_id: string }[]) {
          if (table === "opportunities") {
            for (const row of [payload].flat()) {
              writes.push(row.source_post_id);
              if (slots !== null) slots--;
            }
          }
          rows = [{ id: "saved" }];
          return q;
        },
        then(resolve: (value: unknown) => void) { resolve({ data: rows, error: null }); },
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { db, writes, marked };
}

async function check() {
  for (const status of ["active", "trialing", "past_due"]) {
    assert.equal(await pilotLeadRemaining(fixture(null, status).db, "client"), 0);
  }
  assert.equal(await pilotLeadRemaining(fixture(null, "").db, "client"), -1);
  assert.equal(await pilotLeadRemaining(fixture(-1).db, "client"), -1);

  assert.equal(await pilotLeadRemaining(fixture(3, "active", 4).db, "client"), 0);
  assert.equal(await pilotLeadRemaining(fixture(3, "active", 9).db, "client"), 1);
  let calls = 0;
  const evaluate = async () => { calls++; return verdicts; };
  const scan = (db: SupabaseClient) =>
    evaluateAgentPosts(db, tradeAgent("roofing", null), "client", 7, null, 100, false, { evaluate });
  const blocked = fixture(0);
  await assert.rejects(scan(blocked.db), /paused/);
  const ai = {
    classify: async () => { calls++; return JSON.stringify(posts.map(() => ({ intent: "request", trade: "roofing" }))); },
    score: evaluate,
  };
  await matchAreaPosts(blocked.db, { budgetMs: 300000, env, ai });
  const collected = await collectPublicAreaGroups(blocked.db, { budgetMs: 300000, env });
  assert.equal(collected.groupsRead, 0);
  assert.equal(collected.log.length, 0);
  assert.equal(calls, 0);

  const direct = fixture(1);
  const result = await scan(direct.db);
  assert.equal(result.opportunitiesFound, 1);
  assert.equal(result.remaining, 1);
  assert.deepEqual(direct.writes, ["0"]);
  assert.deepEqual(direct.marked, ["0"]);
  const shared = fixture(1);
  const match = await matchAreaPosts(shared.db, { budgetMs: 300000, env, ai });
  assert.equal(match.deliveries, 1);
  assert.deepEqual(shared.writes, ["0"]);
  assert.equal(calls, 3);
  console.log("Pilot collection checks passed.");
}

check().catch((error) => { console.error(error); process.exitCode = 1; });

assert.equal(draftBudget("monthly"), 300);
assert.equal(draftBudget("weekly"), 75);
assert.equal(PILOT.monthly.credits, 100 * LEAD_COST + 300 * DRAFT_COST);
assert.equal(PILOT.weekly.credits, 20 * LEAD_COST + 75 * DRAFT_COST);
