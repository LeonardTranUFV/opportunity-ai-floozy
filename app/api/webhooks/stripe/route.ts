import { NextResponse } from "next/server";
import { pushSignupToGhl } from "@/lib/signup-ghl";
import { ghlConfig } from "@/lib/ghl";
import { isFullTrial } from "@/lib/confirmed-trial";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { grantCredits } from "@/lib/credits";
import { stripeApiBase } from "@/lib/stripe";

/**
 * Stripe's side of the conversation: what the customer actually bought.
 *
 * Without this the money and the product never meet. /api/checkout attaches
 * the Supabase user id to the Stripe session; this reads it back and writes
 * the entitlement. Between the two, a payment becomes access.
 *
 * The signature check is the authentication. Stripe posts here from its own
 * servers, so there is no session to verify and the URL is public — anyone can
 * find it. The only thing separating a real Stripe event from someone
 * hand-rolling a POST that says "this user is now on the monthly plan" is that
 * HMAC, which is why it is verified before the body is parsed and why a
 * failure returns 400 without touching the database.
 *
 * Verified by hand rather than with the `stripe` package: this needs one HMAC
 * and a timestamp comparison, and adding a dependency to a serverless bundle
 * for that is a poor trade.
 *
 * Setup: Stripe Dashboard → Developers → Webhooks → add endpoint
 *   https://app.floozy.ca/api/webhooks/stripe
 * subscribed to checkout.session.completed, checkout.session.async_payment_succeeded,
 * customer.subscription.updated and
 * customer.subscription.deleted. Then put its signing secret in Vercel as
 * STRIPE_WEBHOOK_SECRET.
 */

export const dynamic = "force-dynamic";

/**
 * How far out of step a timestamp may be. Stripe's own recommendation is five
 * minutes. It is what stops a captured request being replayed later — the
 * signature stays valid forever, the timestamp does not.
 */
const TOLERANCE_SECONDS = 300;

/** Price ids are not hardcoded; the plan is read from the product nickname. */
const PLAN_BY_INTERVAL: Record<string, string> = { week: "weekly", month: "monthly" };

interface StripeEvent {
  type?: string;
  data?: { object?: Record<string, unknown> };
}

/**
 * Constant-time compare. `===` on a signature leaks how many leading bytes
 * were right through timing, which is enough to forge one given patience.
 */
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function verify(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;

  // t=1234567890,v1=abc...,v1=def...  — more than one v1 during key rotation.
  const parts = header.split(",").map((p) => p.trim());
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2);
  const signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));

  if (!timestamp || !signatures.length) return false;

  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");

  return signatures.some((candidate) => safeEqual(candidate, expected));
}

/**
 * When the current period ends, from whichever shape the event carries.
 *
 * Stripe moved `current_period_end` off the subscription and onto its items;
 * older API versions still answer with it on the root. Reading only the root
 * wrote null on every event, and null is the one value that breaks renewals:
 * `ensurePlanCredits` puts the period end in the transaction's reason string,
 * so with it missing the reason never changes, the grant looks like one that
 * already happened, and the customer is never topped up again.
 */
function periodEndOf(subscription: Record<string, unknown>): string | null {
  const root = subscription.current_period_end;
  const items = (subscription.items as { data?: Array<Record<string, unknown>> } | undefined)?.data;
  const item = items?.[0]?.current_period_end;
  const seconds = typeof root === "number" ? root : typeof item === "number" ? item : null;
  return seconds ? new Date(seconds * 1000).toISOString() : null;
}

/**
 * Asks Stripe what a subscription currently says.
 *
 * Stripe does not order its events, so `customer.subscription.created` — the
 * only one carrying the billing interval — can arrive before the checkout that
 * tells us whose it is. That event then matched no row and was logged and
 * dropped, leaving a paying customer on a row with no plan, which
 * `ensurePlanCredits` refuses to grant against: they had paid and would wait
 * until Stripe next touched the subscription, which for a new signup is when
 * the trial ends. Reading it back at link time closes that window.
 *
 * Returns null without a key, or on any failure: the row is still written, and
 * the next subscription event fills it in as before.
 */
