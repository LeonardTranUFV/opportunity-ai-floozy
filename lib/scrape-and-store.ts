import { pilotLeadRemaining } from "@/lib/pilot-capacity";
import { createClient } from "@/lib/supabase/server";
import { scrapeActiveGroups } from "@/lib/scraper";
import { sessionPlatform } from "@/lib/session-platform";
import { canRunSignedInBrowser } from "@/lib/remote-browser";
import { getSourceCapacity, partitionByCap } from "@/lib/entitlement";
import { isExactPostUrl } from "@/lib/post-url";
import { isHostedDeployment } from "@/lib/deployment";
import { localPlatformsFor, isCollectedLocally, withCloudPolicy, isOffCloudByPolicy } from "@/lib/collection-mode";

export interface ScrapeAndStoreResult {
  scraped: number;
  inserted: number;
  log: string[];
  /**
   * Platforms whose extractors look broken this run (see `diagnosePlatform` in
   * lib/scraper.ts). Distinct from an empty result: this means the code needs
   * fixing, and the customer should be told rather than left thinking their
   * sources are just quiet.
   */
  brokenPlatforms: string[];
}

// Skip re-scraping a group this soon after it was last visited. The biggest
// cost in a scan isn't the AI, it's Playwright's human-paced crawl (tens of
// seconds per group) — without this, scanning 4 agents back-to-back in one
// sitting re-scraped the same groups 4 times in a row for no new data.
const SCRAPE_COOLDOWN_MS = 15 * 60 * 1000;

/**
 * Scrapes every active group for this user (skipping ones visited within the
 * cooldown window) and upserts fresh posts into Supabase. Shared by the
 * manual "Scrape Active Groups Now" button and the agent Scan flow (which
 * scrapes first so Scan always has fresh posts to evaluate instead of
 * relying on a separate manual step).
 */
