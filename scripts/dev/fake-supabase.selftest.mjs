// Self-test for scripts/dev/fake-supabase.mjs, using the real @supabase/supabase-js.
//   node scripts/dev/fake-supabase.selftest.mjs
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { createFake, ANON_KEY, SERVICE_KEY } from "./fake-supabase.mjs";

const fake = createFake({});
const port = await fake.listen(0);
const URL = `http://127.0.0.1:${port}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL, SERVICE_KEY, opts);
let passed = 0;
const ok = (name) => { passed++; console.log(`  ok  ${name}`); };
const must = (r, what) => { assert.equal(r.error, null, `${what}: ${JSON.stringify(r.error)}`); return r.data; };

try {
  // users
  const owner = must(await admin.auth.admin.createUser({ email: "owner@oa.test", password: "pw-owner-1", email_confirm: true }), "createUser").user;
  const other = must(await admin.auth.admin.createUser({ email: "other@oa.test", password: "pw-other-1", email_confirm: true }), "createUser2").user;
  ok("admin.createUser");

  const list = must(await admin.auth.admin.listUsers({ perPage: 1 }), "listUsers");
  assert.equal(list.users.length, 1);
  assert.equal(must(await admin.auth.admin.listUsers({ perPage: 200 }), "listUsers all").users.length, 2);
  ok("auth.admin.listUsers (paging)");

  const gu = must(await admin.auth.admin.getUserById(owner.id), "getUserById");
  assert.equal(gu.user.email, "owner@oa.test");
  ok("auth.admin.getUserById");

  // sign in
  const me = createClient(URL, ANON_KEY, opts);
  const si = must(await me.auth.signInWithPassword({ email: "owner@oa.test", password: "pw-owner-1" }), "signIn");
  assert.ok(si.session.access_token && si.session.refresh_token);
  assert.equal(must(await me.auth.getUser(), "getUser").user.id, owner.id);
  const bad = await createClient(URL, ANON_KEY, opts).auth.signInWithPassword({ email: "owner@oa.test", password: "nope" });
  assert.ok(bad.error);
  ok("signInWithPassword / getUser / bad password rejected");

  const rf = must(await createClient(URL, ANON_KEY, opts).auth.refreshSession({ refresh_token: si.session.refresh_token }), "refresh");
  assert.ok(rf.session.access_token);
  ok("refresh token");

  // magic link switch flow (operator account switch)
  const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email: "other@oa.test" }), "generateLink");
  const sw = createClient(URL, ANON_KEY, opts);
  const vo = must(await sw.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "verifyOtp");
  assert.equal(vo.user.id, other.id);
  ok("generateLink + verifyOtp");

  // seed data via service role
  const agent = must(await admin.from("agents").insert({ user_id: owner.id, name: "Scout", goal: "find" }).select().single(), "insert agent");
  assert.ok(agent.id && agent.created_at);
  const grp = must(await admin.from("groups").insert({ user_id: owner.id, platform: "nextdoor", name: "Burnaby", url: "u1", owner_kind: "floozy", area_id: null }).select().single(), "insert group");
  assert.equal(grp.owner_kind, "floozy");
  assert.equal(grp.active, true);
  await admin.from("groups").insert({ user_id: owner.id, platform: "facebook", name: "Mine", url: "u2" }).select().single();
  const post = must(await admin.from("posts").insert({ user_id: owner.id, group_id: grp.id, platform: "nextdoor", author_name: "A", raw_text: "roof leak", posted_at: "3d" }).select().single(), "insert post");
  must(await admin.from("opportunities").insert([
    { user_id: owner.id, agent_id: agent.id, source_post_id: post.id, content: "roof leak", intent_score: 55 },
    { user_id: owner.id, agent_id: agent.id, content: "no post", intent_score: 80 },
  ]), "insert opportunities");
  ok("insert().select().single() with defaults");

  // embeds
  const opps = must(await me.from("opportunities").select("*, agents(name), posts:source_post_id(posted_at, scraped_at)").order("intent_score", { ascending: false }), "select embeds");
  assert.equal(opps.length, 2);
  assert.equal(opps[0].agents.name, "Scout");
  assert.equal(opps[0].posts, null);
  assert.equal(opps[1].posts.posted_at, "3d");
  assert.ok(opps[1].posts.scraped_at);
  ok("select * + agents(name) + alias:fkcolumn embed + order");

  const inner = must(await me.from("posts").select("id, groups!inner(name, area_id, owner_kind)").eq("groups.owner_kind", "floozy"), "inner");
  assert.equal(inner.length, 1);
  assert.equal(inner[0].groups.name, "Burnaby");
  const innerNone = must(await me.from("posts").select("id, groups!inner(name)").eq("groups.owner_kind", "client"), "inner none");
  assert.equal(innerNone.length, 0);
  const oneToMany = must(await me.from("agents").select("name, opportunities(content)"), "o2m");
  assert.equal(oneToMany[0].opportunities.length, 2);
  ok("groups!inner filtered on embedded column / one-to-many embed");

  // filters
  assert.equal(must(await me.from("opportunities").select("id").gte("intent_score", 60), "gte").length, 1);
  assert.equal(must(await me.from("opportunities").select("id").in("intent_score", [55, 80]), "in").length, 2);
  assert.equal(must(await me.from("opportunities").select("id").is("source_post_id", null), "is null").length, 1);
  assert.equal(must(await me.from("opportunities").select("id").not("source_post_id", "is", null), "not null").length, 1);
  assert.equal(must(await me.from("opportunities").select("id").or("intent_score.eq.55,content.ilike.*NO POST*"), "or").length, 2);
  assert.equal(must(await me.from("opportunities").select("id").ilike("content", "%roof%"), "ilike").length, 1);
  assert.equal(must(await me.from("opportunities").select("id").gte("created_at", "2020-01-01T00:00:00.000Z").limit(1), "limit").length, 1);
  ok("eq/gte/in/is/not.is/or/ilike/limit filters");

  // count head
  const head = await me.from("opportunities").select("id", { count: "exact", head: true });
  assert.equal(head.error, null);
  assert.equal(head.count, 2);
  const withCount = await me.from("opportunities").select("id", { count: "exact" }).range(0, 0);
  assert.equal(withCount.count, 2);
  assert.equal(withCount.data.length, 1);
  ok("count: exact + head");

  // update / delete
  const upd = must(await me.from("opportunities").update({ status: "contacted" }).eq("intent_score", 55).select().single(), "update");
  assert.equal(upd.status, "contacted");
  must(await me.from("opportunities").delete().in("intent_score", [80]), "delete");
  assert.equal(must(await me.from("opportunities").select("id"), "after delete").length, 1);
  ok("update().eq() and delete().in()");

  // single / maybeSingle
  const ms = await me.from("opportunities").select("id").eq("intent_score", 1).maybeSingle();
  assert.equal(ms.error, null);
  assert.equal(ms.data, null);
  const sg = await me.from("opportunities").select("id").eq("intent_score", 1).single();
  assert.equal(sg.error.code, "PGRST116");
  ok("maybeSingle on 0 rows -> null, single -> PGRST116");

  // duplicate PK / unique
  must(await admin.from("user_credits").insert({ user_id: owner.id, balance: 10 }), "credits");
  const dup = await admin.from("user_credits").insert({ user_id: owner.id, balance: 99 });
  assert.equal(dup.error.code, "23505");
  const dup2 = await admin.from("groups").insert({ user_id: owner.id, platform: "x", name: "dup", url: "u1" });
  assert.equal(dup2.error.code, "23505");
  must(await admin.from("lead_matches").insert({ post_id: post.id, user_id: other.id, score: 5, rank: 1 }), "lead_matches");
  const dup3 = await admin.from("lead_matches").insert({ post_id: post.id, user_id: other.id, score: 5, rank: 1 });
  assert.equal(dup3.error.code, "23505");
  ok("duplicate primary key / unique -> 23505");

  // upsert
  must(await admin.from("user_credits").upsert({ user_id: owner.id, balance: 42, plan: "monthly" }, { onConflict: "user_id" }), "upsert");
  const uc = must(await admin.from("user_credits").select("balance, plan").eq("user_id", owner.id).single(), "read upsert");
  assert.deepEqual(uc, { balance: 42, plan: "monthly" });
  const ign = await admin.from("user_credits").upsert({ user_id: owner.id, balance: 1 }, { onConflict: "user_id", ignoreDuplicates: true });
  assert.equal(ign.error, null);
  assert.equal(must(await admin.from("user_credits").select("balance").eq("user_id", owner.id).single(), "r").balance, 42);
  ok("upsert merge / ignore duplicates");

  // unknown column is rejected like PostgREST
  const unk = await admin.from("agents").insert({ user_id: owner.id, name: "x", goal: "y", nope: 1 });
  assert.equal(unk.error.code, "PGRST204");
  ok("unknown column -> PGRST204");

  // RLS
  const outsider = createClient(URL, ANON_KEY, opts);
  must(await outsider.auth.signInWithPassword({ email: "other@oa.test", password: "pw-other-1" }), "other signin");
  assert.equal(must(await outsider.from("opportunities").select("id"), "other opps").length, 0);
  assert.equal(must(await outsider.from("agents").select("id"), "other agents").length, 0);
  assert.equal(must(await outsider.from("lead_matches").select("post_id"), "other matches").length, 0);
  const forged = await outsider.from("agents").insert({ user_id: owner.id, name: "evil", goal: "x" });
  assert.ok(forged.error);
  const own = must(await outsider.from("agents").insert({ user_id: other.id, name: "mine", goal: "x" }).select().single(), "own insert");
  assert.equal(own.name, "mine");
  const credWrite = await outsider.from("user_credits").insert({ user_id: other.id, balance: 9999 });
  assert.ok(credWrite.error);
  const anon = createClient(URL, ANON_KEY, opts);
  assert.equal(must(await anon.from("agents").select("id"), "anon").length, 0);
  ok("a client JWT cannot read or write the owner's rows; operator-only tables are empty for users");

  // RPC
  const bal = must(await admin.rpc("adjust_credits", { p_user_id: other.id, p_amount: 300, p_reason: "trial_grant", p_metadata: {} }), "rpc grant");
  assert.equal(bal, 300);
  const spent = must(await admin.rpc("adjust_credits", { p_user_id: other.id, p_amount: -50, p_reason: "scan_batch", p_metadata: {} }), "rpc spend");
  assert.equal(spent, 250);
  const over = await admin.rpc("adjust_credits", { p_user_id: other.id, p_amount: -999, p_reason: "scan_batch", p_metadata: {} });
  assert.match(over.error.message, /insufficient_credits/);
  const twice = await admin.rpc("adjust_credits", { p_user_id: other.id, p_amount: 300, p_reason: "trial_grant", p_metadata: {} });
  assert.equal(twice.error.code, "23505");
  assert.equal(must(await admin.rpc("bump_rate_limit", { p_key: "k", p_window_start: "2026-01-01T00:00:00Z" }), "bump"), 1);
  assert.equal((await admin.rpc("nope")).error.code, "PGRST202");
  const userRpc = await outsider.rpc("adjust_credits", { p_user_id: other.id, p_amount: 1, p_reason: "x", p_metadata: {} });
  assert.ok(userRpc.error);
  ok("rpc adjust_credits / bump_rate_limit / unknown -> PGRST202 / user denied");

  // cascade on user delete + logout
  must(await admin.auth.admin.deleteUser(other.id), "deleteUser");
  assert.equal(must(await admin.from("agents").select("id").eq("user_id", other.id), "cascade").length, 0);
  must(await me.auth.signOut(), "signOut");
  ok("deleteUser cascades / signOut");

  console.log(`\nfake-supabase selftest: ${passed} groups passed`);
} catch (e) {
  console.error("\nSELFTEST FAILED:", e);
  process.exitCode = 1;
} finally {
  await fake.close();
}
