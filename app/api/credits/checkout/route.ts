import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPlan } from "@/lib/entitlement";
import { isPackSize, packQuote, packsEnabled, PACK_CURRENCY } from "@/lib/credit-packs";
import { rateLimit, tooManyRequests, LIMITS } from "@/lib/rate-limit";
import { stripeApiBase } from "@/lib/stripe";
import { siteUrl } from "@/lib/site-url";
import { isSwitchedInto } from "@/lib/account-switch-server";

/**
 * Sells a credit pack: opens a one-off Stripe Checkout for N credits.
 *
 * Plans go through payment links (see /api/checkout); packs cannot, because a
 * pack's price depends on the customer's plan and its quantity is theirs to
 * choose, and a payment link fixes both. So this creates a Checkout Session
 * directly, with the price built inline — no product or price has to exist in
 * the Stripe dashboard, and changing a pack rate is one constant in
 * lib/credit-packs.ts.
 *
 * Talks to Stripe over its REST API with fetch rather than the `stripe`
 * package, for the same reason the webhook verifies its own signature: one
 * form-encoded POST does not justify a dependency in a serverless bundle.
 *
 * What the session carries, and why:
 *   client_reference_id — the Supabase user id, the join key the webhook
 *     needs to know whose balance to credit.
 *   metadata.credits    — the quantity, so the webhook grants exactly what
 *     was paid for without re-deriving it from the amount.
 *   mode=payment        — one-off. The webhook branches on this so a pack
 *     never writes a subscription row.
 *
 * The secret key is the switch. Without it there is nothing to call, so the
 * plan page says packs aren't on yet and this route answers 503 — never a
 * crash, and never a button that leads nowhere.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!packsEnabled() || !key) {
    return NextResponse.json(
      { error: "Online top-ups are unavailable. Contact Floozy for help with a credit pack." },
      { status: 503 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in again to buy credits." }, { status: 401 });
  }

  if (await isSwitchedInto(user.id)) {
    return NextResponse.json({ error: "Payments are blocked while you're in a client's account." }, { status: 403 });
  }

  const rl = await rateLimit(`credits-checkout:${user.id}`, LIMITS.strict.limit, LIMITS.strict.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, "checkouts");

  let credits: unknown;
  let expectedTotalCents: unknown;
  try {
    ({ credits, expectedTotalCents } = await request.json());
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }
  if (!isPackSize(credits)) {
    return NextResponse.json({ error: "Pick one of the offered pack sizes." }, { status: 400 });
  }

  const plan = await getPlan(supabase, user.id);
  const quote = packQuote(plan, credits);

  // The browser can veto a changed price, but only the server sets it.
  if (expectedTotalCents !== undefined && expectedTotalCents !== quote.totalCents) {
    return NextResponse.json(
      { error: "Your pack price has changed. Refresh this page to see the new total." },
      { status: 409 }
    );
  }

  // Stripe's API is form-encoded, with bracket notation for nested fields.
  const params = new URLSearchParams();
  params.set("mode", "payment");
  // The pack webhook only grants paid checkout.session.completed events.
  // Keep delayed methods off until it also handles async_payment_succeeded.
  params.set("allowed_payment_method_types[0]", "card");
  params.set("integration_identifier", "opportunity_credit_packs_acielztu");
  params.set("client_reference_id", user.id);
  if (user.email) params.set("customer_email", user.email);
  params.set("metadata[credits]", String(quote.credits));
  params.set("metadata[user_id]", user.id);
  params.set("metadata[plan]", plan);
  params.set("line_items[0][quantity]", String(quote.credits));
  params.set("line_items[0][price_data][currency]", PACK_CURRENCY);
  params.set("line_items[0][price_data][unit_amount]", String(quote.centsPerCredit));
  params.set("line_items[0][price_data][product_data][name]", "Opportunity AI credits");
  params.set(
    "line_items[0][price_data][product_data][description]",
    `${quote.credits} credits — scans, drafts and group discovery. Added to your account as soon as payment clears.`
  );
  params.set("success_url", `${siteUrl()}/billing?purchased=${quote.credits}`);
  params.set("cancel_url", `${siteUrl()}/billing`);

  try {
    const res = await fetch(`${stripeApiBase()}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Stripe-Version": "2026-11-18.endive",
        "Content-Type": "application/x-www-form-urlencoded",
        // Retries within the same minute share a session for this quote.
        "Idempotency-Key": `pack:${user.id}:${plan}:${quote.credits}:${quote.totalCents}:${Math.floor(Date.now() / 60_000)}`,
      },
      body: params.toString(),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (res.ok) {
      const session = await res.json();
      if (typeof session?.url === "string" && session.url.startsWith("https://checkout.stripe.com/")) {
        return NextResponse.json({ url: session.url });
      }
    }
    // Provider error bodies can include sensitive details.
    console.error("[stripe] Credit pack checkout failed", res.status);
  } catch {
    console.error("[stripe] Credit pack checkout unavailable or invalid response");
  }
  return NextResponse.json(
    { error: "Couldn't open Stripe Checkout. Try again in a minute." },
    { status: 502 }
  );
}
