import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { isSwitchedInto } from "@/lib/account-switch-server";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { getFreeTrial } from "@/lib/free-trial";
import { formatDate } from "@/lib/format-date";
import {
  isPaidPlan,
  renewalSentence,
  stripeApiReady,
  subscriptionCheckoutParams,
  trialOffer,
} from "@/lib/card-trial";
import { createCheckoutSession, emailHadSubscription } from "@/lib/stripe";

/**
 * The only way to reach Stripe checkout for a plan.
 *
 * Linking a payment to an account is the entire reason this route exists. A
 * bare payment link takes money and tells us nothing: Stripe records a
 * customer by email, the app records a user by id, and nothing joins them.
 * Both paths below attach `client_reference_id` (the Supabase user id), which
 * the webhook reads back to write the subscription row.
 *
 * Two paths:
 *
 *   With STRIPE_SECRET_KEY — a Checkout Session built here, carrying the
 *     7-day card trial from lib/card-trial.ts (or less, or none: one trial per
 *     customer), the renewal sentence on Stripe's own button, and the
 *     customer's existing Stripe id so a returning customer keeps one record.
 *
 *   Without it — the original payment links, unchanged, so a deployment
 *     without the key still sells exactly as it did.
 *
 * Anyone not signed in is sent to sign up first and returned here afterwards:
 * an account with no payment is recoverable, a payment with no account is a
 * support ticket and a refund.
 */

/** Live payment links: the fallback when there is no secret key. */
const PAYMENT_LINKS: Record<string, string> = {
  weekly: "https://buy.stripe.com/6oUbITfDv1Tr5eC2bM5wI0i",
  monthly: "https://buy.stripe.com/fZudR1gHzfKh0Ym4jU5wI0j",
};

/** Stripe statuses where a second checkout would mean a second subscription. */
const LIVE_STATUSES = new Set(["trialing", "active", "past_due"]);

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const plan = new URL(request.url).searchParams.get("plan") ?? "";
  if (!isPaidPlan(plan)) {
    return NextResponse.redirect(new URL("/pricing", siteUrl()));
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Come back here once they have an account, so the click that started
    // checkout still ends at checkout.
    const signup = new URL("/signup", siteUrl());
    const guard = new URL(request.url).searchParams.get("offer") === "7days" ? "&offer=7days" : "";
    signup.searchParams.set("next", `/api/checkout?plan=${plan}${guard}`);
    return NextResponse.redirect(signup);
  }

  // A payment has to be the client's own decision, on the client's own card.
  if (await isSwitchedInto(user.id)) {
    return NextResponse.redirect(new URL("/billing", siteUrl()));
  }

  const billing = (query: string) => NextResponse.redirect(new URL(`/billing?${query}`, siteUrl()), 303);

  if (!stripeApiReady()) {
    // Social traffic must never fall through to the legacy three-day links.
    if (user.user_metadata?.oa_funnel === "start" || new URL(request.url).searchParams.get("offer") === "7days") return billing("trial=start&checkout=unavailable");
    const checkout = new URL(PAYMENT_LINKS[plan]);
    checkout.searchParams.set("client_reference_id", user.id);
    if (user.email) checkout.searchParams.set("prefilled_email", user.email);
    // 303: a GET that results in going somewhere else.
    return NextResponse.redirect(checkout, 303);
  }

  const { data: existing, error: lookupError } = await supabase
    .from("subscriptions")
    .select("status, stripe_customer_id, stripe_subscription_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (lookupError) return billing("checkout=failed");
  // Already on a plan: a second checkout would bill them twice.
  if (existing && LIVE_STATUSES.has(existing.status as string)) return billing("checkout=already");

  const rl = await rateLimit(`plan-checkout:${user.id}`, LIMITS.strict.limit, LIMITS.strict.windowMs);
  if (!rl.allowed) return billing("checkout=busy");

  const trial = await getFreeTrial(supabase, user.id);
  const hadSubscription =
    !!existing?.stripe_subscription_id || (user.email ? await emailHadSubscription(user.email) : false);
  const offer = trialOffer({
    hadSubscription,
    cardRequired: trial.cardRequired,
    noCardTrial: trial.endsAt && !trial.cardRequired ? { endsAt: trial.endsAt } : null,
  });

  if (new URL(request.url).searchParams.get("offer") === "7days" && offer.kind !== "days") {
    return billing("checkout=ineligible");
  }
  const priceId = plan === "weekly" ? process.env.STRIPE_PRICE_WEEKLY : process.env.STRIPE_PRICE_MONTHLY;
  const params = subscriptionCheckoutParams({
    plan,
    userId: user.id,
    email: user.email ?? null,
    customerId: (existing?.stripe_customer_id as string | null) ?? null,
    offer,
    siteUrl: siteUrl(),
    priceId: priceId?.trim() || null,
    submitMessage: renewalSentence(plan, offer, formatDate),
  });

  const url = await createCheckoutSession(params, `plan:${user.id}:${plan}:${Math.floor(Date.now() / 60_000)}`);
  if (!url) return billing("checkout=failed");
  return NextResponse.redirect(url, 303);
}
