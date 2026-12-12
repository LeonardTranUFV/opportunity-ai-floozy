/**
 * The few Stripe calls the app makes, over the REST API with fetch.
 *
 * No `stripe` package, for the reason the webhook and the credit-pack route
 * give: a handful of form-encoded requests do not justify the dependency.
 * `fetchImpl` is injectable so npm run check can drive these against a fake
 * Stripe instead of the real one.
 *
 * Every function returns null / false on failure and logs Stripe's message for
 * the operator — never for the customer, since it names keys and parameters.
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface StripeDeps {
  key?: string;
  fetchImpl?: FetchLike;
}

/**
 * Stripe's API root. STRIPE_API_BASE points it at a fake Stripe for local
 * click-throughs, and is honoured only for a localhost address: a typo'd or
 * hostile value in a deployed environment must never receive the secret key.
 */
export function stripeApiBase(env: Record<string, string | undefined> = process.env): string {
  const override = env.STRIPE_API_BASE?.trim();
  if (override && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(override)) {
    return override.replace(/\/+$/, "");
  }
  return "https://api.stripe.com/v1";
}

async function call(
  method: "GET" | "POST",
  path: string,
  body: URLSearchParams | null,
  deps: StripeDeps = {},
  idempotencyKey?: string,
  apiVersion?: string
): Promise<Record<string, unknown> | null> {
  const key = deps.key ?? process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const doFetch: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
    if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    if (apiVersion) headers["Stripe-Version"] = apiVersion;
    const res = await doFetch(`${stripeApiBase()}${path}`, {
      method,
      headers,
      body: body ? body.toString() : undefined,
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const message = (json.error as { message?: string } | undefined)?.message ?? String(res.status);
      console.error(`[stripe] ${method} ${path.split("?")[0]} failed: ${message}`);
      return null;
    }
    return json;
  } catch (error) {
    console.error(`[stripe] ${method} ${path.split("?")[0]} failed: ${error instanceof Error ? error.message : "unknown"}`);
    return null;
  }
}

/** A null result means Stripe could not confirm trial eligibility. */
export async function emailHadSubscription(email: string, deps: StripeDeps = {}): Promise<boolean | null> {
  const query = new URLSearchParams({ email, limit: "100" });
  do {
    const customers = await call("GET", `/customers?${query}`, null, deps);
    if (!Array.isArray(customers?.data)) return null;
    for (const customer of customers.data) {
      if (typeof customer?.id !== "string") return null;
      query.set("starting_after", customer.id);
      const subs = await call(
        "GET",
        `/subscriptions?customer=${encodeURIComponent(customer.id)}&status=all&limit=1`,
        null,
        deps
      );
      if (!Array.isArray(subs?.data)) return null;
      if (subs.data.length > 0) return true;
    }
    if (!customers.has_more) return false;
    if (!customers.data.length) return null;
  } while (true);
}

/** Opens a Checkout Session and returns its URL. */
export async function createCheckoutSession(
  params: URLSearchParams,
  idempotencyKey: string,
  deps: StripeDeps = {}
): Promise<string | null> {
  const session = await call("POST", "/checkout/sessions", params, deps, idempotencyKey, "2026-11-18.endive");
  return typeof session?.url === "string" ? session.url : null;
}

export interface LiveSubscription {
  status: string;
  cancelAtPeriodEnd: boolean;
  /** When the trial ends, if it is trialing. */
  trialEnd: Date | null;
  /** When the current period ends (the next charge, or the end date once cancelled). */
  periodEnd: Date | null;
}

function toDate(seconds: unknown): Date | null {
  return typeof seconds === "number" ? new Date(seconds * 1000) : null;
}

export function readLiveSubscription(sub: Record<string, unknown>): LiveSubscription {
  const items = (sub.items as { data?: Array<Record<string, unknown>> } | undefined)?.data;
  return {
    status: String(sub.status ?? "unknown"),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true || typeof sub.cancel_at === "number",
    trialEnd: toDate(sub.trial_end),
    periodEnd: toDate(sub.current_period_end) ?? toDate(items?.[0]?.current_period_end),
  };
}

export async function getLiveSubscription(id: string, deps: StripeDeps = {}): Promise<LiveSubscription | null> {
  const sub = await call("GET", `/subscriptions/${encodeURIComponent(id)}`, null, deps);
  return sub ? readLiveSubscription(sub) : null;
}

/**
 * Cancel at the end of the current period (for a trial, the end of the trial,
 * so nothing is ever charged), or undo that. The customer keeps what they
 * have until then; Stripe sends customer.subscription.deleted when it ends,
 * and the webhook turns that into the free plan.
 */
export async function setCancelAtPeriodEnd(
  id: string,
  cancel: boolean,
  deps: StripeDeps = {}
): Promise<LiveSubscription | null> {
  const body = new URLSearchParams({ cancel_at_period_end: cancel ? "true" : "false" });
  const sub = await call("POST", `/subscriptions/${encodeURIComponent(id)}`, body, deps);
  return sub ? readLiveSubscription(sub) : null;
}

/**
 * A Stripe customer-portal link, for updating the card or reading invoices.
 * Needs the portal saved once in the Stripe dashboard; until then this returns
 * null and the page says so.
 */
export async function createPortalSession(
  customerId: string,
  returnUrl: string,
  deps: StripeDeps = {}
): Promise<string | null> {
  const body = new URLSearchParams({ customer: customerId, return_url: returnUrl });
  const session = await call("POST", "/billing_portal/sessions", body, deps);
  return typeof session?.url === "string" ? session.url : null;
}
