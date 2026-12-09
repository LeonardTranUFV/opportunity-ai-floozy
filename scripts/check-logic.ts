/**
 * Self-checks for the pure logic that the app can't exercise without a live
 * logged-in browser session.
 *
 *   npm run check
 *
 * These cover the pre-AI filter, the scraper's broken-selector canary, the
 * feed-JSON shape readers, and the adaptive throttle. All four decide things
 * that are invisible when they go wrong — a filter that drops real leads, a
 * canary that never fires, a shape reader that silently matches nothing —
 * which is exactly the class of bug worth pinning down with fixtures.
 *
 * Deliberately dependency-free: the project has no test runner, and adding one
 * to guard four pure functions would cost more than it returns.
 */
import { filterPostsForAgent, describeFilter, parseNegativePhrases } from "../lib/post-filter";
import { diagnosePlatform, type GroupOutcome } from "../lib/scraper";
import { extractPostsFromBodies } from "../lib/feed-capture";
import { DomainThrottle, classifyResponse, checkTarget } from "../lib/fetchers";
import { redactProviderSecrets } from "../lib/remote-browser";
import { scoreLead, WEAK_CAP } from "../lib/lead-score";
import { providerChain, readyProviders, extractJson, cooldownFor } from "../lib/ai-provider";
import { readFileSync } from "node:fs";
import { accountLabel, decideSwitch, openOperatorPass, sealOperatorPass, sortAccounts } from "../lib/account-switch";
import { sealStorageState } from "../lib/session-crypto";
import { cleanFacebookGroupUrl, parseGroupRequest, parseGroupReview } from "../lib/group-requests";
import { collectorIds } from "../lib/floozy-collect";
import path from "node:path";
import { SERVICE_AREAS, areaSlug, areaForCity, choiceCovers, serviceAreaSeedSql } from "../lib/service-areas";
import { normalizeProfileInput, toBusinessProfile, isNotMigrated, EMPTY_PROFILE } from "../lib/company-profile";
import {
  floozyCollectorIds,
  collectSettings,
  pickDueGroups,
  apifyAllowance,
  utcDayStart,
  parseAreaGroupFile,
  collectPublicAreaGroups,
} from "../lib/floozy-collect";
import { isOffCloudByPolicy, withCloudPolicy } from "../lib/collection-mode";
import {
  matchSettings,
  parseClassification,
  placeOf,
  jobTerms,
  rankCandidates,
  matchAreaPosts,
  type Candidate,
} from "../lib/lead-matcher";
import {
  cardRequiredFrom,
  cardRequiredFor,
  trialOffer,
  firstChargeDate,
  renewalSentence,
  subscriptionCheckoutParams,
} from "../lib/card-trial";
import { emailHadSubscription, setCancelAtPeriodEnd, createCheckoutSession, readLiveSubscription, stripeApiBase } from "../lib/stripe";
import { getFreeTrial } from "../lib/free-trial";
import { TrialEndedError } from "../lib/credits";
import {
  addDays,
  cityInText,
  clientStatus,
  commitDistribution,
  copyIsUntouched,
  DEFAULT_FILTERS,
  deliverDueAssignments,
  filterLeads,
  guessTrade,
  inferPlace,
  loadClients,
  locationLabel,
  normalizeFilters,
  normalizeSettings,
  planDistribution,
  prepareDistribution,
  recentBatches,
  undoDistribution,
  type PlanClient,
  type PoolLead,
} from "../lib/lead-distribution";
import { toCsv, sourceLabel, type Lead as DigestLead } from "../lib/lead-digest";

let failures = 0;
let checks = 0;
/** Checks that need to await something; the tally waits for them. */
const asyncChecks: Promise<void>[] = [];

