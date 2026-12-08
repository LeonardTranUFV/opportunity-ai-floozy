/**
 * The 7-day free trial that starts with a card, and the switch that turns it on.
 *
 * ── Two ways in, one at a time ─────────────────────────────────────────────
 *
 * Before this, every account got seven days with no card (lib/free-trial.ts)
 * and paid plans went through Stripe payment links with their own short trial.
 * The card trial replaces the no-card week for NEW accounts only: they add a
 * card in Stripe Checkout, get seven days free, and are charged automatically
 * on day eight unless they cancel. Accounts that already exist keep the
 * no-card week they were promised.
 *
 * ── The switch ─────────────────────────────────────────────────────────────
 *
 * TRIAL_CARD_REQUIRED_FROM, an ISO date/time. Accounts whose trial would start
 * at or after it need a card; accounts started before it keep the no-card
 * trial. Unset, unparseable, in the future, or without STRIPE_SECRET_KEY, it
 * is OFF — and OFF is exactly today's behaviour. That last condition matters:
 * a switch that demanded a card from a deployment that cannot take one would
 * lock every new sign-up out of the product.
 *
 * ── One trial per customer ─────────────────────────────────────────────────
 *
 * Decided at checkout by trialOffer(): an account (or an email Stripe already
 * knows) that has had a subscription gets no trial; an account still inside
 * its no-card week keeps those days and is not given a second week on top;
 * an account whose no-card week is over is charged from today.
 */

export const CARD_TRIAL_DAYS = 7;

/** Stripe rejects a Checkout trial_end less than 48 hours away. */
const MIN_TRIAL_END_MS = 48 * 3_600_000;
const DAY_MS = 86_400_000;

export type PaidPlan = "weekly" | "monthly";

/**
 * Today's prices, the single source for checkout and the copy around it.
 * CAD because the Stripe account is Canadian.
 */
export const PLAN_PRICES: Record<PaidPlan, { cents: number; interval: "week" | "month"; short: string; long: string }> = {
  weekly: { cents: 4900, interval: "week", short: "$49/week", long: "$49 a week" },
  monthly: { cents: 14900, interval: "month", short: "$149/month", long: "$149 a month" },
};

export const PLAN_CURRENCY = "cad";

export function isPaidPlan(value: unknown): value is PaidPlan {
  return value === "weekly" || value === "monthly";
}

type Env = Record<string, string | undefined>;

/** A secret key is what makes Checkout Sessions, cancelling and the portal possible. */
export function stripeApiReady(env: Env = process.env): boolean {
  return !!env.STRIPE_SECRET_KEY?.trim();
}

/** When the card requirement starts, or null when the switch is off. */
export function cardRequiredFrom(env: Env = process.env, now: Date = new Date()): Date | null {
  if (!stripeApiReady(env)) return null;
  const raw = env.TRIAL_CARD_REQUIRED_FROM?.trim();
  if (!raw) return null;
  const from = new Date(raw);
  if (Number.isNaN(from.getTime())) return null;
  if (from.getTime() > now.getTime()) return null;
  return from;
}

/** True when the switch is on for anyone at all. Drives the public copy. */
export function cardTrialOn(env: Env = process.env, now: Date = new Date()): boolean {
  return cardRequiredFrom(env, now) !== null;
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
  if (!from) return false;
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
  const price = PLAN_PRICES[plan].long;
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
  /** A Stripe price id to bill instead of the inline price, e.g. STRIPE_PRICE_WEEKLY. */
  priceId?: string | null;
  submitMessage: string;
}): URLSearchParams {
  const p = new URLSearchParams();
  const price = PLAN_PRICES[input.plan];
  p.set("mode", "subscription");
  p.set("client_reference_id", input.userId);
  if (input.customerId) p.set("customer", input.customerId);
  else if (input.email) p.set("customer_email", input.email);
  // The card is the point of this trial: collect it even when nothing is due today.
  p.set("payment_method_collection", "always");
  p.set("line_items[0][quantity]", "1");
  if (input.priceId) {
    p.set("line_items[0][price]", input.priceId);
  } else {
    p.set("line_items[0][price_data][currency]", PLAN_CURRENCY);
    p.set("line_items[0][price_data][unit_amount]", String(price.cents));
    p.set("line_items[0][price_data][recurring][interval]", price.interval);
    p.set("line_items[0][price_data][product_data][name]", `Opportunity AI ${input.plan} plan`);
  }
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
