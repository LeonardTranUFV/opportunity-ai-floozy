import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSwitchedInto } from "@/lib/account-switch-server";
import { rateLimit, tooManyRequests, LIMITS } from "@/lib/rate-limit";
import { readJsonBody, ValidationError } from "@/lib/validate";
import { siteUrl } from "@/lib/site-url";
import { stripeApiReady } from "@/lib/card-trial";
import { createPortalSession, setCancelAtPeriodEnd } from "@/lib/stripe";

/**
 * Self-serve cancel, undo-cancel, and the Stripe portal for the card.
 *
 * Cancelling has to be as easy as signing up, so it is one button in Billing
 * rather than "reply to the email Stripe sent you". It cancels at the end of
 * the current period: during a trial that is the trial's last day, so nothing
 * is ever charged; on a paid plan they keep what they paid for until it ends.
 *
 * The subscription id is read from the caller's own row (RLS scopes it to
 * them), never taken from the request, so nobody can cancel someone else's.
 */
export const dynamic = "force-dynamic";

const ACTIONS = new Set(["cancel", "resume", "portal"]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  if (await isSwitchedInto(user.id)) {
    return NextResponse.json({ error: "Billing changes are blocked while you're in a client's account." }, { status: 403 });
  }

  if (!stripeApiReady()) {
    return NextResponse.json(
      { error: "Self-serve billing isn't switched on yet. Use the link in the email Stripe sent you, or contact us." },
      { status: 503 }
    );
  }

  const rl = await rateLimit(`billing-manage:${user.id}`, LIMITS.strict.limit, LIMITS.strict.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, "billing changes");

  let action: string;
  try {
    const body = await readJsonBody(request);
    action = typeof body.action === "string" ? body.action : "";
  } catch (error) {
    const message = error instanceof ValidationError ? error.message : "Malformed request.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  if (!ACTIONS.has(action)) return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  const { data: row } = await supabase
    .from("subscriptions")
    .select("stripe_customer_id, stripe_subscription_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (action === "portal") {
    const customer = row?.stripe_customer_id as string | null | undefined;
    if (!customer) return NextResponse.json({ error: "There's no card on file for this account yet." }, { status: 404 });
    const url = await createPortalSession(customer, `${siteUrl()}/billing`);
    if (!url) {
      return NextResponse.json(
        { error: "Card updates aren't available right now. Use the link in the email Stripe sent you." },
        { status: 502 }
      );
    }
    return NextResponse.json({ url });
  }

  const subscriptionId = row?.stripe_subscription_id as string | null | undefined;
  if (!subscriptionId) return NextResponse.json({ error: "There's no subscription on this account." }, { status: 404 });

  const live = await setCancelAtPeriodEnd(subscriptionId, action === "cancel");
  if (!live) {
    return NextResponse.json({ error: "Couldn't reach billing right now. Try again in a minute." }, { status: 502 });
  }
  console.log(`[billing] user ${user.id} ${action === "cancel" ? "cancelled" : "resumed"} subscription ${subscriptionId}`);
  return NextResponse.json({
    cancelAtPeriodEnd: live.cancelAtPeriodEnd,
    endsAt: (live.trialEnd && live.status === "trialing" ? live.trialEnd : live.periodEnd)?.toISOString() ?? null,
  });
}