async function fetchSubscription(id: string): Promise<Record<string, unknown> | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`${stripeApiBase()}/subscriptions/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error(`[stripe] could not read subscription ${id}: ${res.status}`);
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch (error) {
    console.error(`[stripe] could not read subscription ${id}: ${error instanceof Error ? error.message : "unknown"}`);
    return null;
  }
}

/** Reads the billing interval off whichever shape the event carries. */
function planFrom(subscription: Record<string, unknown>): string | null {
  const items = (subscription.items as { data?: Array<Record<string, unknown>> } | undefined)?.data;
  const price = items?.[0]?.price as { recurring?: { interval?: string } } | undefined;
  const interval = price?.recurring?.interval;
  return interval ? (PLAN_BY_INTERVAL[interval] ?? null) : null;
}

export async function POST(request: Request) {
  // @public-route — Stripe posts here from its own servers, so there is no
  // session to check. The HMAC signature below is the authentication, and it
  // runs before anything is parsed or written.
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    // Loud, because the failure mode is silent otherwise: Stripe keeps
    // delivering, we keep 500ing, and nobody's plan is ever written.
    console.error("[stripe] STRIPE_WEBHOOK_SECRET is not set — refusing to process events");
    return NextResponse.json({ error: "Webhook not configured." }, { status: 500 });
  }

  // The raw text, not the parsed body. The signature covers the exact bytes
  // Stripe sent, so re-serialising a parsed object breaks verification over
  // key ordering and whitespace.
  const raw = await request.text();

  if (!verify(raw, request.headers.get("stripe-signature"), secret)) {
    console.warn("[stripe] rejected an event with a bad or stale signature");
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(raw) as StripeEvent;
  } catch {
    return NextResponse.json({ error: "Malformed event." }, { status: 400 });
  }

  const object = event.data?.object ?? {};
  const admin = createAdminClient();

  try {
    if (event.type === "checkout.session.completed" ||
        (event.type === "checkout.session.async_payment_succeeded" && object.mode === "payment")) {
      // The one moment the Supabase user id is present. Every later event
      // arrives with Stripe ids only, which is why the row is created here.
      const userId = object.client_reference_id as string | null;

      // A credit pack, not a plan. Sold by /api/credits/checkout in payment
      // mode with the quantity in metadata; it must never touch
      // `subscriptions`. Idempotent on the session id — Stripe retries, and
      // a retried grant would be free credits.
      if (object.mode === "payment") {
        const sessionId = String(object.id ?? "");
        const credits = Number((object.metadata as { credits?: string } | undefined)?.credits);
        if (!userId || !sessionId || !Number.isInteger(credits) || credits <= 0) {
          console.error(`[stripe] credit pack session ${sessionId} is missing a user or a quantity`);
          return NextResponse.json({ received: true, linked: false });
        }
        if (object.payment_status !== "paid") {
          // Async payment methods complete later; that arrives as its own
          // event. Granting now would credit a payment that may never land.
          return NextResponse.json({ received: true, pending: true });
        }
        const { data: existing } = await admin
          .from("credit_transactions")
          .select("id")
          .eq("user_id", userId)
          .eq("reason", "top_up_purchase")
          .contains("metadata", { session_id: sessionId })
          .limit(1);
        if (existing && existing.length > 0) {
          return NextResponse.json({ received: true, duplicate: true });
        }
        try {
          await grantCredits(admin, userId, credits, "top_up_purchase", {
            session_id: sessionId,
            amount_total: object.amount_total ?? null,
            currency: object.currency ?? null,
          });
        } catch (error) {
          // Migration 0018 makes one session grantable once, which is what
          // stops two simultaneous deliveries of the same event both paying
          // out. Losing that race means the credits are already there, so it is
          // a success — answering 500 would have Stripe retry it for a day.
          const message = error instanceof Error ? error.message : "";
          if (/duplicate key/i.test(message)) {
            console.log(`[stripe] session ${sessionId} was already credited`);
            return NextResponse.json({ received: true, duplicate: true });
          }
          throw error;
        }
        console.log(`[stripe] granted ${credits} credits to user ${userId} for session ${sessionId}`);
        return NextResponse.json({ received: true, credited: credits });
      }

      if (!userId) {
        // Someone reached a payment link directly rather than through
        // /api/checkout. The payment is real but unattributable, so say so
        // loudly — this is a customer who paid and will not get access.
        console.error(
          `[stripe] checkout completed with no client_reference_id — session ${String(object.id)} cannot be linked to an account`
        );
        return NextResponse.json({ received: true, linked: false });
      }

      const subscriptionId = (object.subscription as string) ?? null;

      // Read back what the subscription says, so the plan and the period end
      // land with the link rather than waiting for an event that may already
      // have arrived and been dropped. See fetchSubscription.
      const live = subscriptionId ? await fetchSubscription(subscriptionId) : null;

      // Existing payment links can run without an API key. Preserve their
      // signed checkout linkage, but never use that fallback to trigger W5.
      const legacyLink = !process.env.STRIPE_SECRET_KEY?.trim() && object.payment_link &&
        (object.payment_status === "paid" || object.payment_status === "no_payment_required");
      if (!subscriptionId || (!live?.status && !legacyLink)) {
        // Stripe retries delivery. Never grant access based on a missing status.
        return NextResponse.json({ error: "Subscription not verified" }, { status: 503 });
      }
      const { error: linkError } = await admin.from("subscriptions").upsert(
        {
          user_id: userId,
          stripe_customer_id: (object.customer as string) ?? null,
          stripe_subscription_id: subscriptionId,
          status: (live?.status as string) ?? (object.payment_status === "paid" ? "active" : "trialing"),
          ...(live ? { plan: planFrom(live), current_period_end: periodEndOf(live) } : {}),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (linkError) throw new Error("Cannot save the verified subscription");
      // W5 starts only for a new seven-day trial. No countdown for credit packs,
      // immediately paid plans, legacy short payment links or returning customers.
      if (live && ghlConfig() && isFullTrial(live)) {
        const { data, error } = await admin.auth.admin.getUserById(userId);
        if (error || !data.user) throw new Error("Could not load trial owner");
        if (data.user.app_metadata?.oa_trial_synced !== subscriptionId) {
          const result = await pushSignupToGhl(data.user);
          if (result && !result.ok) throw new Error("Trial sync pending retry");
          if (result?.ok) {
            const { error } = await admin.auth.admin.updateUserById(userId, {
              app_metadata: { oa_trial_synced: subscriptionId },
            });
            if (error) throw new Error("Trial sync marker pending retry");
          }
        }
      }
      console.log(
        `[stripe] linked subscription for user ${userId}${live ? ` (${planFrom(live) ?? "plan unknown"})` : " — plan pending"}`
      );
      return NextResponse.json({ received: true, linked: true });
    }

    if (
      // created matters as much as updated, and was missing. It is the first
      // event that carries the billing interval — checkout.session.completed
      // does not — and the plan is what decides how many credits the customer
      // is owed. Without it the plan stayed null until Stripe next touched the
      // subscription, which for a new signup is when the trial ends: they
      // would have paid, and waited three days for the credits they bought.
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      // Keyed by Stripe's id, because this event never carries ours.
      const subscriptionId = object.id as string | undefined;
      if (!subscriptionId) return NextResponse.json({ received: true });

      const fields = {
        status:
          event.type === "customer.subscription.deleted"
            ? "canceled"
            : ((object.status as string) ?? "unknown"),
        plan: planFrom(object),
        current_period_end: periodEndOf(object),
        updated_at: new Date().toISOString(),
      };

      let { count } = await admin
        .from("subscriptions")
        .update(fields, { count: "exact" })
        .eq("stripe_subscription_id", subscriptionId);

      // Second chance on the customer id. A row linked by checkout before
      // Stripe issued this subscription id — or relinked by hand — carries the
      // customer but not this id, and matching on one column only meant the
      // plan never landed on it.
      if (!count && typeof object.customer === "string") {
        ({ count } = await admin
          .from("subscriptions")
          .update({ ...fields, stripe_subscription_id: subscriptionId }, { count: "exact" })
          .eq("stripe_customer_id", object.customer));
      }

      // Nothing matched. Stripe does not guarantee the order of these against
      // checkout.session.completed, which is the only event carrying our user
      // id — so this is a real payment we cannot yet attribute. Logged rather
      // than swallowed: the customer's credits are reconciled from this table
      // on their next page view, so a row that never gets written is the one
      // failure that leaves somebody paying for nothing.
      if (!count) {
        console.error(
          `[stripe] ${event.type} for subscription ${subscriptionId} matched no row — checkout may not have linked it yet`
        );
      }

      return NextResponse.json({ received: true, matched: count ?? 0 });
    }

    // Everything else is acknowledged and ignored. Returning non-2xx would
    // make Stripe retry an event we were never going to act on.
    return NextResponse.json({ received: true, ignored: event.type ?? "unknown" });
  } catch (error) {
    // 500 so Stripe retries — a database blip should not silently cost someone
    // the access they paid for.
    console.error(
      `[stripe] failed handling ${event.type ?? "event"}:`,
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ error: "Handler failed." }, { status: 500 });
  }
}
