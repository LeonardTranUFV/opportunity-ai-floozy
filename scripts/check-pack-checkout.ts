// Run with npx tsx scripts/check-pack-checkout.ts. All network calls are stubbed.
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mock } from "node:test"
import headers from "next/headers"
import { sealOperatorPass } from "@/lib/account-switch"
import { POST } from "@/app/api/credits/checkout/route"

async function check() {
  const user = { id: "pack-buyer", email: "buyer@example.invalid" }
  const hosted = "https://checkout.stripe.com/c/pay/mock"
  let signedIn = true
  let switched = false
  let limited = false
  let plan = "monthly"
  let stripeResponse = () => Response.json({ url: hosted })
  const sessions: RequestInit[] = []

  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://packtest.supabase.invalid",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
    NEXT_PUBLIC_SITE_URL: "https://app.example.invalid",
    SESSION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    STRIPE_API_BASE: "",
  })
  const session = JSON.stringify({
    user, access_token: "fixture", refresh_token: "fixture",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  })
  const pass = sealOperatorPass({ operatorId: "operator", viewingId: user.id, expiresAt: Date.now() + 3600000 })
  mock.method(headers, "cookies", async () => ({
    getAll: () => signedIn ? [{ name: "sb-packtest-auth-token", value: session }] : [],
    get: () => switched ? { value: pass } : undefined,
    set: () => {},
  }))
  mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.href === "https://api.stripe.com/v1/checkout/sessions") {
      sessions.push(init!)
      return stripeResponse()
    }
    assert.equal(url.host, "packtest.supabase.invalid")
    if (url.pathname === "/auth/v1/user") return Response.json(user)
    if (url.pathname === "/rest/v1/rpc/bump_rate_limit") return Response.json(limited ? 1000 : 1)
    if (url.pathname === "/rest/v1/subscriptions") return Response.json([{ plan, status: "active" }])
    assert.fail("Unexpected request")
  })

  const post = (body: unknown) => POST(new Request("https://app.example.invalid/api/credits/checkout", {
    method: "POST",
    body: JSON.stringify(body),
  }))
  const selection = { credits: 500, expectedTotalCents: 9000 }
  assert.equal((await post(selection)).status, 503)
  process.env.STRIPE_SECRET_KEY = "fixture"
  assert.equal((await post(selection)).status, 503)
  process.env.STRIPE_WEBHOOK_SECRET = "fixture"
  signedIn = false
  assert.equal((await post(selection)).status, 401)
  signedIn = true
  switched = true
  assert.equal((await post(selection)).status, 403)
  switched = false
  limited = true
  assert.equal((await post(selection)).status, 429)
  limited = false
  for (const credits of [0, 123, 3000, "500", null]) {
    assert.equal((await post({ credits })).status, 400)
  }
  assert.equal((await post(null)).status, 400)
  assert.equal((await post({ ...selection, expectedTotalCents: 1 })).status, 409)
  assert.equal(sessions.length, 0)

  for (const [tier, cents] of [["monthly", 18], ["weekly", 20], ["trial", 25]] as const) {
    plan = tier
    const result = await post({ credits: 500, plan: "other", user_id: "other", expectedTotalCents: cents * 500 })
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), { url: hosted })
    const request = sessions.at(-1)!
    const params = new URLSearchParams(String(request.body))
    assert.equal(request.method, "POST")
    assert.ok(new Headers(request.headers).get("Idempotency-Key"))
    assert.equal(params.get("mode"), "payment")
    assert.equal(params.get("allowed_payment_method_types[0]"), "card")
    assert.equal(params.get("client_reference_id"), user.id)
    assert.equal(params.get("metadata[user_id]"), user.id)
    assert.equal(params.get("metadata[plan]"), tier)
    assert.equal(params.get("metadata[credits]"), "500")
    assert.equal(params.get("line_items[0][quantity]"), "500")
    assert.equal(params.get("line_items[0][price_data][currency]"), "cad")
    assert.equal(params.get("line_items[0][price_data][unit_amount]"), String(cents))
    assert.equal(params.get("success_url"), "https://app.example.invalid/billing?purchased=500")
    assert.equal(params.get("cancel_url"), "https://app.example.invalid/billing")
  }

  const errors = mock.method(console, "error", () => {})
  for (const respond of [
    () => Response.json({ url: "https://checkout.stripe.com.example.invalid/" }),
    () => Response.json({ error: { message: "private details" } }, { status: 400 }),
    () => new Response("bad gateway"),
    () => { throw new Error("private details") },
  ]) {
    stripeResponse = respond
    const result = await post({ credits: 100 })
    assert.equal(result.status, 502)
    assert.doesNotMatch(await result.text(), /private details/)
  }
  assert.doesNotMatch(JSON.stringify(errors.mock.calls.map(call => call.arguments)), /private details/)
  console.log("Pack checkout passed: guards, plan pricing, Stripe fields, redirects and failure handling.")
}

check().finally(() => mock.restoreAll())
