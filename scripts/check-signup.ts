import assert from "node:assert/strict"
import { pushToGhl, signupPerson } from "../lib/ghl"
import { SIGNUP_SMS_TEXT, signupDestination, signupPhone, signupSource } from "../lib/signup-details"
import { accountPerson, pushSignupToGhl } from "../lib/signup-ghl"

async function checkSignup() {
  assert.equal(signupDestination(true, false, "//outside"), "/billing?trial=start")
  assert.equal(signupDestination(false, true, "/\\outside"), "/billing")
  assert.equal(signupDestination(false, false, "/api/checkout?plan=weekly"), "/api/checkout?plan=weekly")
  assert.equal(signupSource(["instagram"]), "direct")
  assert.equal(signupSource("facebook"), "facebook")
  assert.equal(signupPhone("abc1234567890"), "")
  const metadata = {
    oa_funnel: "start", oa_source: "instagram", oa_phone: "(604) 555-0123",
    oa_sms_consent: false, oa_sms_text: SIGNUP_SMS_TEXT, email: "other@example.test",
  }
  const user = { id: "1", email: "A@example.test", user_metadata: metadata }
  assert.equal(accountPerson(user), null)
  assert.equal(await pushSignupToGhl(user), null)
  const verified = { ...user, email_confirmed_at: "2026-12-12T00:00:00Z" }
  const account = accountPerson(verified)!
  assert.deepEqual(account.tags, ["oa-account", "src-instagram"])
  assert.equal(account.email, "a@example.test")
  assert.equal(account.smsAllowed, false)
  assert.equal(account.fields?.oa_sms_consent, "no")
  const calls: { url: string; method?: string; body: Record<string, unknown> }[] = []
  const fake: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) })
    return Response.json({ contact: { id: "c1" } }, { status: calls.length === 1 ? 422 : 200 })
  }
  const deps = { config: { token: "fake", base: "https://mock.test", locationId: "loc" }, fetch: fake }
  assert.ok((await pushToGhl(account, deps)).ok)
  for (const call of calls.slice(0, 2)) {
    assert.equal(call.body.phone, undefined)
    assert.deepEqual(call.body.dndSettings, { SMS: { status: "active", message: "No SMS consent on the Opportunity AI form" } })
  }
  assert.equal(calls[2].method, "PUT")
  assert.equal(calls[2].body.phone, "+16045550123")
  assert.equal(calls[3].url, "https://mock.test/contacts/c1/tags")
  assert.deepEqual(calls[3].body.tags, account.tags)
  metadata.oa_sms_consent = true
  const optedIn = accountPerson(verified)!
  assert.equal(optedIn.fields?.oa_sms_consent, "yes")
  assert.ok((await pushToGhl(optedIn, deps)).ok)
  assert.ok((await pushToGhl(signupPerson(user), deps)).ok)
  assert.ok(calls.slice(5).every(call => !call.body.dndSettings))
  assert.deepEqual(calls.at(-2)?.body.tags, ["oa-signup"])
  const { isFullTrial } = await import("../lib/confirmed-trial")
  const { ghlConfig } = await import("../lib/ghl")
  const trial = { status: "trialing", trial_start: 100, trial_end: 100 + 7 * 86400 }
  assert.ok(isFullTrial(trial, 101000))
  for (const change of [{ status: "active" }, { cancel_at_period_end: true }, { trial_end: 100 + 3 * 86400 }, { trial_end: null }]) {
    assert.equal(isFullTrial({ ...trial, ...change }, 101000), false)
  }
  assert.equal(isFullTrial(trial, 86401000 + 100000), false)
  assert.equal(ghlConfig({ NODE_ENV: "test", OA_GHL_LOCATION_ID: "oa", GHL_API_KEY: "other" }), null)
  assert.equal(ghlConfig({ NODE_ENV: "test", OA_GHL_LOCATION_ID: "oa", OA_GHL_API_KEY: "mock" })?.locationId, "oa")
  console.log("Signup checks passed")
}
void checkSignup()