function check(label: string, passed: boolean, detail?: string): void {
  checks++;
  if (!passed) failures++;
  console.log(`${passed ? "  ok  " : " FAIL "} ${label}${detail ? `  — ${detail}` : ""}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

// ---------------------------------------------------------------- pre-filter
section("lib/post-filter");
{
  const agent = { negative_keywords: "hiring roofer, roofing job, DIY roof, job" };

  check(
    "single-word negatives are not enforced locally",
    !parseNegativePhrases(agent.negative_keywords).includes("job"),
    "a bare word like 'job' would swallow real leads; only phrases are safe to match literally"
  );

  const posts = [
    { id: "keep-urgent", raw_text: "My roof is leaking badly after last night's storm, need someone asap in Burnaby" },
    { id: "keep-ask", raw_text: "Anyone recommend a good roofer? Getting quotes this week." },
    { id: "dupe-of-ask", raw_text: "Anyone   recommend a good ROOFER?  Getting quotes this week." },
    { id: "drop-hiring", raw_text: "Now hiring roofer for our crew, competitive pay, apply within today" },
    { id: "drop-price", raw_text: "CA$120" },
    { id: "drop-link", raw_text: "https://example.com/a/b/c/d/e/f/g" },
    { id: "keep-word-job", raw_text: "Need a big job done on my roof before winter, who do you all use?" },
  ];
  const r = filterPostsForAgent(agent, posts);
  const keptIds = r.kept.map((p) => p.id);

  check("keeps genuine asks", keptIds.includes("keep-urgent") && keptIds.includes("keep-ask"));
  check(
    "keeps a post containing an unenforced single-word negative",
    keptIds.includes("keep-word-job"),
    "'Need a big job done on my roof' must survive the 'job' negative"
  );
  check("drops a multi-word negative match", !keptIds.includes("drop-hiring"));
  check("drops text too short to read intent from", !keptIds.includes("drop-price"));
  check("drops a bare link with no prose", !keptIds.includes("drop-link"));
  check(
    "collapses a crosspost onto its twin",
    r.duplicates.get("keep-ask")?.some((p) => p.id === "dupe-of-ask") === true
  );
  check("summarises what it did", (describeFilter(r) ?? "").startsWith("Filtered out 4 posts"), describeFilter(r) ?? "no summary");
  check("empty input is inert", filterPostsForAgent(agent, []).kept.length === 0);
}

// -------------------------------------------------------------- canary logic
section("lib/scraper — diagnosePlatform");
{
  const g = (o: Partial<GroupOutcome>): GroupOutcome => ({
    name: "src",
    containers: 0,
    extracted: 0,
    capturedOnly: 0,
    behindJoinWall: false,
    loggedOut: false,
    extractionError: null,
    ...o,
  });
  const alerts = (o: GroupOutcome[]) => diagnosePlatform("facebook", o) !== null;

  check("stays quiet on a healthy run", !alerts([g({ containers: 30, extracted: 12 })]));
  check(
    "stays quiet when one source is empty but another works",
    !alerts([g({ containers: 30, extracted: 9 }), g({ containers: 18 })])
  );
  check("fires when no post blocks exist anywhere", alerts([g({ containers: 0 }), g({ containers: 0 })]));
  check("fires when blocks exist but none can be read", alerts([g({ containers: 25 }), g({ containers: 31 })]));
  check("fires when the extractor threw", alerts([g({ containers: 25, extractionError: "__name is not defined" })]));
  check("fires when signed out", alerts([g({ loggedOut: true })]));
  check("stays quiet when every source is just an unjoined group", !alerts([g({ behindJoinWall: true })]));
  check(
    "still fires when one source is unjoined and the other is dead",
    alerts([g({ behindJoinWall: true }), g({ containers: 12 })])
  );
  check(
    "reports the DOM failure even when JSON capture rescued the run",
    (diagnosePlatform("facebook", [g({ containers: 20, extracted: 0, capturedOnly: 14 })]) ?? "").includes(
      "nothing was lost"
    )
  );
}

// -------------------------------------------------------- feed shape readers
section("lib/feed-capture — shape readers");
{
  const fbBody =
    "for (;;);\n" +
    JSON.stringify({
      data: {
        node: {
          group_feed: {
            edges: [
              {
                node: {
                  comet_sections: {
                    content: {
                      story: {
                        post_id: "112233445566",
                        wwwURL: "https://www.facebook.com/groups/1/posts/112233445566/",
                        creation_time: 1754000000,
                        message: { text: "Our roof has been leaking since the storm, anyone know a good roofer in Burnaby?" },
                        actors: [{ name: "Dana W", url: "https://www.facebook.com/dana.w" }],
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    }) +
    "\n" +
    JSON.stringify({ data: { story: { message: { text: "nice" }, actors: [{ name: "X" }] } } });

  const fb = extractPostsFromBodies([fbBody], "facebook");
  check("facebook: finds the story node inside newline-delimited graphql", fb.posts.length === 1, `${fb.posts.length} found`);
  check("facebook: strips the for(;;); guard", fb.errors === 0);
  check("facebook: reads id, author and permalink", fb.posts[0]?.post_id === "fb_112233445566" && fb.posts[0]?.author_name === "Dana W");
  check("facebook: ignores text below the length floor", !fb.posts.some((p) => p.raw_text === "nice"));

  const liBody = JSON.stringify({
    included: [
      {
        entityUrn: "urn:li:activity:7100000000000000000",
        commentary: { text: { text: "We're hunting for a contractor to fit out our new Vancouver office in Q4." } },
        actor: { name: { text: "Priya N" }, navigationContext: { actionTarget: "https://www.linkedin.com/in/priya-n/" } },
      },
      { entityUrn: "urn:li:fs_profile:abc", firstName: "Not", lastName: "APost" },
    ],
  });
  const li = extractPostsFromBodies([liBody], "linkedin");
  check("linkedin: reads a voyager update and skips non-posts", li.posts.length === 1);
  check(
    "linkedin: rebuilds the activity permalink",
    li.posts[0]?.post_url === "https://www.linkedin.com/feed/update/urn:li:activity:7100000000000000000/"
  );

  const xBody = JSON.stringify({
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: "1800000000000000000",
                            legacy: {
                              id_str: "1800000000000000000",
                              full_text: "Anyone in Vancouver know a reliable plumber? Ours cancelled on us twice.",
                              created_at: "Wed Jul 30 14:22:11 +0000 2026",
                            },
                            core: { user_results: { result: { legacy: { screen_name: "vanhomeowner", name: "Chris L" } } } },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    },
  });
  const x = extractPostsFromBodies([xBody], "twitter");
  check("x: reads a tweet out of a nested timeline", x.posts.length === 1);
  check("x: builds the status URL from handle + id", x.posts[0]?.post_url === "https://x.com/vanhomeowner/status/1800000000000000000");
  check("x: parses created_at into an ISO timestamp", (x.posts[0]?.timestamp ?? "").startsWith("2026-07-30T14:22:11"));

  const junk = ["", "not json", "{", '{"a":', "<html>403</html>", JSON.stringify({ deeply: { nested: { irrelevant: true } } })];
  let threw = false;
  let junkPosts = -1;
  try {
    junkPosts = extractPostsFromBodies(junk, "facebook").posts.length;
  } catch {
    threw = true;
  }
  check("garbage bodies yield nothing and never throw", !threw && junkPosts === 0);
  check("an unknown platform is inert", extractPostsFromBodies([fbBody], "nosuchplatform").posts.length === 0);
}

// ------------------------------------------------------------- throttle math
section("lib/fetchers — DomainThrottle");
{
  check("403 is treated as worth escalating to a browser", classifyResponse(403) === "blocked");
  check("429 is a pacing problem, not a block", classifyResponse(429) === "rate_limited");
  check("404 is neither", classifyResponse(404) === "error");
  check("200 is ok", classifyResponse(200) === "ok");

  const t = new DomainThrottle();
  const url = "https://www.reddit.com/r/vancouver/new.json";
  const start = t.delayFor(url);

  t.record(url, { verdict: "rate_limited", elapsedMs: 120 });
  const afterLimit = t.delayFor(url);
  check("a 429 backs the host off hard", afterLimit > start, `${start}ms -> ${afterLimit}ms`);

  for (let i = 0; i < 10; i++) t.record(url, { verdict: "ok", elapsedMs: 120 });
  const recovered = t.delayFor(url);
  check("a run of fast successes walks the delay back down", recovered < afterLimit, `${afterLimit}ms -> ${recovered}ms`);
  check("but never below the floor", recovered >= 400, `${recovered}ms`);

  for (let i = 0; i < 20; i++) t.record(url, { verdict: "blocked", elapsedMs: 50 });
  check("and never above the ceiling", t.delayFor(url) <= 30_000, `${t.delayFor(url)}ms`);

  const other = new DomainThrottle();
  other.record("https://a.example/x", { verdict: "blocked", elapsedMs: 10 });
  check(
    "hosts are throttled independently",
    other.delayFor("https://b.example/y") < other.delayFor("https://a.example/x")
  );
}

// --------------------------------------------------------------- SSRF guard
section("lib/fetchers — checkTarget (SSRF)");
{
  const refused = (u: string) => "error" in checkTarget(u);

  check("allows an ordinary public https URL", !refused("https://www.reddit.com/r/vancouver/new.json"));
  check("refuses cloud instance metadata", refused("http://169.254.169.254/latest/meta-data/"));
  check("refuses loopback by name", refused("http://localhost:3000/api/admin"));
  check("refuses loopback by address", refused("http://127.0.0.1/"));
  check("refuses IPv6 loopback", refused("http://[::1]/"));
  check("refuses RFC1918 10/8", refused("http://10.0.0.5/"));
  check("refuses RFC1918 192.168/16", refused("http://192.168.1.1/"));
  check("refuses RFC1918 172.16/12", refused("http://172.20.10.4/"));
  check("allows 172.32 which is outside the private range", !refused("http://172.32.0.1/"));
  check("refuses .local mDNS names", refused("http://printer.local/"));
  check("refuses non-http schemes", refused("file:///etc/passwd"));
  check("refuses garbage", refused("not a url"));
}

// ------------------------------------------- remote browser secret redaction
//
// Worth fixtures because this leak lives in the one path nobody exercises
// until something is already broken: an error handler. connectUrl carries the
// provider API key in its query string and Playwright echoes back the URL it
// could not reach, so an unredacted handler publishes that key into Vercel's
// logs and into the customer's own browser.
section("lib/remote-browser — redactProviderSecrets");
{
  const key = "bb_live_abc123DEF456";
  const connectUrl = `wss://connect.browserbase.com?apiKey=${key}&sessionId=abc`;
  const cleaned = redactProviderSecrets(`connect ECONNREFUSED ${connectUrl}`);

  check("strips the whole connect URL", !cleaned.includes("connect.browserbase.com"), cleaned);
  check("the key does not survive inside a URL", !cleaned.includes(key));
  check(
    "a bare key outside a URL is stripped too",
    !redactProviderSecrets(`auth failed for ${key}`).includes(key)
  );
  check(
    "https URLs are covered, not just wss",
    !redactProviderSecrets(`GET https://api.browserbase.com/v1/s?token=${key}`).includes(key)
  );
  check(
    "the provider's own error body still survives",
    redactProviderSecrets(
      'Browserbase POST /sessions failed (401): {"statusCode":401,"message":"Unauthorized"}'
    ).includes("Unauthorized"),
    "a misconfiguration has to stay diagnosable from the UI"
  );
  check(
    "ordinary text is left alone",
    redactProviderSecrets("That browser session has expired.") ===
      "That browser session has expired."
  );
}

// ---------------------------------------------------------------- lead score
section("lib/lead-score — scoreLead");
{
  const all = (n: number) => ({ need: n, fit: n, urgency: n, detail: n });

  check("straight 5s score 100", scoreLead(true, all(5)).intent_score === 100);
  check("straight 3s score 60, exactly the email line", scoreLead(true, all(3)).intent_score === 60);
  check(
    "a clear ask with a few days' urgency is HOT",
    scoreLead(true, { need: 5, fit: 5, urgency: 4, detail: 4 }).intent_score === 93
  );
  check(
    "a clear ask with normal timing is a lead, not HOT",
    scoreLead(true, { need: 5, fit: 5, urgency: 3, detail: 4 }).intent_score === 89
  );
  check(
    "rounds half up in integer arithmetic",
    // 5·35 + 4·30 + 3·20 + 2·15 = 385 → 77.0; 5·35 + 4·30 + 3·20 + 3·15 = 400 → 80
    scoreLead(true, { need: 5, fit: 4, urgency: 3, detail: 2 }).intent_score === 77 &&
      scoreLead(true, { need: 5, fit: 4, urgency: 3, detail: 3 }).intent_score === 80
  );
  check(
    "wrong trade is capped below the email line however clear the ask",
    scoreLead(true, { need: 5, fit: 2, urgency: 5, detail: 5 }).intent_score === WEAK_CAP
  );
  check(
    "a faint ask is capped below the email line",
    scoreLead(true, { need: 2, fit: 5, urgency: 3, detail: 3 }).intent_score === WEAK_CAP
  );
  check(
    "need 1 or fit 1 overrides the model's relevant=true",
    !scoreLead(true, { need: 1, fit: 5, urgency: 5, detail: 5 }).relevant &&
      !scoreLead(true, { need: 5, fit: 1, urgency: 5, detail: 5 }).relevant
  );
  check("relevant=false always scores 0", scoreLead(false, all(5)).intent_score === 0);
  check(
    "urgency labels map 5/4/3/2 → asap/high/medium/low",
    [5, 4, 3, 2].map((u) => scoreLead(true, { ...all(4), urgency: u }).urgency).join() ===
      "asap,high,medium,low"
  );
  check(
    "garbage ratings are clamped, not trusted",
    // 9 → 5, "4" → 4, -3 → 1, NaN → 1: 5·35 + 4·30 + 1·20 + 1·15 = 330 → 66
    scoreLead(true, { need: 9, fit: "4" as unknown as number, urgency: -3, detail: Number.NaN })
      .intent_score === 66
  );
}

// ---------------------------------------------------------------- ai provider
section("lib/ai-provider");
{
  check(
    "PC scoring tries the subscriptions first, then the API, then Gemini",
    providerChain("scoring", {}).join() === "claude-cli,codex-cli,claude-api,gemini"
  );
  check(
    "drafts start at the API even on the PC",
    providerChain("writing", {}).join() === "claude-api,gemini"
  );
  check(
    "Vercel never tries a local CLI, even when the chain names one",
    providerChain("scoring", { VERCEL: "1", AI_CHAIN_SCORING: "claude-cli,gemini" }).join() === "gemini"
  );
  check(
    "a job's own chain beats AI_CHAIN, and unknown names are dropped",
    providerChain("scoring", { AI_CHAIN: "gemini", AI_CHAIN_SCORING: "codex-cli, openai ,claude-api" }).join() ===
      "codex-cli,claude-api"
  );
  check(
    "only providers with a key or a CLI count as ready",
    readyProviders("writing", { VERCEL: "1", GEMINI_API_KEY: "x" }).join() === "gemini" &&
      readyProviders("writing", { VERCEL: "1" }).length === 0
  );
  check("plain JSON passes through", extractJson('{"a":1}') === '{"a":1}');
  check("a ```json fence is unwrapped", extractJson('```json\n[{"a":1}]\n```') === '[{"a":1}]');
  check("a sentence before the JSON is dropped", extractJson('Here you go: {"comment":"hi"}') === '{"comment":"hi"}');
  check("text with no JSON is rejected", extractJson("Sorry, I can't help with that.") === null);
  check("a cut-off array is rejected", extractJson('[{"index":0},{"ind') === null);
  check(
    "a signed-out CLI is paused for an hour",
    cooldownFor("claude-cli", "Claude Code: Failed to authenticate: OAuth session expired") === 60 * 60_000
  );
  check(
    "a CLI usage cap pauses it longer than an API rate limit",
    cooldownFor("codex-cli", "usage limit reached") > cooldownFor("claude-api", "429 rate limit")
  );
  check("an ordinary error does not pause a provider", cooldownFor("gemini", "answer was not JSON") === 0);
}

// ------------------------------------------------- service areas + profiles
section("lib/service-areas + lib/company-profile");
{
  check(
    "area slugs drop accents and punctuation",
    areaSlug("Greater Montréal") === "greater-montreal" && areaSlug("Washington, DC") === "washington-dc"
  );
  const ids = SERVICE_AREAS.map((a) => a.id);
  check("every area has its own slug", new Set(ids).size === ids.length, `${ids.length} areas`);
  const migration = readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "0021_company_profiles_and_areas.sql"),
    "utf8"
  ).replace(/\r\n/g, "\n");
  check(
    "migration 0021 seeds exactly the areas in the code",
    migration.includes(`values\n${serviceAreaSeedSql()}\non conflict (id)`)
  );
  // If that one fails, lib/nearby-cities.ts changed: regenerate the seed with
  // serviceAreaSeedSql() and paste it into 0021 (or into a new migration once
  // 0021 is applied).
  check("a city finds its area", areaForCity("burnaby")?.id === "metro-vancouver");
  check(
    "a whole-area pick covers every city, a narrow pick only its own",
    choiceCovers({ areaId: "metro-vancouver", cities: [] }, "metro-vancouver", "Surrey") &&
      choiceCovers({ areaId: "metro-vancouver", cities: ["Burnaby"] }, "metro-vancouver", "burnaby") &&
      !choiceCovers({ areaId: "metro-vancouver", cities: ["Burnaby"] }, "metro-vancouver", "Surrey") &&
      !choiceCovers({ areaId: "metro-vancouver", cities: [] }, "fraser-valley", "Surrey")
  );

  const good = normalizeProfileInput({
    businessName: "  Test Roofing  ",
    yearsExperience: "12",
    trades: ["roofing", "roofing"],
    areas: [{ areaId: "metro-vancouver", cities: ["burnaby", "Surrey"] }],
  });
  check(
    "a profile is trimmed, de-duplicated and city names take the area's spelling",
    good.ok &&
      good.profile.businessName === "Test Roofing" &&
      good.profile.yearsExperience === 12 &&
      good.profile.trades.join() === "roofing" &&
      good.profile.areas[0].cities.join() === "Burnaby,Surrey"
  );
  const valley = SERVICE_AREAS.find((a) => a.id === "fraser-valley")!;
  const whole = normalizeProfileInput({ areas: [{ areaId: valley.id, cities: valley.cities }] });
  check("ticking every city saves as the whole area", whole.ok && whole.profile.areas[0].cities.length === 0);
  check("an unknown trade is refused", !normalizeProfileInput({ trades: ["astrology"] }).ok);
  check("an unknown area is refused", !normalizeProfileInput({ areas: [{ areaId: "atlantis", cities: [] }] }).ok);
  check(
    "a city outside the area is refused",
    !normalizeProfileInput({ areas: [{ areaId: "metro-vancouver", cities: ["Calgary"] }] }).ok
  );
  check(
    "more than 3 areas is refused",
    !normalizeProfileInput({ areas: SERVICE_AREAS.slice(0, 4).map((a) => ({ areaId: a.id, cities: [] })) }).ok
  );
  check(
    "years outside 0-100 or not whole are refused",
    !normalizeProfileInput({ yearsExperience: 150 }).ok && !normalizeProfileInput({ yearsExperience: 2.5 }).ok
  );
  const bp = toBusinessProfile({
    ...EMPTY_PROFILE,
    ownerName: "Leo",
    about: "Free quotes",
    yearsExperience: 10,
    services: "Re-roofs",
  });
  check(
    "the AI gets name, pitch, years and services, and nothing empty",
    bp.ownerName === "Leo" &&
      bp.businessName === undefined &&
      bp.pitch === "Free quotes. 10 years in the trade. Services: Re-roofs"
  );
  check(
    "a missing table or column reads as 'not migrated', a real error does not",
    isNotMigrated({ code: "PGRST205" }) &&
      isNotMigrated({ code: "42703" }) &&
      !isNotMigrated({ code: "23505", message: "duplicate key" }) &&
      !isNotMigrated(null)
  );
}