export async function scrapeAndStorePosts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  /**
   * How long the browser crawl may take, when the browser is rented.
   *
   * The caller sets this because only the caller knows what else has to happen
   * inside the same serverless invocation. /api/scrape does nothing but this,
   * so it can spend the lot; a scan has to hand a batch to Gemini afterwards
   * and would time out mid-evaluation — which looks exactly like a scan that
   * found nothing — if the crawl ate all 60 seconds first.
   */
  options: {
    budgetMs?: number;
    /**
     * How old a source's last visit must be before it is worth revisiting.
     *
     * Defaults to the 15-minute cooldown, which is right for someone sitting
     * in the app: it stops four back-to-back scans re-reading the same
     * sources. Scheduled collection passes a far longer window — running
     * hourly with a 15-minute cooldown would re-crawl every source 24 times a
     * day, and a rented browser is billed by the minute.
     */
    minAgeMs?: number;
  } = {}
): Promise<ScrapeAndStoreResult> {
  if ((await pilotLeadRemaining(supabase, userId)) === 0) {
    return { scraped: 0, inserted: 0, brokenPlatforms: [], log: ["Collection paused until lead capacity is available."] };
  }

  /**
   * Platforms collected on the operator's PC are not crawled from the hosted
   * site, even when someone presses a button there.
   *
   * Said out loud rather than left to openPlatformContext's null, because a
   * scan that quietly finds nothing reads as "my sources are empty" — the
   * exact misreading this whole setup exists to avoid. The scan still goes on
   * to score what the worker has already collected; only the crawl is skipped,
   * and only for the local platforms — the rest of the account's sources are
   * read here as normal.
   *
   * Hosted only. On the worker this function isn't the collection path, but a
   * local dev server calling it is the operator's own machine, which is
   * precisely where these platforms should be crawled.
   */
  const localMode = isHostedDeployment() ? withCloudPolicy(await localPlatformsFor(supabase, userId)) : null;

  const { data: accountGroups, error: groupsError } = await supabase
    .from("groups")
    .select("id, platform, name, url, last_scraped_at, created_at")
    // Explicit, not left to RLS. Every caller so far passes a request-scoped
    // client where RLS already restricts this to the signed-in user, so this
    // changes nothing today. It matters for the caller that doesn't: a
    // service-role client bypasses RLS entirely, and this query would then
    // return every customer's sources to be crawled under one person's login.
    .eq("user_id", userId)
    .eq("active", true);

  if (groupsError) {
    throw new Error(groupsError.message);
  }

  const collectedOnPc = (accountGroups ?? []).filter((g) => isCollectedLocally(localMode, g.platform));
  const allGroups = (accountGroups ?? []).filter((g) => !isCollectedLocally(localMode, g.platform));
  // Two reasons a source is not read here, and they need different words: the
  // operator's own PC collects it, or Floozy collects that platform for
  // everyone (CLOUD_FACEBOOK=off) and the client's login is not used at all.
  const byPolicy = collectedOnPc.filter((g) => isOffCloudByPolicy(g.platform));
  const onPc = collectedOnPc.filter((g) => !isOffCloudByPolicy(g.platform));
  const notes = [
    byPolicy.length
      ? `${byPolicy.length} Facebook source(s) are not read with your login any more: Floozy collects Facebook leads in your area with its own accounts, so your account is never at risk.`
      : null,
    onPc.length
      ? `${onPc.length} source(s) on ${[...new Set(onPc.map((g) => sessionPlatform(g.platform)))].join(", ")} are collected on your own PC (RUN-WORKER.bat), not here — to keep that login off datacentre IPs. Posts the worker has collected are still scored.`
      : null,
  ].filter(Boolean);
  const localNote = notes.length ? notes.join(" ") : null;

  if (allGroups.length === 0) {
    return {
      scraped: 0,
      inserted: 0,
      log: [localNote ?? "No active groups to scrape."],
      brokenPlatforms: [],
    };
  }

  // Facebook, LinkedIn, Nextdoor and X are read by driving a signed-in
  // browser. Reddit is not: it's an unauthenticated fetch of a public .json
  // endpoint, no browser and no per-user session, so it runs anywhere.
  //
  // The gate is no longer "are we hosted". Hosted used to mean no browser at
  // all — no Chrome on Vercel, no persistent profile — so this dropped every
  // browser platform, and a hosted customer could only ever collect Reddit.
  // openPlatformContext can now rent a browser from the provider, and those
  // groups collect here exactly as they do on the operator's machine.
  //
  // What is still true is that with no provider key there is nothing to rent.
  // Driving a browser that doesn't exist would fail every group one at a time
  // instead of saying so once, which is the only case this filter now covers.
  const browserlessHost = !canRunSignedInBrowser();
  const runnableGroups = browserlessHost
    ? allGroups.filter((g) => sessionPlatform(g.platform) === "reddit")
    : allGroups;
  const browserOnly = browserlessHost ? allGroups.length - runnableGroups.length : 0;

  // The plan's cap, applied where it costs money: here, not only at the
  // switch-on check. See partitionByCap for why the page and the crawl must
  // agree on which sources are read.
  const capacity = await getSourceCapacity(supabase, userId);
  const { read: cappedGroups, overCap } = partitionByCap(runnableGroups, capacity);

  /**
   * Least recently scraped first, so every source gets a turn.
   *
   * A rented browser gets a wall-clock budget of about 280 seconds, and a
   * group takes 15-30 of them. With 25 active sources that is six to twelve
   * minutes of work inside a four-and-a-half minute window, so the crawl
   * stops part way — by design, because overrunning the invocation loses
   * everything it has not written yet.
   *
   * What was not by design is *which* sources got dropped. The query had no
   * ORDER BY, so Postgres returned them in the same order every run and the
   * crawl always stopped in the same place. The tail of that list was never
   * read at all — not "less often": never. Waiting did not help, because the
   * next run started from the same end.
   *
   * Ordering by `last_scraped_at` turns a permanent cut into a rotation: the
   * sources that missed out last time lead the next one. Nulls first, so a
   * newly added source is read before ones that already have posts.
   *
   * partitionByCap sorts by created_at internally, so reordering after it
   * cannot change *which* sources are inside the plan's limit — only the
   * order the allowed ones are visited in.
   */
  const activeGroups = [...cappedGroups].sort((a, b) => {
    const left = a.last_scraped_at ?? "";
    const right = b.last_scraped_at ?? "";
    if (left === right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    return left.localeCompare(right);
  });

  const preamble: string[] = [];
  if (localNote) preamble.push(localNote);
  if (overCap.length > 0) {
    preamble.push(
      `${overCap.length} source(s) are over your plan's limit of ${capacity.limit} and were not read — pause some sources to bring the rest back.`
    );
  }
  if (browserOnly > 0) {
    preamble.push(
      `${browserOnly} source(s) need a signed-in browser, which isn't set up on this deployment — Reddit sources were scraped as normal.`
    );
  }

  if (activeGroups.length === 0) {
    return {
      scraped: 0,
      inserted: 0,
      log: preamble.length > 0 ? preamble : ["No active groups to scrape."],
      brokenPlatforms: [],
    };
  }

  const cooldownCutoff = Date.now() - (options.minAgeMs ?? SCRAPE_COOLDOWN_MS);
  // Stalest first. A rented browser can only get through part of a long source
  // list before the run's time budget stops it (see scrapeBrowserPlatform), so
  // the order decides which sources are read and which wait. Sorted this way,
  // consecutive runs rotate through everything instead of re-reading the same
  // first few and starving the tail forever. Never scraped sorts first.
  const dueGroups = activeGroups
    .filter((g) => !g.last_scraped_at || new Date(g.last_scraped_at).getTime() < cooldownCutoff)
    .sort(
      (a, b) =>
        (a.last_scraped_at ? new Date(a.last_scraped_at).getTime() : 0) -
        (b.last_scraped_at ? new Date(b.last_scraped_at).getTime() : 0)
    );
  const skippedGroups = activeGroups.filter((g) => !dueGroups.includes(g));

  const log: string[] = [
    ...preamble,
    ...skippedGroups.map((g) => `"${g.name}": skipped — scraped within the last 15 minutes, already fresh.`),
  ];

  if (dueGroups.length === 0) {
    return { scraped: 0, inserted: 0, log, brokenPlatforms: [] };
  }

  const scrapeResult = await scrapeActiveGroups(dueGroups, userId, options.budgetMs);
  const posts = scrapeResult.posts;
  const brokenPlatforms = scrapeResult.brokenPlatforms;
  log.push(...scrapeResult.log);

  const checkedAt = new Date().toISOString();

  if (scrapeResult.scrapedGroupIds.length > 0) {
    // Reading the feed proves membership is not the problem, so clear any
    // stale flag: someone who joins a group should see the warning disappear
    // on the next crawl rather than wonder why it sticks.
    await supabase
      .from("groups")
      .update({
        last_scraped_at: checkedAt,
        needs_membership: false,
        membership_checked_at: checkedAt,
      })
      .in("id", scrapeResult.scrapedGroupIds);
  }

  if (scrapeResult.joinWalledGroupIds.length > 0) {
    // Note this does NOT set last_scraped_at — nothing was read, and that
    // column is the heartbeat the UI shows as "working".
    await supabase
      .from("groups")
      .update({ needs_membership: true, membership_checked_at: checkedAt })
      .in("id", scrapeResult.joinWalledGroupIds);
  }

  if (posts.length === 0) {
    return { scraped: 0, inserted: 0, log, brokenPlatforms };
  }

  // Dedupe across groups within this run — the scraper only dedupes per-group,
  // but the same external_post_id can surface in two different groups in one
  // pass (e.g. a repeated sponsored post), and Postgres's ON CONFLICT DO UPDATE
  // rejects the whole batch if a conflict key appears twice in one statement.
  const dedupedPosts = new Map<string, (typeof posts)[number]>();
  for (const p of posts) dedupedPosts.set(p.external_post_id, p);

  const base = [...dedupedPosts.values()].map((p) => ({
    user_id: userId,
    group_id: p.group_id,
    platform: p.platform,
    external_post_id: p.external_post_id,
    author_name: p.author_name,
    author_profile_url: p.author_profile_url,
    raw_text: p.raw_text,
    post_url: p.post_url,
    posted_at: p.posted_at,
  }));

  /**
   * Establish rows first, then improve them. Never downgrade.
   *
   * A single upsert writing every column looked obviously right and quietly
   * destroyed data, because it resolves a conflict with DO UPDATE: re-reading
   * a post we already had overwrote `posted_at` with null, and overwrote a
   * real permalink with the group's feed URL, whenever that pass could not
   * see them. Facebook exposes both only while a post is still mounted in its
   * virtualised feed, so a later pass often cannot — and the Contractor agent
   * scans every four hours, giving every row many chances to be blanked.
   *
   * Measured over two days: permalinks 34% → 60% purely from no longer
   * scraping comments as posts, while dates sat at 17% either side of a fixed
   * parser. Both numbers were reporting erosion rather than extraction.
   *
   * So the write is split by intent:
   *
   *   1. DO NOTHING on conflict, carrying every column. New posts land whole,
   *      fallback URL and all. Rows we already hold are not touched.
   *   2. One narrow update per improvable column, sent only for the rows that
   *      actually carry something better this time.
   *
   * Step 1 guarantees the row exists, so the narrow batches in step 2 only
   * ever drive the UPDATE branch — they still carry the NOT NULL columns
   * (platform, author_name, raw_text) so the proposed tuple stays valid, and
   * those values are identity anyway, so rewriting them changes nothing.
   *
   * The result: a date or a permalink, once learned, is never unlearned.
   */
  const identity = (r: (typeof base)[number]) => ({
    user_id: r.user_id,
    group_id: r.group_id,
    platform: r.platform,
    external_post_id: r.external_post_id,
    author_name: r.author_name,
    author_profile_url: r.author_profile_url,
    raw_text: r.raw_text,
  });

  const { error: seedError, count: seeded } = await supabase
    .from("posts")
    .upsert(base, { onConflict: "user_id,external_post_id", ignoreDuplicates: true, count: "exact" });
  if (seedError) throw new Error(seedError.message);

  const dated = base.filter((r) => r.posted_at).map((r) => ({ ...identity(r), posted_at: r.posted_at }));
  if (dated.length) {
    const { error } = await supabase
      .from("posts")
      .upsert(dated, { onConflict: "user_id,external_post_id" });
    if (error) throw new Error(error.message);
  }

  const linked = base
    .filter((r) => isExactPostUrl(r.post_url))
    .map((r) => ({ ...identity(r), post_url: r.post_url }));
  if (linked.length) {
    const { error } = await supabase
      .from("posts")
      .upsert(linked, { onConflict: "user_id,external_post_id" });
    if (error) throw new Error(error.message);
  }

  return { scraped: posts.length, inserted: seeded ?? 0, log, brokenPlatforms };
}
