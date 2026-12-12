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
  subscriptionCheckoutParams,
  subscriptionCheckoutReady,
  trialOffer,
} from "@/lib/card-trial";
import { createCheckoutSession, emailHadSubscription } from "@/lib/stripe";

/** Stripe statuses where a second checkout would mean a second subscription. */
const LIVE_STATUSES = new Set(["trialing", "active", "past_due", "unpaid", "incomplete", "paused"]);

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const plan = query.get("plan");
  const fullTrialRequired = query.get("offer") === "7days";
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
    const guard = fullTrialRequired ? "&offer=7days" : "";
    signup.searchParams.set("next", `/api/checkout?plan=${plan}${guard}`);
    return NextResponse.redirect(signup);
  }

  // A payment has to be the client's own decision, on the client's own card.
  if (await isSwitchedInto(user.id)) {
    return NextResponse.redirect(new URL("/billing", siteUrl()));
  }

  const billing = (query: string) => NextResponse.redirect(new URL(`/billing?${query}`, siteUrl()), 303);

  if (!subscriptionCheckoutReady()) {
    const social = user.user_metadata?.oa_funnel === "start" || fullTrialRequired;
    return billing(social ? "trial=start&checkout=unavailable" : "checkout=unavailable");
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

  const [trial, hadSubscription] = await Promise.all([
    getFreeTrial(supabase, user.id, true).catch(() => null),
    existing?.stripe_subscription_id ? true : user.email ? emailHadSubscription(user.email) : null,
  ]);
  if (!trial || hadSubscription === null) return billing("checkout=failed");
  const offer = trialOffer({
    hadSubscription,
    cardRequired: trial.cardRequired,
    noCardTrial: trial.endsAt && !trial.cardRequired ? { endsAt: trial.endsAt } : null,
  });

  if (fullTrialRequired && offer.kind !== "days") {
    return billing("checkout=ineligible");
  }
  const params = subscriptionCheckoutParams({
    plan,
    userId: user.id,
    email: user.email ?? null,
    customerId: (existing?.stripe_customer_id as string | null) ?? null,
    offer,
    siteUrl: siteUrl(),
    submitMessage: renewalSentence(plan, offer, formatDate),
  });

  const url = await createCheckoutSession(params, `plan:${user.id}:${plan}:${Math.floor(Date.now() / 60_000)}`);
  if (!url) return billing("checkout=failed");
  return NextResponse.redirect(url, 303);
}