// ------------------------------------------------------ Floozy collection
section("lib/floozy-collect + cloud policy");
{
  const A = "00000000-0000-0000-0000-00000000000a";
  const B = "00000000-0000-0000-0000-00000000000b";
  check(
    "collector ids are trimmed, de-duplicated, and junk is dropped",
    floozyCollectorIds({ FLOOZY_COLLECTOR_USER_IDS: ` ${A}, nope ,${A.toUpperCase()},${B}` }).join() === `${A},${B}`
  );
  const s = collectSettings({ APIFY_DAILY_RESULTS: "abc", APIFY_RESULTS_PER_GROUP: "9999", FLOOZY_PC_GROUPS_PER_RUN: "" });
  check(
    "bad or out-of-range settings fall back or clamp",
    s.apifyDailyResults === 300 && s.apifyResultsPerGroup === 500 && s.pcGroupsPerRun === 6
  );
  const now = Date.parse("2026-11-05T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const due = pickDueGroups(
    [
      { id: "fresh", last_scraped_at: hoursAgo(1) },
      { id: "old", last_scraped_at: hoursAgo(30) },
      { id: "never", last_scraped_at: null },
      { id: "older", last_scraped_at: hoursAgo(50) },
    ],
    now,
    8 * 3_600_000,
    2
  );
  check("never-read groups go first, then the stalest, within the limit", due.map((g) => g.id).join() === "never,older");
  check(
    "the Apify allowance stops at the daily cap",
    apifyAllowance(0, 1000, 25) === 25 && apifyAllowance(990, 1000, 25) === 10 && apifyAllowance(1000, 1000, 25) === 0
  );
  check("the day starts at UTC midnight", utcDayStart(now) === "2026-11-05T00:00:00.000Z");

  const areaIds = new Set(SERVICE_AREAS.map((a) => a.id));
  const parsed = parseAreaGroupFile(
    [
      { url: "https://m.facebook.com/groups/123/?ref=x", area: "metro-vancouver", access: "public" },
      { url: "https://www.facebook.com/groups/123", area: "metro-vancouver", access: "private" },
      { url: "https://example.com/groups/1", area: "metro-vancouver", access: "public" },
      { url: "https://www.facebook.com/groups/456", area: "atlantis", access: "secret", collector: B },
    ],
    [A],
    areaIds
  );
  check(
    "an area-group file is cleaned and every problem is listed",
    parsed.groups.length === 1 &&
      parsed.groups[0].url === "https://www.facebook.com/groups/123" &&
      parsed.groups[0].collector === A &&
      parsed.problems.length === 5,
    parsed.problems.join(" | ")
  );

  check("the cloud reads Facebook unless CLOUD_FACEBOOK=off", !isOffCloudByPolicy("facebook", {}));
  check(
    "CLOUD_FACEBOOK=off keeps Facebook and Marketplace off the cloud, not Nextdoor",
    isOffCloudByPolicy("facebook", { CLOUD_FACEBOOK: "off" }) &&
      isOffCloudByPolicy("marketplace", { CLOUD_FACEBOOK: "OFF" }) &&
      !isOffCloudByPolicy("nextdoor", { CLOUD_FACEBOOK: "off" })
  );
  const merged = withCloudPolicy(new Set(["nextdoor"]), { CLOUD_FACEBOOK: "off" });
  check(
    "the policy adds to an account's own local platforms",
    merged !== "all" && merged !== null && merged.has("facebook") && merged.has("nextdoor") &&
      withCloudPolicy(null, {}) === null && withCloudPolicy("all", {}) === "all"
  );
}

