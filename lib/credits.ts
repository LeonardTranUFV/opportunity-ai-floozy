import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { FREE_PLAN, getPlan } from "@/lib/entitlement";
import { FREE_TRIAL_DAYS, TRIAL_GRANT_REASON, getFreeTrial, hasBoughtCredits } from "@/lib/free-trial";
import { hasPoolAccess } from "@/lib/privileges";
import { CARD_TRIAL_DAYS } from "@/lib/card-trial";

/**
 * Every balance change goes through the service role, never the caller's own
 * client.
 *
 * `adjust_credits` is SECURITY DEFINER and takes the target user id as an
 * argument, and Postgres grants EXECUTE to PUBLIC by default — so while the
 * RLS policy on user_credits correctly allows read-only access, the RPC itself
 * was callable straight from the browser with the public anon key. Anyone
 * could hand themselves an arbitrary balance, or drain someone else's, by
 * naming their user id. Verified against the live database: an anon-key call
 * reached the function body and failed only on a foreign key, which is
 * execution succeeding, not permission being refused.
 *
 * Routing the RPC through the service role here is what makes it safe to
 * revoke EXECUTE from anon and authenticated (migration 0008) without breaking
 * the app: the callers keep passing their own request-scoped client for reads,
 * and only this module's writes get the elevated one. The user id is always
 * one the caller already resolved from a verified session.
 */
function creditWriter(): SupabaseClient {
  return createAdminClient() as unknown as SupabaseClient;
}

// 1 credit ~= $0.015 real AI cost (see FLOOZY_OPPORTUNITY_AI_BUSINESS_PLAN.md
// for the measured per-call costs this is based on). Only AI-driven actions
// cost credits — sending a comment/DM is free since that's the customer's
// own connected account, no AI call involved.
export const CREDIT_COSTS = {
  scanBatch: 2, // evaluating up to 100 posts in one Gemini call
  draftGeneration: 1, // generate or regenerate an outreach draft
  agentSetup: 1, // one-time AI-enhanced agent setup
  groupRecommendations: 1, // AI shortlist of which groups to go join
  // Live Facebook search: drives a real browser session rather than an API,
  // so it costs wall-clock time and carries the platform/ToS risk that the
  // cheap AI-only actions don't. Priced well above them to reflect that.
  discoverGroups: 5,
} as const;

export const PLAN_ALLOWANCES: Record<string, number> = {
  // 50, not the original 20. A trial account spends 1 on agent setup and 2 per
  // scan, so 20 was about eight scans before the app started refusing to work
  // — short enough that a tester could hit the wall during their first sitting
  // and read it as the product being broken. At ~$0.015 of real AI cost per
  // credit, the difference is under a dollar a head; running a test cohort out
  // of credits mid-evaluation costs far more than that in feedback.
  trial: 50,

  // The two live plans, keyed by the names the Stripe webhook writes.
  //
  // Weekly is $49 and monthly $149, so weekly costs roughly $212 a month —
  // more, which is what paying for flexibility rather than committing buys.
  // The allowances follow that: 300 a week is about 1,290 a month against the
  // monthly plan's 1,000, so the per-credit price stays slightly better for
  // the customer who commits. Neither is a different product; see
  // lib/entitlement.ts.
  weekly: 300,
  monthly: 1000,
};

