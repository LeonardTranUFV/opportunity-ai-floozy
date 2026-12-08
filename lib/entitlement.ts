import type { SupabaseClient } from "@supabase/supabase-js";
import { sessionPlatform } from "@/lib/session-platform";
import { hasPoolAccess } from "@/lib/privileges";
import { getFreeTrial, hasBoughtCredits } from "@/lib/free-trial";

/**
 * What a customer's subscription entitles them to.
 *
 * `subscriptions` has been written by the Stripe webhook since it was added and
 * read by nothing — so paying changed the row and nothing else. This is the
 * first thing that reads it.
 */

/**
 * Stripe statuses that mean "serve this customer".
 *
 * past_due is deliberately included. It means a renewal payment failed and
 * Stripe is retrying, which is usually an expired card — cutting service off
 * at the first failed charge punishes the customer for their bank's timing.
 * Stripe moves the subscription to `canceled` or `unpaid` when it gives up,
 * and those are not on this list.
 */
const ENTITLED_STATUSES = new Set(["trialing", "active", "past_due"]);

/** Nobody paying: either never subscribed, or the subscription has ended. */
export const FREE_PLAN = "trial";

/**
 * How many sources needing a signed-in browser a plan may monitor at once.
 *
 * ── Why this limit exists at all ───────────────────────────────────────────
 *
 * Not to create upgrade pressure, though it can carry that later. Scheduled
 * collection shares one fixed budget across every customer (see
 * app/api/cron/collect/route.ts), so sources are the unit of a shared,
 * genuinely finite resource. Without a cap, one account monitoring two hundred
 * groups quietly consumes the crawl time every other customer is waiting on,
 * and the only visible symptom is everybody else's leads going stale.
 *
 * ── Why Reddit does not count ──────────────────────────────────────────────
 *
 * The scarce thing is browser minutes, and Reddit is read over plain HTTP with
 * no browser and no session. Counting it would ration something that costs
 * nothing.
 *
 * ── Why monthly gets more ──────────────────────────────────────────────────
 *
 * Monthly is now a real tier rather than the same product billed differently:
 * it monitors 30 sources against the other plans' 10. Trial and weekly stay
 * at 10 deliberately — the cap exists to ration shared crawl time, and the
 * plan paying the most for a full period is the one that can fairly claim
 * more of it.
 */
export const ACTIVE_SOURCE_LIMITS: Record<string, number> = {
  trial: 10,
  weekly: 10,
  monthly: 30,
};

const DEFAULT_ACTIVE_SOURCE_LIMIT = 10;

/**
 * How many collected posts one "Find opportunities" run may consider.
 *
 * Not a limit on results — it is how deep into the backlog a single scan
 * reads before the function's own five-minute ceiling stops it anyway. A
 * bigger budget only pays off when there is time left over, which is exactly
 * the case on an account whose sources were crawled recently, so the plan
 * that monitors three times as many sources gets twice the reading budget.
 */
export const SCAN_POST_LIMITS: Record<string, number> = {
  trial: 500,
  weekly: 500,
  monthly: 1000,
};

const DEFAULT_SCAN_POST_LIMIT = 500;

export function scanPostLimitFor(plan: string): number {
  return SCAN_POST_LIMITS[plan] ?? DEFAULT_SCAN_POST_LIMIT;
}

export function activeSourceLimitFor(plan: string): number {
  return ACTIVE_SOURCE_LIMITS[plan] ?? DEFAULT_ACTIVE_SOURCE_LIMIT;
}

/**
 * True when this source needs a signed-in browser, and therefore counts.
 *
 * Routed through sessionPlatform rather than compared to "facebook" directly:
 * Marketplace rides inside the Facebook session, so it is one more page read
 * through that customer's own login and belongs on the same budget.
 */
export function countsTowardSourceLimit(platform: string): boolean {
  return sessionPlatform(platform) !== "reddit";
}

/**
 * Which plan this customer is on right now.
 *
 * Fails open to the free plan on any error, including the table not existing
 * yet. Every plan currently allows the same number of sources, so an outage in
 * billing cannot lock anybody out of their own product — and if tiers ever
 * diverge, the failure mode to keep is under-charging, never refusing service
 * to somebody who has paid.
 */
export async function getPlan(supabase: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await supabase
      .from("subscriptions")
      .select("plan, status")
      .eq("user_id", userId)
      .maybeSingle();

    if (!data || !ENTITLED_STATUSES.has(data.status as string)) return FREE_PLAN;
    return (data.plan as string | null) ?? FREE_PLAN;
  } catch {
    return FREE_PLAN;
  }
}

export interface SourceCapacity {
  plan: string;
  /** Active sources that need a browser. */
  used: number;
  limit: number;
  remaining: number;
  /**
   * Admin and pool-access accounts are not capped. The operator's own account
   * runs the demo and the pool, and rationing it against the budget it is
   * responsible for makes no sense. `limit` still carries the plan's number
   * for display; `remaining` is effectively infinite.
   */
  unlimited: boolean;
}