asyncChecks.push(
  (async () => {
    // collectPublicAreaGroups against an in-memory database and a fake Apify.
    const A = "00000000-0000-0000-0000-00000000000a";
    type Row = Record<string, unknown>;
    const tables: Record<string, Row[]> = {
      collector_runs: [{ source: "apify", items: 990, started_at: new Date().toISOString() }],
      groups: [
        { id: "g1", user_id: A, platform: "facebook", name: "Pub 1", url: "https://www.facebook.com/groups/1", area_id: "metro-vancouver", last_scraped_at: null, owner_kind: "floozy", access: "public", active: true },
        { id: "g2", user_id: A, platform: "facebook", name: "Pub 2", url: "https://www.facebook.com/groups/2", area_id: "metro-vancouver", last_scraped_at: null, owner_kind: "floozy", access: "public", active: true },
        { id: "g3", user_id: A, platform: "facebook", name: "Private", url: "https://www.facebook.com/groups/3", area_id: "metro-vancouver", last_scraped_at: null, owner_kind: "floozy", access: "private", active: true },
      ],
      posts: [],
    };
    const fake = {
      from(table: string) {
        const filters: ((r: Row) => boolean)[] = [];
        let op = "select";
        let payload: unknown = null;
        let opts: { ignoreDuplicates?: boolean } = {};
        const b = {
          select: () => b,
          eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
          in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
          gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
          upsert: (rows: Row[], o: typeof opts) => ((op = "upsert"), (payload = rows), (opts = o ?? {}), b),
          update: (p: Row) => ((op = "update"), (payload = p), b),
          insert: (p: Row) => ((op = "insert"), (payload = p), b),
          then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
            const t = (tables[table] ??= []);
            let out: unknown;
            if (op === "select") out = { data: t.filter((r) => filters.every((f) => f(r))), error: null };
            else if (op === "insert") {
              t.push(payload as Row);
              out = { error: null };
            }
            else if (op === "update") {
              t.filter((r) => filters.every((f) => f(r))).forEach((r) => Object.assign(r, payload));
              out = { error: null };
            } else {
              let count = 0;
              for (const row of payload as Row[]) {
                const hit = t.find((r) => r.user_id === row.user_id && r.external_post_id === row.external_post_id);
                if (!hit) {
                  t.push({ ...row });
                  count++;
                }
                else if (!opts.ignoreDuplicates) Object.assign(hit, row);
              }
              out = { error: null, count };
            }
            return Promise.resolve(out).then(resolve, reject);
          },
        };
        return b;
      },
    };

    const realFetch = globalThis.fetch;
    // lib/apify-scraper.ts reads the token from process.env itself.
    const realToken = process.env.APIFY_TOKEN;
    process.env.APIFY_TOKEN = "test";
    const asked: number[] = [];
    globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
      const limit = JSON.parse(init?.body ?? "{}").resultsLimit as number;
      asked.push(limit);
      const items = Array.from({ length: limit }, (_, i) => ({
        postId: `p${asked.length}-${i}`,
        text: `Need a roofer ${i}`,
        user: { name: "Someone" },
        time: "2026-11-05T10:00:00Z",
      }));
      return new Response(JSON.stringify(items), { status: 200 });
    }) as typeof fetch;

    try {
      const res = await collectPublicAreaGroups(fake as never, {
        budgetMs: 600_000,
        env: { FLOOZY_COLLECTOR_USER_IDS: A, APIFY_TOKEN: "test", APIFY_DAILY_RESULTS: "1000", APIFY_RESULTS_PER_GROUP: "25" },
      });
      const g1 = tables.groups.find((g) => g.id === "g1")!;
      const g2 = tables.groups.find((g) => g.id === "g2")!;
      check(
        "Apify asks only for what is left of the daily cap, then stops",
        asked.join() === "10" && res.usedToday === 1000 && res.groupsRead === 1 && !g2.last_scraped_at,
        `asked ${asked.join()}, used ${res.usedToday}`
      );
      check(
        "area posts are stored under the collector, tagged with the area, and the read is logged",
        tables.posts.length === 10 &&
          tables.posts.every((p) => p.user_id === A && p.area_id === "metro-vancouver") &&
          !!g1.last_scraped_at &&
          tables.collector_runs.some((r) => r.group_id === "g1" && r.items === 10 && r.posts_new === 10)
      );
      check("private area groups are never sent to Apify", !tables.posts.some((p) => p.group_id === "g3"));
      const noToken = await collectPublicAreaGroups(fake as never, { budgetMs: 1000, env: { FLOOZY_COLLECTOR_USER_IDS: A } });
      check("without APIFY_TOKEN it says so and reads nothing", noToken.skipped === "APIFY_TOKEN is not set");
    } finally {
      globalThis.fetch = realFetch;
      if (realToken === undefined) delete process.env.APIFY_TOKEN;
      else process.env.APIFY_TOKEN = realToken;
    }
  })()
);

// ------------------------------------------------------------ lead matcher
section("lib/lead-matcher");
{
  check(
    "up to 5 clients per lead by default, never more than 10",
    matchSettings({}).maxClients === 5 &&
      matchSettings({ MATCH_MAX_CLIENTS: "10" }).maxClients === 10 &&
      matchSettings({ MATCH_MAX_CLIENTS: "40" }).maxClients === 10 &&
      matchSettings({}).minScore === 60
  );
  const cls = parseClassification(
    JSON.stringify({
      posts: [
        { index: 2, intent: "offer", trade: "roofing", city: null },
        { index: 1, intent: "request", trade: "roofing", city: " Burnaby " },
        { index: 3, intent: "request", trade: "astrology", city: null },
      ],
    }),
    4
  );
  check(
    "classification is read by index, an offer never carries a trade, unknown trades are dropped",
    cls[0]?.intent === "request" && cls[0]?.trade === "roofing" && cls[0]?.city === "Burnaby" &&
      cls[1]?.intent === "offer" && cls[1]?.trade === null &&
      cls[2]?.intent === "request" && cls[2]?.trade === null &&
      cls[3] === null
  );
  check("a garbled answer classifies nothing", parseClassification("not json", 2).every((c) => c === null));
  check(
    "a city in another area moves the lead there; an unknown city keeps the group's area",
    placeOf("metro-vancouver", "calgary").areaId === "calgary" &&
      placeOf("metro-vancouver", "calgary").city === "Calgary" &&
      placeOf("metro-vancouver", "Somewhere Small").areaId === "metro-vancouver" &&
      placeOf("metro-vancouver", null).areaId === "metro-vancouver"
  );
  check("job lists split on commas, 'and', 'or'", jobTerms("Leaks and storm damage, gutters; roofs or skylights").join("|") === "leaks|storm damage|gutters|roofs|skylights");

  const mk = (userId: string, over: Partial<Candidate> = {}): Candidate => ({
    userId,
    trades: ["roofing"],
    areas: [{ areaId: "metro-vancouver", cities: [] }],
    wantedJobs: "",
    unwantedJobs: "",
    recentLeads: 0,
    ...over,
  });
  const lead = { trade: "roofing", areaId: "metro-vancouver", city: "Burnaby", text: "Roof leak after the storm, need someone in Burnaby" };
  const ranked = rankCandidates(
    lead,
    [
      mk("a-busy", { recentLeads: 9 }),
      mk("b-plumber", { trades: ["plumbing"] }),
      mk("c-surrey-only", { areas: [{ areaId: "metro-vancouver", cities: ["Surrey"] }] }),
      mk("d-no-leaks", { unwantedJobs: "leak repairs, leak" }),
      mk("e-wants-storm", { wantedJobs: "storm damage, storm" }),
      mk("f-burnaby", { areas: [{ areaId: "metro-vancouver", cities: ["Burnaby"] }] }),
      mk("g-quiet", { recentLeads: 0 }),
      mk("h-calgary", { areas: [{ areaId: "calgary", cities: [] }] }),
    ],
    3
  );
  check(
    "fit: right trade and place only, 'never send' respected, wanted jobs then exact city then fewer recent leads",
    ranked.map((r) => r.userId).join() === "e-wants-storm,f-burnaby,g-quiet",
    ranked.map((r) => r.userId).join()
  );
  check("the note says why", ranked[0].note === 'Roofing in Burnaby, in your service area; matches "storm".');
  check(
    "never more clients than the cap",
    rankCandidates(lead, Array.from({ length: 12 }, (_, i) => mk(`u${String(i).padStart(2, "0")}`)), 5).length === 5
  );
}

