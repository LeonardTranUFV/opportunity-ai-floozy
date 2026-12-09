/**
 * The "grab your spot" waitlist at /start: the page the ads link to.
 *
 * Shared by the page, its API route and the checks, so the consent wording a
 * person saw is, character for character, the wording stored with their row
 * and written into their GoHighLevel note.
 */
import { isTestEmail, pickSource, slug, sourceTag, tradeTag, type GhlPerson } from "./ghl";

/**
 * ── THE "UP TO 5 A DAY" SWITCH ────────────────────────────────────────────
 * Off by default: the 10 Dec 2026 check found new clients get no leads yet, so
 * no number may be promised. Once collection is proven, Leo sets one Vercel
 * env var and redeploys:  START_LEADS_PER_DAY=5
 * The page then shows LEADS_PER_DAY_LINE with that number. Unset or "0" = off.
 */
export function leadsPerDay(env: Record<string, string | undefined> = process.env): number | null {
  const n = Number.parseInt((env.START_LEADS_PER_DAY || "").trim(), 10);
  return Number.isFinite(n) && n > 0 && n <= 50 ? n : null;
}
export const LEADS_PER_DAY_LINE = (n: number) => `Up to ${n} new job requests a day for your trade and area.`;

/** Ids match lib/agent-templates.ts, so a waitlist trade maps onto a real agent later. */
export const WAITLIST_TRADES = [
  { id: "roofing", label: "Roofing" },
  { id: "hvac", label: "HVAC / heating & cooling" },
  { id: "general-contractor", label: "General contractor / renovations" },
  { id: "plumbing", label: "Plumbing" },
  { id: "electrical", label: "Electrical" },
  { id: "flooring", label: "Flooring" },
  { id: "landscaping", label: "Landscaping" },
  { id: "cleaning", label: "Cleaning" },
  { id: "moving", label: "Moving" },
  { id: "other", label: "Something else" },
] as const;

export const CONSENT_EMAIL_TEXT =
  "Email me updates and offers from Opportunity AI. I can unsubscribe at any time.";
export const CONSENT_SMS_TEXT =
  "Text me about my spot and offers from Opportunity AI at the mobile number above. " +
  "Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. " +
  "Consent is not a condition of signing up.";

/** Version of the wording above. Change it whenever the wording changes. */
export const CONSENT_VERSION = "2026-12-10";

export interface WaitlistInput {
  name: string;
  trade: string;
  area: string;
  email: string;
  phone: string;
  emailConsent: boolean;
  smsConsent: boolean;
  source: string;
  utm: Record<string, string>;
  landing: string | null;
  referrer: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** Validates a POST body. Returns the clean input, or the message to show. */
export function parseWaitlist(body: Record<string, unknown>): { ok: true; input: WaitlistInput } | { ok: false; error: string } {
  const name = clip(body.name, 120);
  const tradeRaw = clip(body.trade, 40);
  const trade = WAITLIST_TRADES.some((t) => t.id === tradeRaw) ? tradeRaw : "";
  const area = clip(body.area, 80);
  const email = clip(body.email, 200).toLowerCase();
  const phoneRaw = clip(body.phone, 32);
  const digits = phoneRaw.replace(/\D/g, "");

  if (!name) return { ok: false, error: "Add your name." };
  if (!trade) return { ok: false, error: "Pick your trade." };
  if (!area) return { ok: false, error: "Add the city or area you work in." };
  if (!EMAIL.test(email)) return { ok: false, error: "That email doesn't look right." };
  if (digits.length < 10 || digits.length > 15) return { ok: false, error: "Add a mobile number we can reach you on." };

  const utmIn = (body.utm && typeof body.utm === "object" ? body.utm : {}) as Record<string, unknown>;
  const utm: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = clip(utmIn[k], 120);
    if (v) utm[k] = v;
  }

  return {
    ok: true,
    input: {
      name,
      trade,
      area,
      email,
      phone: phoneRaw,
      // Only a literal true counts. A missing or "on" value is not consent.
      emailConsent: body.emailConsent === true,
      smsConsent: body.smsConsent === true,
      source: pickSource({ src: body.src, utm_source: utm.utm_source }),
      utm,
      landing: clip(body.landing, 300) || null,
      referrer: clip(body.referrer, 300) || null,
    },
  };
}

export function waitlistTags(input: Pick<WaitlistInput, "trade" | "source">, test = false): string[] {
  return ["oa-waitlist", tradeTag(input.trade), sourceTag(input.source), ...(test ? ["oa-test"] : [])];
}

/** A test sign-up: the name or email says so. Tagged oa-test, so workflows can skip it and Leo can delete it. */
export function isTestSignup(input: Pick<WaitlistInput, "name" | "email">): boolean {
  return /\boa[- ]?test\b/i.test(input.name) || isTestEmail(input.email);
}

export function waitlistPerson(input: WaitlistInput, at: Date): GhlPerson {
  const yes = (b: boolean) => (b ? "yes" : "no");
  const trade = WAITLIST_TRADES.find((t) => t.id === input.trade)?.label ?? input.trade;
  const lines = [
    "Opportunity AI waitlist (/start): first 7 days free.",
    `Trade: ${trade}`,
    `Area: ${input.area}`,
    `Source: ${input.source}`,
    ...Object.entries(input.utm).map(([k, v]) => `${k}: ${v}`),
    ...(input.landing ? [`Landing page: ${input.landing}`] : []),
    ...(input.referrer ? [`Came from: ${input.referrer}`] : []),
    "",
    `Consent recorded ${at.toISOString()} (wording ${CONSENT_VERSION}):`,
    `Email updates: ${yes(input.emailConsent)}${input.emailConsent ? ` - "${CONSENT_EMAIL_TEXT}"` : ""}`,
    `Text messages: ${yes(input.smsConsent)}${input.smsConsent ? ` - "${CONSENT_SMS_TEXT}"` : " - do not text"}`,
  ];
  return {
    email: input.email,
    phone: input.phone,
    name: input.name,
    city: input.area,
    tags: waitlistTags(input, isTestSignup(input)),
    fields: {
      oa_email_consent: yes(input.emailConsent),
      oa_sms_consent: yes(input.smsConsent),
      oa_consent_at: at.toISOString(),
      oa_trade: input.trade,
      oa_area: input.area,
      oa_source: input.source,
    },
    smsAllowed: input.smsConsent,
    source: `Opportunity AI /start (${slug(input.source, 40) || "direct"})`,
    note: lines.join("\n"),
  };
}