/** What the customer is using, and what they are allowed. */
export async function getSourceCapacity(
  supabase: SupabaseClient,
  userId: string
): Promise<SourceCapacity> {
  const plan = await getPlan(supabase, userId);
  const limit = activeSourceLimitFor(plan);

  const { data } = await supabase
    .from("groups")
    .select("platform")
    .eq("user_id", userId)
    .eq("active", true);

  const used = (data ?? []).filter((g) => countsTowardSourceLimit(g.platform as string)).length;

  const unlimited = await hasPoolAccess(supabase, userId);
  return {
    plan,
    used,
    limit,
    remaining: unlimited ? Number.MAX_SAFE_INTEGER : Math.max(0, limit - used),
    unlimited,
  };
}

export interface CapGroup {
  id: string;
  platform: string;
  created_at?: string | null;
}

/**
 * Which active sources are actually read, and which sit over the limit.
 *
 * The cap used to exist only at the moment a source was switched on, so an
 * account that was already over it — sources added before the limit, or by
 * an admin — kept every one of them collecting while the page said "20 / 10".
 * Both the collector and the page now call this, so the number on screen and
 * the sources being read are the same set.
 *
 * Oldest first, by `created_at`: the sources a customer set up first keep
 * their place, and the ones that fall outside the cap are the most recently
 * added — the same order "pause one to switch another on" implies. Reddit
 * never counts and is always read.
 */
export function partitionByCap<T extends CapGroup>(
  groups: T[],
  capacity: Pick<SourceCapacity, "limit" | "unlimited">
): { read: T[]; overCap: T[] } {
  if (capacity.unlimited) return { read: groups, overCap: [] };
  const counted = groups
    .filter((g) => countsTowardSourceLimit(g.platform))
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  const overIds = new Set(counted.slice(capacity.limit).map((g) => g.id));
  return {
    read: groups.filter((g) => !overIds.has(g.id)),
    overCap: groups.filter((g) => overIds.has(g.id)),
  };
}

/**
 * The message shown when someone tries to switch on one source too many.
 *
 * Says the number, and says what to do about it. "Limit reached" on its own
 * leaves a customer to guess whether they should delete something, pay, or
 * wait — and pausing is the answer most of them want, because a paused source
 * keeps everything it has already collected.
 */
export function sourceLimitMessage(capacity: SourceCapacity): string {
  return `You're monitoring ${capacity.used} of ${capacity.limit} sources. Pause one to switch another on — paused sources keep the posts they've already collected. Reddit sources don't count toward this.`;
}

export type SubscriptionState = "free" | "trialing" | "active" | "past_due";

export interface SubscriptionSummary {
  state: SubscriptionState;
  /** 'weekly' | 'monthly' once Stripe has told us; null before that or when free. */
  plan: string | null;
  /** End of the current period — for a trial, the day it converts to paid. */
  periodEnd: Date | null;
  /** Whole days until periodEnd, never negative. Null when there is no period. */
  daysLeft: number | null;
  /**
   * The no-card free trial, for an account that is not paying. Null when it
   * does not apply: paying, admin / pool access, or not started yet.
   */
  freeTrial: { endsAt: Date; daysLeft: number; ended: boolean; cardRequired: boolean } | null;
}

/**
 * The subscription as the header should describe it.
 *
 * Distinct from getPlan, which answers "what is this customer allowed" and
 * collapses every non-paying state to the free plan. The header has to say
 * *why* — "2 days left on your trial" and "your card was declined" are
 * different sentences, and both are things a customer wants to know before
 * they find out by being locked out.
 *
 * Fails open to free on any error, for the same reason getPlan does.
 */
export async function getSubscriptionSummary(
  supabase: SupabaseClient,
  userId: string
): Promise<SubscriptionSummary> {
  const free: SubscriptionSummary = { state: "free", plan: null, periodEnd: null, daysLeft: null, freeTrial: null };
  const freeWithTrial = async (): Promise<SubscriptionSummary> => {
    if (await hasPoolAccess(supabase, userId)) return free;
    const trial = await getFreeTrial(supabase, userId);
    if (!trial.endsAt || trial.daysLeft === null) return free;
    // Bought a pack: still spending on their own credits, so "trial ended" would be wrong.
    if (trial.ended && (await hasBoughtCredits(supabase, userId))) return free;
    return {
      ...free,
      freeTrial: { endsAt: trial.endsAt, daysLeft: trial.daysLeft, ended: trial.ended, cardRequired: trial.cardRequired },
    };
  };
  try {
    const { data } = await supabase
      .from("subscriptions")
      .select("plan, status, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return await freeWithTrial();

    const status = data.status as string;
    const plan = (data.plan as string | null) ?? null;
    const periodEnd = data.current_period_end ? new Date(data.current_period_end as string) : null;
    const daysLeft =
      periodEnd && !Number.isNaN(periodEnd.getTime())
        ? Math.max(0, Math.ceil((periodEnd.getTime() - Date.now()) / 86_400_000))
        : null;

    if (status === "trialing") return { state: "trialing", plan, periodEnd, daysLeft, freeTrial: null };
    if (status === "active") return { state: "active", plan, periodEnd, daysLeft, freeTrial: null };
    if (status === "past_due") return { state: "past_due", plan, periodEnd, daysLeft, freeTrial: null };
    return await freeWithTrial();
  } catch {
    return free;
  }
}