asyncChecks.push(
  (async () => {
    // matchAreaPosts against an in-memory database, with fake AI calls.
    const COL = "00000000-0000-0000-0000-0000000000c0";
    const C1 = "00000000-0000-0000-0000-0000000000c1";
    const C2 = "00000000-0000-0000-0000-0000000000c2";
    type Row = Record<string, unknown>;
    const recent = new Date().toISOString();
    const floozyGroup = { name: "Burnaby neighbours", area_id: "metro-vancouver", owner_kind: "floozy" };
    const post = (id: string, text: string): Row => ({
      id, user_id: COL, group_id: "g1", platform: "facebook", post_url: `https://www.facebook.com/groups/1/posts/${id}`,
      author_name: "Someone", author_profile_url: null, posted_at: "2026-11-05T09:00:00Z", raw_text: text,
      area_id: "metro-vancouver", groups: floozyGroup, classified_at: null, scraped_at: recent,
    });
    const tables: Record<string, Row[]> = {
      company_profiles: [
        { user_id: C1, trades: ["roofing"], wanted_jobs: "", unwanted_jobs: "" },
        { user_id: C2, trades: ["plumbing"], wanted_jobs: "", unwanted_jobs: "" },
        { user_id: COL, trades: ["roofing"], wanted_jobs: "", unwanted_jobs: "" },
      ],
      client_service_areas: [
        { user_id: C1, area_id: "metro-vancouver", cities: [] },
        { user_id: C2, area_id: "metro-vancouver", cities: [] },
        { user_id: COL, area_id: "metro-vancouver", cities: [] },
      ],
      lead_matches: [],
      opportunities: [],
      credit_transactions: [],
      user_credits: [],
      subscriptions: [],
      posts: [
        post("p1", "Our roof is leaking in Burnaby, who do you recommend?"),
        post("p2", "Roofer here, free quotes this week!"),
        post("p3", "Lost cat near Metrotown"),
        { ...post("p4", "Need a roofer"), groups: { ...floozyGroup, owner_kind: "client" } },
      ],
    };
    let nextId = 1;
    const fake = {
      from(table: string) {
        const filters: ((r: Row) => boolean)[] = [];
        let op = "select";
        let payload: Row | Row[] | null = null;
        let wantRows = false;
        let single = false;
        let limit = Infinity;
        const b = {
          select: () => ((wantRows = true), b),
          eq: (c: string, v: unknown) =>
            (filters.push((r) => c.split(".").reduce<unknown>((o, k) => (o as Row | null)?.[k], r) === v), b),
          neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
          in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
          is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
          gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
          order: () => b,
          limit: (n: number) => ((limit = n), b),
          maybeSingle: () => ((single = true), b),
          single: () => ((single = true), b),
          update: (p: Row) => ((op = "update"), (payload = p), b),
          insert: (p: Row | Row[]) => ((op = "insert"), (payload = p), b),
          then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
            const t = (tables[table] ??= []);
            const hits = () => t.filter((r) => filters.every((f) => f(r)));
            let data: unknown = null;
            if (op === "select") data = hits().slice(0, limit);
            else if (op === "update") {
              const h = hits();
              h.forEach((r) => Object.assign(r, payload));
              data = h.map((r) => ({ id: r.id }));
            } else {
              const rows = (Array.isArray(payload) ? payload : [payload]) as Row[];
              const made = rows.map((r) => ({ id: `row${nextId++}`, ...r }));
              t.push(...made);
              data = made;
            }
            if (single) data = Array.isArray(data) ? (data[0] ?? null) : data;
            void wantRows;
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
        return b;
      },
    };

    let classifyCalls = 0;
    const scoredTrades: string[] = [];
    const res = await matchAreaPosts(fake as never, {
      budgetMs: 600_000,
      env: { FLOOZY_COLLECTOR_USER_IDS: COL },
      ai: {
        classify: async (_s, user) => {
          classifyCalls++;
          const n = (user.match(/### Post /g) ?? []).length;
          const answers = [
            { index: 1, intent: "request", trade: "roofing", city: "Burnaby" },
            { index: 2, intent: "offer", trade: "roofing", city: null },
            { index: 3, intent: "other", trade: null, city: null },
          ].slice(0, n);
          return JSON.stringify({ posts: answers });
        },
        score: async (agent, posts) => {
          scoredTrades.push(agent.name);
          return posts.map((_, i) => ({
            index: i + 1, relevant: true, intent_score: 88, urgency: "high" as const, estimated_value: "Unknown",
            ai_summary: "Roof leak in Burnaby", category: "Roofing", location_mentioned: "Burnaby", phone_number: null,
          }));
        },
      },
    });

    const opp = tables.opportunities;
    check(
      "a request is classified once, scored once, and lands only with the client in that trade",
      classifyCalls === 1 && scoredTrades.length === 1 && opp.length === 1 && opp[0].user_id === C1,
      `classify ${classifyCalls}, score ${scoredTrades.length}, opps ${opp.map((o) => o.user_id).join()}`
    );
    check(
      "the delivered lead carries the post's text, date, group and why",
      opp[0]?.source_kind === "floozy" && opp[0]?.agent_id === null && opp[0]?.source_group_name === "Burnaby neighbours" &&
        opp[0]?.source_posted_at === "2026-11-05T09:00:00Z" && opp[0]?.intent_score === 88 &&
        String(opp[0]?.match_note).startsWith("Roofing in Burnaby")
    );
    check(
      "the collector never receives its own leads, and the match is logged",
      !opp.some((o) => o.user_id === COL) &&
        tables.lead_matches.length === 1 && tables.lead_matches[0].post_id === "p1" && tables.lead_matches[0].rank === 1
    );
    check(
      "ads and chat are classified but not scored; posts from client groups are left alone",
      tables.posts.find((p) => p.id === "p2")?.intent === "offer" &&
        tables.posts.find((p) => p.id === "p3")?.intent === "other" &&
        tables.posts.find((p) => p.id === "p4")?.classified_at === null &&
        res.classified === 3 && res.leads === 1 && res.deliveries === 1
    );

    const again = await matchAreaPosts(fake as never, {
      budgetMs: 600_000,
      env: { FLOOZY_COLLECTOR_USER_IDS: COL },
      ai: { classify: async () => { classifyCalls++; return "{}"; }, score: async () => [] },
    });
    check("a second run finds nothing new and sends nothing twice", classifyCalls === 1 && again.deliveries === 0 && tables.opportunities.length === 1);

    const noClients = await matchAreaPosts(
      { from: (t: string) => fake.from(t === "company_profiles" ? "nobody" : t) } as never,
      { budgetMs: 1000, env: { FLOOZY_COLLECTOR_USER_IDS: COL } }
    );
    check("with no client set up it spends no AI at all", noClients.skipped === "no client has a trade and a service area yet");
  })()
);

section("operator account switcher");
{
  const savedKey = process.env.SESSION_ENCRYPTION_KEY;
  process.env.SESSION_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const OP = "operator-1";
  const CLIENT = "client-1";
  const NOW = 1_000_000;
  const pass = { operatorId: OP, viewingId: CLIENT, expiresAt: NOW + 1000 };
  const sealed = sealOperatorPass(pass);
  check("a pass opens back to what was sealed", JSON.stringify(openOperatorPass(sealed)) === JSON.stringify(pass));
  check("the pass doesn't show who it names", !Buffer.from(sealed, "base64url").toString("utf8").includes(OP));

  const raw = JSON.parse(Buffer.from(sealed, "base64url").toString("utf8"));
  const flipped = { ...raw, ciphertext: Buffer.from("tampered").toString("base64") };
  check("a tampered pass is refused", openOperatorPass(Buffer.from(JSON.stringify(flipped)).toString("base64url")) === null);
  const other = Buffer.from(JSON.stringify(sealStorageState({ cookies: [], operatorId: OP, viewingId: CLIENT, expiresAt: NOW + 1000 }))).toString("base64url");
  check("another sealed blob can't pose as a pass", openOperatorPass(other) === null);
  check("rubbish and an empty cookie are refused", openOperatorPass("not-a-pass") === null && openOperatorPass(undefined) === null);

  const base = {
    sessionUserId: OP,
    targetUserId: CLIENT,
    pass: null,
    sessionIsAdmin: true,
    passOperatorIsAdmin: false,
    targetIsAdmin: false,
    now: NOW,
  };
  const operatorOk = decideSwitch(base);
  check("an admin can switch into a client", operatorOk.ok && operatorOk.operatorId === OP);
  check("a client can't switch at all", !decideSwitch({ ...base, sessionUserId: CLIENT, targetUserId: "client-2", sessionIsAdmin: false }).ok);

  const inside = { ...base, sessionUserId: CLIENT, targetUserId: OP, pass, sessionIsAdmin: false, passOperatorIsAdmin: true, targetIsAdmin: true };
  const back = decideSwitch(inside);
  check("from a client account the operator can go back", back.ok && back.operatorId === OP);
  check("from a client account the operator can go to another client", decideSwitch({ ...inside, targetUserId: "client-2", targetIsAdmin: false }).ok);
  check("removing an operator from the allowlist ends switching", !decideSwitch({ ...inside, passOperatorIsAdmin: false }).ok);

  const expired = decideSwitch({ ...inside, now: pass.expiresAt });
  check("an expired pass is refused and says so", !expired.ok && expired.expired === true);
  check(
    "a leftover pass for another account gives no power",
    !decideSwitch({ ...inside, sessionUserId: "stranger", targetUserId: CLIENT, targetIsAdmin: false }).ok
  );
  const otherAdmin = decideSwitch({ ...base, targetUserId: "operator-2", targetIsAdmin: true });
  check("an operator can't go into another admin's account", !otherAdmin.ok && otherAdmin.status === 403);

  check("a business name wins over the email", accountLabel("a@b.c", " Acme ") === "Acme" && accountLabel("a@b.c", "  ") === "a@b.c");
  const sorted = sortAccounts([
    { id: "2", label: "Zed", email: "z", isOperator: false },
    { id: "3", label: "Abe", email: "a", isOperator: false },
    { id: "1", label: "Me", email: "m", isOperator: true },
  ]);
  check("my own account is listed first, then A to Z", sorted.map((a) => a.id).join() === "1,3,2");

  if (savedKey === undefined) delete process.env.SESSION_ENCRYPTION_KEY;
  else process.env.SESSION_ENCRYPTION_KEY = savedKey;
}

section("client group requests");
{
  const G = "https://www.facebook.com/groups/burnabyhomes";
  check("a pasted group link is cleaned", cleanFacebookGroupUrl("m.facebook.com/groups/burnabyhomes/posts/12/?ref=x") === G);
  check("non-group and look-alike links are refused", [
    "https://facebook.com/burnabyhomes",
    "https://evilfacebook.com/groups/x",
    "https://facebook.com.evil.io/groups/x",
    "javascript:alert(1)",
    "",
  ].every((u) => cleanFacebookGroupUrl(u) === null));

  const longNote = parseGroupRequest({ url: G, note: "x".repeat(900), status: "active" });
  check("a client's note is capped and can't set a status", longNote.ok && longNote.input.note?.length === 500 && !("status" in longNote.input));
  check("a bad request link is explained", !parseGroupRequest({ url: "hello" }).ok);

  const crew = new Set(["c1"]);
  const areas = new Set(["metro-vancouver"]);
  const good = { action: "activate", collectorId: "c1", areaId: "metro-vancouver", access: "private" };
  check("a complete decision is accepted", parseGroupReview(good, crew, areas).ok);
  check("only a Floozy account can be assigned", !parseGroupReview({ ...good, collectorId: "client-1" }, crew, areas).ok);
  check("collecting needs an area and a privacy setting", !parseGroupReview({ ...good, areaId: "" }, crew, areas).ok && !parseGroupReview({ ...good, access: "" }, crew, areas).ok);
  check("declining needs no account", parseGroupReview({ action: "decline" }, crew, areas).ok);
  check("an unknown action is refused", !parseGroupReview({ action: "delete" }, crew, areas).ok);

  const person = (userId: string, areaId: string, recentLeads = 0) => ({ userId, trades: ["roofing"], areas: [{ areaId, cities: [] }], wantedJobs: "", unwantedJobs: "", recentLeads });
  const lead = { trade: "roofing", areaId: "metro-vancouver", city: null, text: "need a roofer" };
  const people = [person("near", "metro-vancouver"), person("asker", "calgary", 50)];
  const noRequest = rankCandidates(lead, people, 5).map((c) => c.userId);
  const withRequest = rankCandidates(lead, people, 5, new Set(["asker"]));
  check("without a request, area still decides", noRequest.join() === "near");
  check("the client who asked for the group is first in line", withRequest[0].userId === "asker" && withRequest[0].note.includes("asked us to watch"));
  check("a request doesn't override the client's trade", rankCandidates({ ...lead, trade: "plumbing" }, people, 5, new Set(["asker"])).length === 0);

  asyncChecks.push(
    (async () => {
      const db = (rows: unknown, error: unknown = null) =>
        ({ from: () => ({ select: () => ({ eq: async () => ({ data: rows, error }) }) }) }) as never;
      const ENV = { FLOOZY_COLLECTOR_USER_IDS: "11111111-1111-4111-8111-111111111111" };
      const merged = await collectorIds(db([{ user_id: "22222222-2222-4222-8222-222222222222" }]), ENV);
      check("collectors combine the env list and the page", merged.length === 2);
      const fallback = await collectorIds(db(null, { message: "missing table" }), ENV);
      check("without the table the env list still works", fallback.length === 1);
    })()
  );
}

// ── Card trial: the switch, one trial per customer, what Stripe receives ──
{
  console.log("\ncard trial");
  const NOW = new Date("2026-12-10T12:00:00Z");
  const ON = { STRIPE_SECRET_KEY: "sk_test_fake", TRIAL_CARD_REQUIRED_FROM: "2026-12-10T00:00:00Z" };
  check("switch off when unset", cardRequiredFrom({ STRIPE_SECRET_KEY: "sk_test_fake" }, NOW) === null);
  check("switch off without a Stripe key, so sign-ups are never locked out", cardRequiredFrom({ TRIAL_CARD_REQUIRED_FROM: ON.TRIAL_CARD_REQUIRED_FROM }, NOW) === null);
  check("switch off while its date is still ahead", cardRequiredFrom({ ...ON, TRIAL_CARD_REQUIRED_FROM: "2026-12-11" }, NOW) === null);
  check("switch off on a date that doesn't parse", cardRequiredFrom({ ...ON, TRIAL_CARD_REQUIRED_FROM: "tomorrow" }, NOW) === null);
  check("switch on with a key and a past date", cardRequiredFrom(ON, NOW)?.toISOString() === "2026-12-10T00:00:00.000Z");
  check("an account from before the switch keeps the no-card trial", !cardRequiredFor(new Date("2026-12-01"), ON, NOW));
  check("an account from after the switch needs a card", cardRequiredFor(new Date("2026-12-10T06:00:00Z"), ON, NOW));
  check("an account not seen yet is a new one", cardRequiredFor(null, ON, NOW));
  check("nobody needs a card with the switch off", !cardRequiredFor(null, {}, NOW));

  const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
  check("a new card-trial account gets 7 days", JSON.stringify(trialOffer({ hadSubscription: false, cardRequired: true, noCardTrial: null, now: NOW })) === '{"kind":"days","days":7}');
  check("anyone who had a subscription gets no second trial", trialOffer({ hadSubscription: true, cardRequired: true, noCardTrial: null, now: NOW }).kind === "none");
  const mid = trialOffer({ hadSubscription: false, cardRequired: false, noCardTrial: { endsAt: days(5) }, now: NOW });
  check("mid no-card trial: keeps its days, no second week", mid.kind === "until" && mid.end.getTime() === days(5).getTime());
  check("no-card trial nearly over (<48h): charged now", trialOffer({ hadSubscription: false, cardRequired: false, noCardTrial: { endsAt: days(1) }, now: NOW }).kind === "none");
  check("no-card trial over: charged now", trialOffer({ hadSubscription: false, cardRequired: false, noCardTrial: { endsAt: days(-3) }, now: NOW }).kind === "none");
  check("first charge is day 8 of a 7-day trial", firstChargeDate({ kind: "days", days: 7 }, NOW).getTime() === days(7).getTime());

  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const sentence = renewalSentence("weekly", { kind: "days", days: 7 }, fmt, NOW);
  check("renewal sentence has price, first charge date and how to cancel", sentence.includes("$49 a week") && sentence.includes("2026-12-17") && sentence.includes("Cancel before 2026-12-17"), sentence);
  check("no-trial sentence says it's charged today", renewalSentence("monthly", { kind: "none" }, fmt, NOW).startsWith("You'll be charged $149 today"));

  const base = { userId: "u1", email: "a@example.com", customerId: null, siteUrl: "https://app.test", submitMessage: "msg" };
  const p = subscriptionCheckoutParams({ ...base, plan: "weekly", offer: { kind: "days", days: 7 } });
  check("checkout is a subscription that always collects the card", p.get("mode") === "subscription" && p.get("payment_method_collection") === "always");
  check("checkout carries the 7-day trial and cancels if the card goes missing", p.get("subscription_data[trial_period_days]") === "7" && p.get("subscription_data[trial_settings][end_behavior][missing_payment_method]") === "cancel");
  check("checkout links the account and bills $49 CAD weekly", p.get("client_reference_id") === "u1" && p.get("line_items[0][price_data][unit_amount]") === "4900" && p.get("line_items[0][price_data][currency]") === "cad" && p.get("line_items[0][price_data][recurring][interval]") === "week");
  check("checkout prefills the email for a new customer", p.get("customer_email") === "a@example.com" && !p.has("customer"));
  const returning = subscriptionCheckoutParams({ ...base, customerId: "cus_1", plan: "monthly", offer: { kind: "none" }, priceId: "price_m" });
  check("a returning customer keeps their Stripe record and gets no trial", returning.get("customer") === "cus_1" && !returning.has("customer_email") && !returning.has("subscription_data[trial_period_days]") && !returning.has("subscription_data[trial_end]"));
  check("a Stripe price id replaces the inline price", returning.get("line_items[0][price]") === "price_m" && !returning.has("line_items[0][price_data][unit_amount]"));
  const until = subscriptionCheckoutParams({ ...base, plan: "weekly", offer: { kind: "until", end: days(5) } });
  check("the rest of a no-card trial becomes trial_end", until.get("subscription_data[trial_end]") === String(Math.floor(days(5).getTime() / 1000)));

  check("a local fake Stripe can be used for click-throughs", stripeApiBase({ STRIPE_API_BASE: "http://127.0.0.1:4242/v1/" }) === "http://127.0.0.1:4242/v1");
  check("a non-local STRIPE_API_BASE is ignored, so the key never leaves for it", stripeApiBase({ STRIPE_API_BASE: "https://evil.example/v1" }) === "https://api.stripe.com/v1" && stripeApiBase({ STRIPE_API_BASE: "http://localhost.evil.example/v1" }) === "https://api.stripe.com/v1");
  check("a card-trial account is told to start its trial, not that it ended", new TrialEndedError(true).message.startsWith("Start your 7-day free trial") && new TrialEndedError().message.includes("has ended"));
  check("a scheduled cancel reads as cancelled", readLiveSubscription({ status: "trialing", cancel_at_period_end: true, trial_end: 1 }).cancelAtPeriodEnd);

  asyncChecks.push(
    (async () => {
      // A fake Stripe: records every request, answers from a table.
      const seen: Array<{ url: string; method: string; body: string }> = [];
      const fakeStripe = (answers: Record<string, unknown>, status = 200) => ({
        key: "sk_test_fake",
        fetchImpl: async (url: string, init?: RequestInit) => {
          seen.push({ url, method: init?.method ?? "GET", body: String(init?.body ?? "") });
          const hit = Object.keys(answers).find((k) => url.includes(k));
          return new Response(JSON.stringify(hit ? answers[hit] : { data: [] }), { status });
        },
      });
      check(
        "an email Stripe has billed before is spotted",
        await emailHadSubscription("x@example.com", fakeStripe({ "/customers?": { data: [{ id: "cus_9" }] }, "/subscriptions?": { data: [{ id: "sub_1" }] } }))
      );
      check("a new email is not", !(await emailHadSubscription("y@example.com", fakeStripe({ "/customers?": { data: [] } }))));
      check("a Stripe error never takes a promised trial away", !(await emailHadSubscription("z@example.com", fakeStripe({}, 500))));
      seen.length = 0;
      const live = await setCancelAtPeriodEnd("sub_1", true, fakeStripe({ "/subscriptions/sub_1": { status: "trialing", cancel_at_period_end: true, trial_end: 1_800_000_000 } }));
      check("cancel asks Stripe to stop at the period end", seen[0]?.method === "POST" && seen[0].url.endsWith("/subscriptions/sub_1") && seen[0].body === "cancel_at_period_end=true");
      check("cancel reports the trial end back", !!live?.cancelAtPeriodEnd && live.trialEnd?.getTime() === 1_800_000_000_000);
      check("no key, no call", (await setCancelAtPeriodEnd("sub_1", true, { key: "" })) === null);
      check("checkout returns Stripe's URL", (await createCheckoutSession(new URLSearchParams(), "k", fakeStripe({ "/checkout/sessions": { url: "https://checkout.stripe.test/s" } }))) === "https://checkout.stripe.test/s");
      check("a refused checkout returns null, not a crash", (await createCheckoutSession(new URLSearchParams(), "k", fakeStripe({ "/checkout/sessions": { error: { message: "bad" } } }, 400))) === null);

      // getFreeTrial with the switch on, against a fake database.
      const grantDb = (createdAt: string) => {
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq", "order", "limit"]) chain[m] = () => chain;
        chain.maybeSingle = async () => ({ data: { created_at: createdAt }, error: null });
        return { from: () => chain } as never;
      };
      const saved = { key: process.env.STRIPE_SECRET_KEY, from: process.env.TRIAL_CARD_REQUIRED_FROM };
      process.env.STRIPE_SECRET_KEY = "sk_test_fake";
      process.env.TRIAL_CARD_REQUIRED_FROM = new Date(Date.now() - 86_400_000).toISOString();
      try {
        const fresh = await getFreeTrial(grantDb(new Date().toISOString()), "u");
        check("a new account under the switch has no no-card week", fresh.cardRequired && fresh.ended);
        const old = await getFreeTrial(grantDb(new Date(Date.now() - 3 * 86_400_000).toISOString()), "u");
        check("an older account keeps its no-card week", !old.cardRequired && !old.ended && old.daysLeft === 4);
      } finally {
        if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
        else process.env.STRIPE_SECRET_KEY = saved.key;
        if (saved.from === undefined) delete process.env.TRIAL_CARD_REQUIRED_FROM;
        else process.env.TRIAL_CARD_REQUIRED_FROM = saved.from;
      }
    })()
  );
}

// ---------------------------------------------------------------- lead distribution (docs/lead-distribution-plan.md)
section("lib/lead-distribution");
{
  const DAY = 86_400_000;
  const now = Date.parse("2026-12-10T20:00:00Z");

  // places
  check("group name gives the city: Burnaby Heights -> Burnaby", inferPlace({ location: null, groupName: "Burnaby Heights" }).city === "Burnaby");
  check("neighbourhood: Kitsilano -> Vancouver, from the group", (() => { const p = inferPlace({ location: "", groupName: "Kitsilano" }); return p.city === "Vancouver" && p.areaId === "metro-vancouver" && p.from === "group"; })());
  check("longest name wins: North Vancouver is not Vancouver", cityInText("Lynn Valley, North Vancouver")?.city === "North Vancouver");
  check("what the post says beats the group", inferPlace({ location: "Surrey", groupName: "Kitsilano" }).city === "Surrey");
  check("agent area only: Metro Vancouver, no city", (() => { const p = inferPlace({ location: null, agentLocation: "Metro Vancouver" }); return p.areaId === "metro-vancouver" && p.city === null && p.from === "agent"; })());
  check("nothing known stays unknown", inferPlace({ location: "Not specified", groupName: "Home Owners Club" }).areaId === null);
  check("label says it is from the group", locationLabel(null, { city: "Burnaby", areaId: "metro-vancouver", from: "group" }) === "Burnaby (from the group)");
  check("a real location is left as it is", locationLabel("Burnaby, BC", { city: "Burnaby", areaId: "metro-vancouver", from: "post" }) === "Burnaby, BC");
  check("no word 'kits' inside 'kitchen'", cityInText("Kitchen tap leaking") === null);

  // trades
  check("roof leak -> roofing", guessTrade({ summary: "Roof leak after the storm, shingles missing", agentName: "Contractor Scout" }) === "roofing");
  check("furnace -> hvac", guessTrade({ content: "Our furnace stopped heating, need someone today" }) === "hvac");
  check("clogged drain -> plumbing", guessTrade({ category: "Plumbing", content: "Kitchen drain clogged" }) === "plumbing");
  check("no trade words -> null", guessTrade({ content: "Anyone know a good dentist?" }) === null);

  // client status
  const ago = (d: number) => new Date(now - d * DAY).toISOString();
  check("paying: active subscription", clientStatus({ subscriptionStatus: "active", now }) === "paying");
  check("trial: granted 2 days ago", clientStatus({ trialGrantAt: ago(2), now }) === "trial");
  check("trial ended: granted 9 days ago", clientStatus({ trialGrantAt: ago(9), now }) === "trial-ended");
  check("never opened the app: not started", clientStatus({ now }) === "not-started");
  check("manual monthly plan counts as paying", clientStatus({ creditPlan: "monthly", trialGrantAt: ago(30), now }) === "paying");

  // settings and filters are clamped
  const st = normalizeSettings({ perClientPerDay: 99, days: 0, maxClientsPerLead: "2" });
  check("settings clamped (20 a day max, 1 day min, string ok)", st.perClientPerDay === 20 && st.days === 1 && st.maxClientsPerLead === 2);
  const nf = normalizeFilters({ trade: "nope", areaId: "metro-vancouver", minScore: "-5", hasLink: "1" });
  check("unknown trade dropped, area kept, score clamped, flag read", nf.trade === null && nf.areaId === "metro-vancouver" && nf.minScore === 0 && nf.hasLink);

  // the plan
  const lead = (id: string, o: Partial<PoolLead> = {}): PoolLead => ({
    id, score: 70, trade: "roofing", areaId: "metro-vancouver", city: "Burnaby", placeFrom: "group",
    text: "roof leak", postUrl: null, phone: null, category: null, summary: null, seenAt: now - DAY, heldBy: [], ...o,
  });
  const client = (userId: string, o: Partial<PlanClient> = {}): PlanClient => ({
    userId, label: userId, trades: ["roofing"], areas: [{ areaId: "metro-vancouver", cities: [] }],
    wantedJobs: "", unwantedJobs: "", status: "trial", recentLeads: 0, alreadyByDay: [0], ...o,
  });
  const leads10 = Array.from({ length: 10 }, (_, i) => lead(`L${i}`, { score: 50 + i }));
  const p1 = planDistribution(leads10, [client("a"), client("b")], { perClientPerDay: 5, days: 1, maxClientsPerLead: 1 });
  check("5 each, exclusive leads: 10 handed out, none twice", p1.assignments.length === 10 && new Set(p1.assignments.map((a) => a.leadId)).size === 10);
  check("round-robin: a and b alternate turns", p1.assignments[0].userId !== p1.assignments[1].userId);
  const p2 = planDistribution(leads10.slice(0, 3), [client("a"), client("b"), client("c")], { perClientPerDay: 5, days: 1, maxClientsPerLead: 2 });
  check("max 2 clients per lead: 3 leads -> 6 hand-outs", p2.assignments.length === 6);
  check("never the same lead twice to one client", new Set(p2.assignments.map((a) => a.leadId + a.userId)).size === 6);
  const p3 = planDistribution([lead("x")], [client("paid", { status: "paying" }), client("trial")], { perClientPerDay: 5, days: 1, maxClientsPerLead: 1 });
  check("trial client first when leads are short", p3.assignments[0]?.userId === "trial");
  const p4 = planDistribution(leads10, [client("busy", { alreadyByDay: [4] })], { perClientPerDay: 5, days: 1, maxClientsPerLead: 3 });
  check("today's cap counts leads already received (4 + 1 = 5)", p4.assignments.length === 1);
  const p5 = planDistribution(leads10, [client("cgy", { areas: [{ areaId: "calgary", cities: [] }] }), client("plumb", { trades: ["plumbing"] })], { perClientPerDay: 5, days: 1, maxClientsPerLead: 3 });
  check("wrong area and wrong trade get nothing, with a reason", p5.assignments.length === 0 && p5.perClient.every((p) => p.reason === "no lead fits their trade and area"));
  const p6 = planDistribution([lead("van", { city: "Vancouver" }), lead("bby", { city: "Burnaby" })], [client("onlyBby", { areas: [{ areaId: "metro-vancouver", cities: ["Burnaby"] }] })], { perClientPerDay: 5, days: 1, maxClientsPerLead: 3 });
  check("ticked cities only: Burnaby client gets the Burnaby lead only", p6.assignments.length === 1 && p6.assignments[0].leadId === "bby");
  const p7 = planDistribution([lead("leak"), lead("gutter", { text: "gutter cleaning" })], [client("a", { unwantedJobs: "gutter" })], { perClientPerDay: 5, days: 1, maxClientsPerLead: 3 });
  check("'jobs to never send' blocks a lead", p7.assignments.length === 1 && p7.assignments[0].leadId === "leak");
  const p8 = planDistribution(leads10, [client("a", { alreadyByDay: [0, 0, 0] })], { perClientPerDay: 3, days: 3, maxClientsPerLead: 1 });
  check("3 a day over 3 days: 9 spread as days 0,1,2", p8.assignments.length === 9 && [0, 1, 2].every((d) => p8.assignments.filter((a) => a.day === d).length === 3));
  check("held by someone already counts toward the per-lead limit", planDistribution([lead("h", { heldBy: ["z"] })], [client("a")], { perClientPerDay: 5, days: 1, maxClientsPerLead: 1 }).assignments.length === 0);
  const unknown = lead("u", { areaId: null, city: null, placeFrom: null });
  check("unknown area hidden unless asked", filterLeads([unknown], DEFAULT_FILTERS, now).length === 0 && filterLeads([unknown], { ...DEFAULT_FILTERS, includeUnknownArea: true }, now).length === 1);
  check("too old is filtered out", filterLeads([lead("old", { seenAt: now - 20 * DAY })], DEFAULT_FILTERS, now).length === 0);
  check("forced trade fills a lead with no trade", filterLeads([lead("t", { trade: null })], { ...DEFAULT_FILTERS, trade: "hvac" }, now)[0]?.trade === "hvac");
  check("score 55 passes the default 50 floor", filterLeads([lead("s", { score: 55 })], DEFAULT_FILTERS, now).length === 1);
  check("undo keeps a copy the client worked on", !copyIsUntouched({ status: "contacted", comment_sent_at: null, dm_sent_at: null }, false) && !copyIsUntouched({ status: "new", comment_sent_at: null, dm_sent_at: null }, true) && copyIsUntouched({ status: "new", comment_sent_at: null, dm_sent_at: null }, false));
  check("day maths across month end", addDays("2026-12-31", 1) === "2027-01-01");
}

section("lib/lead-digest: leads with no post link are kept");
{
  const base: DigestLead = {
    id: "1", bucket: "Date unknown", postedAt: null, score: 70, urgency: "high", category: "Roofing", location: "", phone: "",
    estimatedValue: "", summary: "Roof leak", text: "My roof leaks", postUrl: "", profileUrl: "", platform: "nextdoor", author: "Ann",
    source: sourceLabel("nextdoor", "Burnaby Heights"),
  };
  const csv = toCsv([base, { ...base, id: "2", postUrl: "https://example.com/p/2" }]);
  const lines = csv.split("\r\n");
  check("both rows in the sheet (header + 2)", lines.length === 3);
  check("Source column present", lines[0].includes("Source"));
  check("no-link row says where to find it", lines[1].includes("No direct link - find it in Nextdoor: Burnaby Heights"));
  check("link row keeps its link", lines[2].includes("https://example.com/p/2"));
  check("source label falls back to the platform", sourceLabel("facebook", null) === "Facebook" && sourceLabel("", null) === "Unknown source");
}

const DAY_MS_T = 86_400_000;
// The whole road on the local fake Supabase (scripts/dev/fake-supabase.mjs):
// 3 clients in 2 areas, hand out, scheduled day lands, undo keeps a worked lead.
asyncChecks.push(
  (async () => {
    section("lead distribution end to end on the fake Supabase");
    const modPath = "./dev/fake-supabase.mjs";
    const fakeMod = (await import(modPath)) as {
      createFake: (o?: Record<string, unknown>) => { listen: (p?: number) => Promise<number>; close: () => Promise<void> };
      SERVICE_KEY: string;
    };
    const { createClient } = await import("@supabase/supabase-js");
    const fake = fakeMod.createFake({});
    const port = await fake.listen(0);
    const sb = createClient(`http://127.0.0.1:${port}`, fakeMod.SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const saved = { admins: process.env.ADMIN_EMAILS, collectors: process.env.FLOOZY_COLLECTOR_USER_IDS };
    process.env.ADMIN_EMAILS = "owner@oa.test";
    delete process.env.FLOOZY_COLLECTOR_USER_IDS;
    try {
      const mk = async (email: string) => (await sb.auth.admin.createUser({ email, password: "x-pass-123", email_confirm: true })).data.user!.id;
      const owner = await mk("owner@oa.test");
      const rv = await mk("roof-van@oa.test");
      const pv = await mk("plumb-van@oa.test");
      const rc = await mk("roof-cgy@oa.test");
      const ns = await mk("new-nosetup@oa.test");
      const ins = async (t: string, rows: Record<string, unknown> | Record<string, unknown>[]) => {
        const { data, error } = await sb.from(t).insert(rows).select("*");
        if (error) throw new Error(`${t}: ${error.message}`);
        return data as Record<string, unknown>[];
      };
      const [agent] = await ins("agents", { user_id: owner, name: "Contractor Scout", goal: "find jobs", location: "Metro Vancouver" });
      const groups = await ins("groups", [
        { user_id: owner, platform: "nextdoor", name: "Burnaby Heights", url: "https://nextdoor.com/g/bh" },
        { user_id: owner, platform: "nextdoor", name: "Beltline Calgary", url: "https://nextdoor.com/g/bl" },
      ]);
      const texts = [
        ["Roof leaking over the kitchen, need a roofer this week", 0, 72],
        ["Missing shingles after the wind, who do you recommend for roof repair?", 0, 55],
        ["Gutter and roof inspection before winter", 0, 64],
        ["Toilet clogged and the drain backs up, plumber please", 0, 80],
        ["Water heater leaking, need a plumber", 0, 58],
        ["Roof leak in our townhouse, need a quote", 1, 66],
        ["Flat roof repair, any roofer?", 1, 61],
        ["Looking for a good dentist", 0, 70],
      ] as const;
      const leadIds: string[] = [];
      for (const [i, [content, g, score]] of texts.entries()) {
        const [post] = await ins("posts", { user_id: owner, group_id: groups[g].id, platform: "nextdoor", external_post_id: `x${i}`, author_name: `Neighbour ${i}`, raw_text: content });
        const [opp] = await ins("opportunities", { user_id: owner, agent_id: agent.id, source_post_id: post.id, platform: "nextdoor", author_name: `Neighbour ${i}`, content, intent_score: score, urgency: "high", ai_summary: content, status: "new" });
        leadIds.push(opp.id as string);
      }
      await ins("company_profiles", [
        { user_id: rv, business_name: "Van Roofing", trades: ["roofing"] },
        { user_id: pv, business_name: "Burnaby Plumbing", trades: ["plumbing"] },
        { user_id: rc, business_name: "Calgary Roofs", trades: ["roofing"] },
      ]);
      await ins("client_service_areas", [
        { user_id: rv, area_id: "metro-vancouver", cities: [] },
        { user_id: pv, area_id: "metro-vancouver", cities: ["Burnaby", "Vancouver"] },
        { user_id: rc, area_id: "calgary", cities: [] },
      ]);
      await ins("credit_transactions", [rv, pv, rc].map((u) => ({ user_id: u, amount: 300, balance_after: 300, reason: "trial_grant", created_at: new Date(Date.now() - DAY_MS_T).toISOString() })));

      const overview = await loadClients(sb);
      check("admin card: 4 clients, owner not counted", overview.counts.total === 4 && !overview.clients.some((c) => c.userId === owner));
      check("admin card: 1 with no trade/area, 4 new in 24 h", overview.counts.missingSetup === 1 && overview.counts.new24h === 4);

      const body = { filters: {}, settings: { perClientPerDay: 2, days: 2, maxClientsPerLead: 2 } };
      const prep = await prepareDistribution(sb, body);
      check("dentist post has no trade and is not handed out", !prep.plan.assignments.some((a) => a.leadId === leadIds[7]));
      check("no-setup client is not picked by 'all matching'", !prep.chosen.some((c) => c.userId === ns));
      const got = (u: string, day?: number) => prep.plan.assignments.filter((a) => a.userId === u && (day === undefined || a.day === day));
      check("Van roofer: 2 today + the 3rd Burnaby roofing lead tomorrow", got(rv, 0).length === 2 && got(rv, 1).length === 1 && got(rv).every((a) => leadIds.indexOf(a.leadId) <= 2));
      check("Burnaby plumber: the 2 plumbing leads today", got(pv, 0).length === 2 && got(pv).every((a) => [3, 4].includes(leadIds.indexOf(a.leadId))));
      check("Calgary roofer: the 2 Calgary leads", got(rc, 0).length === 2 && got(rc).every((a) => [5, 6].includes(leadIds.indexOf(a.leadId))));

      const res = await commitDistribution(sb, { plan: prep.plan, leads: prep.matching, filters: prep.filters, settings: prep.settings, admin: { id: owner, email: "owner@oa.test" } });
      check("confirm: today's land now, the rest scheduled", res.delivered === 6 && res.scheduled === prep.plan.assignments.length - 6, JSON.stringify(res));
      const { data: vanCopies } = await sb.from("opportunities").select("*").eq("user_id", rv);
      check("copies are ordinary floozy rows in the client's own account", (vanCopies ?? []).length === 2 && (vanCopies ?? []).every((c) => c.source_kind === "floozy" && c.status === "new" && c.agent_id === null));
      check("copy says where: 'Burnaby (from the group)' and the group", (vanCopies ?? []).every((c) => c.location_mentioned === "Burnaby (from the group)" && c.source_group_name === "Burnaby Heights"));
      check("copy carries no draft written for the owner", (vanCopies ?? []).every((c) => !c.suggested_comment && !c.suggested_dm));
      const { data: matches } = await sb.from("lead_matches").select("*").eq("user_id", rv);
      check("lead_matches written so the matcher sees them", (matches ?? []).length === 2);

      const again = await prepareDistribution(sb, { ...body, settings: { perClientPerDay: 2, days: 1, maxClientsPerLead: 2 } });
      check("a second run today gives nothing: caps full", again.plan.assignments.length === 0);

      const tomorrow = Date.now() + DAY_MS_T;
      const due = await deliverDueAssignments(sb, { now: tomorrow });
      check("tomorrow the hourly job lands the scheduled day", due.delivered === res.scheduled, JSON.stringify(due));

      const { data: oneCopy } = await sb.from("opportunities").select("id").eq("user_id", pv).limit(1);
      await sb.from("opportunities").update({ status: "contacted" }).eq("id", oneCopy![0].id);
      const undo = await undoDistribution(sb, res.distributionId, { id: owner });
      check("undo removes untouched copies and keeps the worked one", undo.kept === 1 && undo.removed === prep.plan.assignments.length - 1, JSON.stringify(undo));
      const { data: left } = await sb.from("opportunities").select("id, user_id").eq("source_kind", "floozy");
      check("after undo only the worked copy is left", (left ?? []).length === 1 && left![0].user_id === pv);
      const { data: ownerLeads } = await sb.from("opportunities").select("id").eq("user_id", owner);
      check("owner's own leads untouched", (ownerLeads ?? []).length === 8);
      const batches = await recentBatches(sb);
      check("batch log shows who and that it was undone", batches.length === 1 && batches[0].by === "owner@oa.test" && !!batches[0].undoneAt);
    } finally {
      if (saved.admins === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = saved.admins;
      if (saved.collectors !== undefined) process.env.FLOOZY_COLLECTOR_USER_IDS = saved.collectors;
      await fake.close();
    }
  })()
);
Promise.all(asyncChecks)
  .catch((err) => check("async checks finished", false, err instanceof Error ? err.message : String(err)))
  .then(() => {
    console.log(
      `\n${failures === 0 ? "PASS" : "FAIL"} — ${checks - failures}/${checks} checks passed`
    );
    process.exit(failures === 0 ? 0 : 1);
  });