export class InsufficientCreditsError extends Error {
  constructor(message = "Out of credits — upgrade your plan or wait for your next billing cycle.") {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

/**
 * The free trial is over and nothing else entitles this account to spend.
 *
 * A subclass rather than a new error, so every caller that already turns
 * InsufficientCreditsError into a 402 keeps doing so — with a message that
 * says what actually happened instead of "wait for your next billing cycle"
 * to someone who has no billing cycle.
 */
export class TrialEndedError extends InsufficientCreditsError {
  /** @param cardRequired a card-trial account that hasn't started its trial yet (lib/card-trial.ts) */
  constructor(cardRequired = false) {
    super(
      cardRequired
        ? `Start your ${CARD_TRIAL_DAYS}-day free trial on the Billing page to scan and draft replies. It needs a card; cancel before day ${CARD_TRIAL_DAYS + 1} and you pay nothing.`
        : `Your ${FREE_TRIAL_DAYS}-day free trial has ended — pick a plan to keep finding leads.`
    );
    this.name = "TrialEndedError";
  }
}

/**
 * Why this account can't spend, or null when it can: "ended" once a no-card
 * trial is over, "card" for a card-trial account that hasn't added its card.
 * Nothing blocks a paid plan (trialing, active or past_due), admin / pool
 * access, or a bought credit pack. Fails open like everything it calls.
 */
async function trialBlock(supabase: SupabaseClient, userId: string): Promise<"ended" | "card" | null> {
  if ((await getPlan(supabase, userId)) !== FREE_PLAN) return null;
  const trial = await getFreeTrial(supabase, userId);
  if (!trial.ended) return null;
  if (await hasPoolAccess(supabase, userId)) return null;
  if (await hasBoughtCredits(supabase, userId)) return null;
  return trial.cardRequired ? "card" : "ended";
}

/** True when the free trial does not (or no longer) let this account spend. */
export async function freeTrialBlocksSpending(supabase: SupabaseClient, userId: string): Promise<boolean> {
  return (await trialBlock(supabase, userId)) !== null;
}

/** The right "you can't do that" error for an account that can't spend. */
export async function outOfCreditsError(
  supabase: SupabaseClient,
  userId: string
): Promise<InsufficientCreditsError> {
  const block = await trialBlock(supabase, userId);
  return block ? new TrialEndedError(block === "card") : new InsufficientCreditsError();
}

// PostgREST error codes (NOT raw Postgres SQLSTATE codes — confirmed by
// checking the actual error shape live, since PostgREST wraps these
// differently) for "table not in schema cache" / "function not in schema
// cache" — thrown if supabase/migrations/0006_credits.sql hasn't been
// applied yet. Every credit check/spend below fails OPEN in that case
// (treats the action as allowed) rather than failing closed: a metering
// system that isn't set up yet must never be able to take down the app's
// core functionality (scanning, draft generation) for every user. The
// worst case of failing open is a few free actions before the migration
// runs; the worst case of failing closed is the whole product looking
// broken.
const MIGRATION_NOT_APPLIED_CODES = new Set(["PGRST205", "PGRST202"]);

function isMigrationNotAppliedError(error: { code?: string } | null | undefined): boolean {
  return !!error?.code && MIGRATION_NOT_APPLIED_CODES.has(error.code);
}

/**
 * Spends credits for an AI-driven action. Throws InsufficientCreditsError if
 * the balance would go negative — callers should catch this specifically to
 * show a clear "out of credits" message rather than a generic error.
 *
 * Uses the adjust_credits() Postgres function (see
 * supabase/migrations/0006_credits.sql) so the balance check and the
 * deduction happen atomically in one transaction — a plain JS
 * read-balance-then-write-balance would race under concurrent requests
 * (e.g. two scans firing close together could both read "5 credits left,
 * this costs 2" and both proceed, leaving the balance negative).
 */
export async function spendCredits(
  supabase: SupabaseClient,
  userId: string,
  amount: number,
  reason: string,
  metadata: Record<string, unknown> = {}
): Promise<number> {
  // Admin deductions are corrections, not the customer using the product.
  if (!reason.startsWith("admin_")) {
    const block = await trialBlock(supabase, userId);
    if (block) throw new TrialEndedError(block === "card");
  }

  const { data, error } = await creditWriter().rpc("adjust_credits", {
    p_user_id: userId,
    p_amount: -Math.abs(amount),
    p_reason: reason,
    p_metadata: metadata,
  });

  if (error) {
    if (isMigrationNotAppliedError(error)) return -1; // credit system not active yet — nothing to record
    if (error.message?.includes("insufficient_credits")) {
      throw new InsufficientCreditsError();
    }
    throw new Error(error.message);
  }

  return data as number;
}

/** Grants credits (admin adjustment, monthly rollover top-up, purchased pack). */
export async function grantCredits(
  supabase: SupabaseClient,
  userId: string,
  amount: number,
  reason: string,
  metadata: Record<string, unknown> = {}
): Promise<number> {
  const { data, error } = await creditWriter().rpc("adjust_credits", {
    p_user_id: userId,
    p_amount: Math.abs(amount),
    p_reason: reason,
    p_metadata: metadata,
  });

  if (error) throw new Error(error.message);
  return data as number;
}

/**
 * Stripe statuses that entitle a customer to their plan's credits.
 *
 * past_due is included on purpose, matching lib/entitlement.ts: a failed
 * renewal is usually an expired card, and Stripe is still retrying. Cutting
 * someone's credits off at the first failed charge takes the product away over
 * their bank's timing.
 */
const CREDITED_STATUSES = new Set(["trialing", "active", "past_due"]);

/**
 * Give a paying customer the credits their plan includes.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 *
 * The Stripe webhook has written `subscriptions` since it was added, and
 * nothing changed `user_credits.plan`, which defaults to 'trial'. So paying
 * did not alter a single thing the app could see: a customer paid $49 a week,
 * kept the trial's 50 credits, and hit "Out of credits — upgrade your plan"
 * after about eight scans. The upgrade they were being sold was the one they
 * had already bought.
 *
 * ── Why reconciliation rather than a webhook grant ─────────────────────────
 *
 * The obvious fix is to grant inside the webhook. This does it on read
 * instead, because the webhook is the part that can silently not happen — a
 * missed delivery, an event arriving out of order, a signature check failing
 * after a key rotation — and every one of those failures ends with a paying
 * customer holding no credits and no way to tell anyone why. Running from what
 * `subscriptions` currently says means a webhook that never arrives costs a
 * few minutes rather than the customer's month, and a webhook delivered twice
 * costs nothing.
 *
 * ── Idempotency ────────────────────────────────────────────────────────────
 *
 * The period's own end date is part of the transaction's reason string, so the
 * grant for a given billing period can be looked up exactly. A renewal moves
 * that date, which is what makes the next period's credits arrive — the same
 * mechanism, not a second one.
 *
 * Never throws: failing to top somebody up must not break the page that called
 * it, and the next page view tries again.
 */
export async function ensurePlanCredits(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  try {
    const { data: sub, error: subError } = await supabase
      .from("subscriptions")
      .select("plan, status, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    if (subError || !sub) return false;
    if (!CREDITED_STATUSES.has(sub.status as string)) return false;

    const plan = sub.plan as string | null;
    // Null while Stripe has confirmed a checkout but the subscription event
    // carrying the billing interval has not arrived yet. Waiting is right:
    // guessing the plan here would grant the wrong number and, being
    // idempotent, would never correct itself.
    if (!plan) return false;

    const allowance = PLAN_ALLOWANCES[plan];
    if (!allowance) return false;

    // "initial" covers the window between checkout and the first renewal,
    // where Stripe has not yet told us when the period ends.
    const periodKey = (sub.current_period_end as string | null) ?? "initial";
    const reason = `plan_grant:${plan}:${periodKey}`;

    const { data: priorGrant, error: lookupError } = await supabase
      .from("credit_transactions")
      .select("id")
      .eq("user_id", userId)
      .eq("reason", reason)
      .limit(1)
      .maybeSingle();

    if (lookupError && isMigrationNotAppliedError(lookupError)) return false;
    if (lookupError) return false;
    if (priorGrant) return false;

    await grantCredits(supabase, userId, allowance, reason, {
      note: `${plan} plan credits`,
      period_end: periodKey,
    });

    // The plan the UI reads its allowance from. Written through the service
    // role because user_credits has no update policy for anyone else — every
    // balance change goes through adjust_credits by design, and this column
    // rides along with the grant that just happened.
    await creditWriter()
      .from("user_credits")
      .update({ plan, updated_at: new Date().toISOString() })
      .eq("user_id", userId);

    return true;
  } catch {
    return false;
  }
}

/**
 * Gives a new account its trial credits the first time it's seen.
 *
 * Nothing used to do this. `user_credits` defaults `balance` to 0, no trigger
 * on auth.users seeded it, and `grantCredits` was never called from any signup
 * path — so every account started on zero and the first AI action it attempted
 * came back "Out of credits — upgrade your plan or wait for your next billing
 * cycle." A brand-new customer's read of that is that the product is a paywall
 * with nothing behind it. Confirmed against the live database rather than
 * inferred: of four accounts, three had no credit row at all and the fourth
 * held a balance of 1, against a scan that costs 2.
 *
 * Idempotent by looking for the grant's own transaction rather than by
 * checking the balance, which would re-grant to anyone who had spent down to
 * zero — turning a welcome bonus into an unlimited refill.
 *
 * Returns true when it granted, so a caller can tell a first visit from a
 * returning one. Never throws: failing to top up a new account must not be
 * able to block the page it was called from.
 */
export async function ensureTrialCredits(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  try {
    const { data: priorGrant, error: lookupError } = await supabase
      .from("credit_transactions")
      .select("id")
      .eq("user_id", userId)
      .eq("reason", TRIAL_GRANT_REASON)
      .limit(1)
      .maybeSingle();

    // Credit tables not migrated yet: the whole system is inactive and
    // spendCredits already fails open, so there is nothing to grant against.
    if (lookupError && isMigrationNotAppliedError(lookupError)) return false;
    if (lookupError) return false;
    if (priorGrant) return false;

    await grantCredits(supabase, userId, PLAN_ALLOWANCES.trial, TRIAL_GRANT_REASON, {
      note: "Welcome — trial credits",
    });
    return true;
  } catch {
    return false;
  }
}

export async function getCreditBalance(supabase: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await supabase.from("user_credits").select("balance").eq("user_id", userId).maybeSingle();
  if (error) {
    if (isMigrationNotAppliedError(error)) return Number.POSITIVE_INFINITY;
    throw new Error(error.message);
  }
  return data?.balance ?? 0;
}

/**
 * Whether an AI action can go ahead. False once the free trial has ended for
 * an account with nothing else entitling it, whatever its balance says —
 * callers check this before the AI call, so a blocked account never costs us
 * one. Pair a false with outOfCreditsError() for the message.
 */
export async function hasCredits(supabase: SupabaseClient, userId: string, amount: number): Promise<boolean> {
  if (await freeTrialBlocksSpending(supabase, userId)) return false;
  const balance = await getCreditBalance(supabase, userId);
  return balance >= amount;
}
