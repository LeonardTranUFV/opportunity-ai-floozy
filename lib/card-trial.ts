/** Stripe starts the seven-day trial when eligible customers complete Checkout.
 * Accounts that already earned a no-card trial keep its original end date.
 */

export const CARD_TRIAL_DAYS = 7;

/** Stripe rejects a Checkout trial_end less than 48 hours away. */
const MIN_TRIAL_END_MS = 48 * 3_600_000;
const DAY_MS = 86_400_000;

/** Default launch cutoff for no-card welcome grants, in UTC. */
const DEFAULT_CARD_REQUIRED_FROM = "2026-12-12T17:39:00Z";

export type PaidPlan = "weekly" | "monthly";

export const PLAN_PRICES: Record<PaidPlan, { cents: number; interval: "week" | "month"; short: string; long: string }> = {
  weekly: { cents: 4900, interval: "week", short: "$49/week", long: "$49 a week" },
  monthly: { cents: 14900, interval: "month", short: "$149/month", long: "$149 a month" },
};

export const PLAN_CURRENCY = "usd";

export function isPaidPlan(value: unknown): value is PaidPlan {
  return value === "weekly" || value === "monthly";
}

type Env = Record<string, string | undefined>;

/** A secret key is what makes Checkout Sessions, cancelling and the portal possible. */
export function stripeApiReady(env: Env = process.env): boolean {
  return !!env.STRIPE_SECRET_KEY?.trim();
}

/** Checkout needs an API key and a webhook secret to activate access. */
export function subscriptionCheckoutReady(env: Env = process.env): boolean {
  return stripeApiReady(env) && !!env.STRIPE_WEBHOOK_SECRET?.trim();
}

/** Grants before the rollout retain their earned no-card trial. */
export function cardRequiredFrom(env: Env = process.env, now: Date = new Date()): Date {
  const configured = new Date(env.TRIAL_CARD_REQUIRED_FROM?.trim() ?? "");
  if (configured.getTime() <= now.getTime()) return configured;
  return new Date(DEFAULT_CARD_REQUIRED_FROM);
}

/** Drives public copy independently of whether Stripe is reachable. */
export function cardTrialOn(): boolean {
  return true;
}

/**
 * Does this account need a card to start its trial?
 *
 * `trialStartedAt` is when the account was first seen (its welcome grant), or
 * null for an account that has not loaded the app yet — which is a new one.
 */
export function cardRequiredFor(
  trialStartedAt: Date | null,
  env: Env = process.env,
  now: Date = new Date()
): boolean {
  const from = cardRequiredFrom(env, now);
  if (!trialStartedAt) return true;
  return trialStartedAt.getTime() >= from.getTime();
}

export type TrialOffer =
  /** A full trial, counted by Stripe from the moment checkout completes. */
  | { kind: "days"; days: number }
  /** The rest of a no-card trial already running: no second week on top. */
  | { kind: "until"; end: Date }
  /** Already had a trial or a subscription: charged at checkout. */
  | { kind: "none" };

/**
 * Which trial, if any, this checkout carries.
 *
 * @param hadSubscription this account, or this email in Stripe, has had a subscription before
 * @param noCardTrial the account's no-card trial (null when it never had one,
 *   e.g. a card-required account or an admin)
 */
export function trialOffer(input: {
  hadSubscription: boolean;
  cardRequired: boolean;
  noCardTrial: { endsAt: Date | null } | null;
  now?: Date;
}): TrialOffer {
  const now = input.now ?? new Date();
  if (input.hadSubscription) return { kind: "none" };
  if (input.cardRequired || !input.noCardTrial?.endsAt) return { kind: "days", days: CARD_TRIAL_DAYS };
  const end = input.noCardTrial.endsAt;
  if (end.getTime() - now.getTime() >= MIN_TRIAL_END_MS) return { kind: "until", end };
  return { kind: "none" };
}

/** The day the first payment is taken, for the copy next to the button. */
export function firstChargeDate(offer: TrialOffer, now: Date = new Date()): Date {
  if (offer.kind === "days") return new Date(now.getTime() + offer.days * DAY_MS);
  if (offer.kind === "until") return offer.end;
  return now;
}

/**
 * The sentence shown next to every subscribe button and inside Stripe
 * Checkout: the price, when it is first charged, how often after that, and
 * how to stop it. Auto-renewal laws want all four beside the button, not only
 * in the terms.
 */
export function renewalSentence(plan: PaidPlan, offer: TrialOffer, formatDate: (d: Date) => string, now: Date = new Date()): string {
  const price = `US${PLAN_PRICES[plan].long}`;
  const per = PLAN_PRICES[plan].interval;
  if (offer.kind === "none") {
    return `You'll be charged ${price.replace(/ a (week|month)$/, "")} today, then every ${per} until you cancel. Cancel any time from Billing in the app.`;
  }
  const when = formatDate(firstChargeDate(offer, now));
  const free = offer.kind === "days" ? `${offer.days} days free` : `Free until ${when}`;
  return `${free}, then ${price} starting ${when}, charged automatically every ${per} until you cancel. Cancel before ${when} from Billing in the app and you won't be charged.`;
}

/**
 * The form body for POST /v1/checkout/sessions. Pure, so the exact request
 * Stripe receives is pinned by npm run check.
 */
export function subscriptionCheckoutParams(input: {
  plan: PaidPlan;
  userId: string;
  email: string | null;
  customerId: string | null;
  offer: TrialOffer;
  siteUrl: string;
  submitMessage: string;
}): URLSearchParams {
  const p = new URLSearchParams();
  const price = PLAN_PRICES[input.plan];
  p.set("mode", "subscription");
  p.set("integration_identifier", "oa-subscription-rvmdkhbt");
  p.set("client_reference_id", input.userId);
  if (input.customerId) p.set("customer", input.customerId);
  else if (input.email) p.set("customer_email", input.email);
  // The card is the point of this trial: collect it even when nothing is due today.
  p.set("payment_method_collection", "always");
  p.set("adaptive_pricing[enabled]", "false");
  p.set("allowed_payment_method_types[0]", "card");
  p.set("line_items[0][quantity]", "1");
  p.set("line_items[0][price_data][currency]", PLAN_CURRENCY);
  p.set("line_items[0][price_data][unit_amount]", String(price.cents));
  p.set("line_items[0][price_data][recurring][interval]", price.interval);
  p.set("line_items[0][price_data][product_data][name]", `Opportunity AI ${input.plan} plan`);
  if (input.offer.kind === "days") {
    p.set("subscription_data[trial_period_days]", String(input.offer.days));
  } else if (input.offer.kind === "until") {
    p.set("subscription_data[trial_end]", String(Math.floor(input.offer.end.getTime() / 1000)));
  }
  if (input.offer.kind !== "none") {
    // If the card somehow goes missing, end the subscription rather than
    // leave an unpaid one running.
    p.set("subscription_data[trial_settings][end_behavior][missing_payment_method]", "cancel");
  }
  p.set("subscription_data[metadata][user_id]", input.userId);
  p.set("subscription_data[metadata][plan]", input.plan);
  p.set("metadata[user_id]", input.userId);
  p.set("custom_text[submit][message]", input.submitMessage.slice(0, 1200));
  p.set("success_url", `${input.siteUrl}/billing?started=${input.plan}`);
  p.set("cancel_url", `${input.siteUrl}/billing`);
  return p;
}
