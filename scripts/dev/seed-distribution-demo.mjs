#!/usr/bin/env node
/**
 * Seeds a running fake-supabase (scripts/dev/fake-supabase.mjs) with a demo for
 * the lead-distribution screens. LOCAL DEV ONLY.
 *
 *   node scripts/dev/seed-distribution-demo.mjs [--url http://127.0.0.1:54321] [--reset]
 *
 * Without --reset it stops if owner@oa.test already exists (safe to re-run).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SERVICE_KEY, ANON_KEY } from "./fake-supabase.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const URL_ = opt("url", process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321").replace(/\/$/, "");
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(URL_)) {
  console.error(`Refusing to seed ${URL_}: this seed only talks to a local fake.`);
  process.exit(1);
}

const H = { authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY, "content-type": "application/json" };
async function call(method, p, body, extra = {}) {
  const res = await fetch(`${URL_}${p}`, { method, headers: { ...H, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${text}`);
  return json;
}
const insert = (table, rows) => call("POST", `/rest/v1/${table}`, rows, { prefer: "return=representation" });
const ago = (days = 0, hours = 0) => new Date(Date.now() - days * 86400000 - hours * 3600000).toISOString();

try { await call("GET", "/__fake/health"); } catch {
  console.error(`Cannot reach the fake at ${URL_}. Start it first: node scripts/dev/fake-supabase.mjs --state <tmp>/fake.json`);
  process.exit(1);
}
if (flag("reset")) await call("POST", "/__fake/reset", {});

const existing = (await call("GET", "/auth/v1/admin/users?per_page=1000")).users;
if (existing.some((u) => u.email === "owner@oa.test")) {
  console.log("owner@oa.test already exists: nothing seeded (pass --reset to wipe and re-seed).");
  printEnv();
  process.exit(0);
}

// ── service areas, read from the real migration so they match the app ─────
const sql = fs.readFileSync(path.resolve(HERE, "../../supabase/migrations/0021_company_profiles_and_areas.sql"), "utf8");
const areas = [...sql.matchAll(/^\s*\('([a-z0-9-]+)',\s*'((?:[^']|'')*)',\s*'(CA|US)',\s*array\[([^\]]*)\]\)/gm)].map((m) => ({
  id: m[1], name: m[2].replace(/''/g, "'"), country: m[3], cities: [...m[4].matchAll(/'((?:[^']|'')*)'/g)].map((c) => c[1].replace(/''/g, "'")),
}));
if (!areas.some((a) => a.id === "metro-vancouver") || !areas.some((a) => a.id === "calgary")) throw new Error("could not parse service areas from 0021");
await insert("service_areas", areas);

// ── users ──────────────────────────────────────────────────────────────────
const mkUser = async (email, password, created_at) =>
  (await call("POST", "/auth/v1/admin/users", { email, password, email_confirm: true, created_at })).id;
const ownerId = await mkUser("owner@oa.test", "owner-dev-pass-1", ago(30));
await insert("user_credits", { user_id: ownerId, balance: 5000, plan: "monthly" });

// ── owner's agent, groups, posts, opportunities ────────────────────────────
const [agent] = await insert("agents", { user_id: ownerId, name: "Contractor Scout", goal: "Find homeowners asking for roofing, plumbing or HVAC work", location: "Metro Vancouver", keywords: "roof, plumber, furnace" });
const groupDefs = [
  { platform: "nextdoor", name: "Burnaby Heights", area_id: "metro-vancouver" },
  { platform: "nextdoor", name: "Kitsilano", area_id: "metro-vancouver" },
  { platform: "facebook", name: "Surrey Homeowners", area_id: "metro-vancouver" },
  { platform: "nextdoor", name: "Beltline Calgary", area_id: "calgary" },
];
const groups = await insert("groups", groupDefs.map((g, i) => ({
  user_id: ownerId, ...g, url: `https://demo.invalid/${g.platform}/${g.name.toLowerCase().replace(/\s+/g, "-")}`,
  active: true, owner_kind: "floozy", access: "public", last_scraped_at: ago(0, 3 + i),
})));

const T = {
  roofing: ["Our roof is leaking in two spots after the storm, who can come give a quote?", "Looking for a roofer to replace old cedar shingles, house built in 1985.", "Moss all over the roof, anyone recommend a good roof cleaning and repair company?", "Need an emergency tarp on the roof, tree branch came through last night.", "Quotes wanted for a full re-roof, about 1800 sq ft.", "Flat roof on our garage keeps pooling water, need someone reliable.", "Gutter and fascia damage plus a few missing shingles, who do you trust?", "Getting estimates for roof replacement, insurance is covering part of it."],
  plumbing: ["Hot water tank died this morning, need a plumber today if possible.", "Kitchen drain keeps backing up, tried a snake, any plumber recommendations?", "Looking for a plumber to install a new dishwasher line and fix a leaky tap.", "Basement bathroom rough-in, need a licensed plumber for a quote.", "Burst pipe under the sink, water everywhere, need help now.", "Low water pressure on the whole house, can anyone diagnose?", "Toilet keeps running and the shut-off valve is seized, who fixes this?", "Want to switch to a tankless water heater, who installs them?"],
  hvac: ["Furnace stopped working and it is freezing, need HVAC repair asap.", "Thinking of adding a heat pump, who does good installs around here?", "AC unit is blowing warm air, need a tech to look at it this week.", "Duct cleaning and furnace tune-up quotes please.", "Looking for a reliable HVAC company for annual maintenance.", "Our thermostat is acting up and the furnace short-cycles, any ideas?", "Need an estimate for a new furnace and AC combo, 2200 sq ft.", "Hearing rattling from the vents, can someone inspect the ductwork?"],
};
const scores = [55, 55, 55, 55, 62, 70, 48, 90, 85, 40, 77, 55, 66, 58, 81, 45, 72, 55, 63, 88, 51, 69, 74, 55];
const trades = ["roofing", "plumbing", "hvac"];
const posts = [], oppDefs = [];
for (let i = 0; i < 24; i++) {
  const trade = trades[i % 3];
  const text = T[trade][Math.floor(i / 3)];
  const g = groups[i % groups.length];
  const days = 1 + ((i * 7) % 20);
  const city = i === 4 ? "Burnaby" : i === 9 ? "Burnaby" : i === 13 ? "Calgary" : i === 17 ? "Calgary" : null;
  posts.push({
    user_id: ownerId, group_id: g.id, platform: g.platform, external_post_id: `demo-${i}`,
    post_url: i % 3 === 0 ? `https://demo.invalid/post/${i}` : null,
    author_name: ["Sam K.", "Priya N.", "Mike T.", "Linh P.", "Dana W.", "Chris H."][i % 6],
    posted_at: i % 2 === 0 ? ago(days) : null, raw_text: text, scraped_at: ago(days - 0.1 > 0 ? days - 0.1 : 0.5),
    trade, intent: "request", city, area_id: g.area_id, classified_at: ago(days - 0.05 > 0 ? days - 0.05 : 0.4),
  });
  oppDefs.push({ trade, text, g, days, city, score: scores[i] });
}
const insertedPosts = await insert("posts", posts);
await insert("opportunities", oppDefs.map((o, i) => ({
  user_id: ownerId, agent_id: agent.id, source_post_id: insertedPosts[i].id, platform: o.g.platform,
  author_name: posts[i].author_name, post_url: posts[i].post_url, location_mentioned: o.city,
  phone_number: i === 2 || i === 11 ? "604-555-01" + String(10 + i) : null,
  content: o.text, category: o.trade, intent_score: o.score, urgency: o.score >= 80 ? "high" : o.score >= 60 ? "medium" : "low",
  ai_summary: `Homeowner asking for ${o.trade} help.`, status: "new", source_kind: "own", created_at: ago(o.days),
})));

// ── clients ────────────────────────────────────────────────────────────────
const clients = [
  { email: "roof-van@oa.test", name: "Roof Van Co", trades: ["roofing"], area: "metro-vancouver", cities: [] },
  { email: "plumb-van@oa.test", name: "Plumb Van Co", trades: ["plumbing"], area: "metro-vancouver", cities: ["Burnaby", "Vancouver"] },
  { email: "roof-cgy@oa.test", name: "Roof Calgary Co", trades: ["roofing"], area: "calgary", cities: [] },
];
for (const [i, c] of clients.entries()) {
  const created = ago(1 + (i % 2), i);
  const id = await mkUser(c.email, "client-dev-pass-1", created);
  await insert("company_profiles", { user_id: id, business_name: c.name, owner_name: c.name.split(" ")[0], trades: c.trades, wanted_jobs: "Any job in our trade", created_at: created });
  await insert("client_service_areas", { user_id: id, area_id: c.area, cities: c.cities, created_at: created });
  await insert("user_credits", { user_id: id, balance: 300, plan: "trial" });
  await insert("credit_transactions", { user_id: id, amount: 300, reason: "trial_grant", balance_after: 300, metadata: {}, created_at: created });
}
await mkUser("new-nosetup@oa.test", "client-dev-pass-1", ago(0, 2));

console.log(`Seeded: ${areas.length} service areas, owner + 4 clients, 1 agent, ${groups.length} groups, ${posts.length} posts/opportunities.`);
console.log("Logins: owner@oa.test / owner-dev-pass-1 ; roof-van@, plumb-van@, roof-cgy@, new-nosetup@oa.test / client-dev-pass-1");
printEnv();

function printEnv() {
  console.log(`\n# .env.local for next dev\nNEXT_PUBLIC_SUPABASE_URL=${URL_}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}\nADMIN_EMAILS=owner@oa.test`);
}
