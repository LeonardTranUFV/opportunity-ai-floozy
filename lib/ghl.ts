/**
 * GoHighLevel: put a person into the chat Leo and Mark answer.
 *
 * One helper for every way someone reaches us: the /start waitlist, an app
 * sign-up, and the backfill script for accounts that existed before this.
 * It upserts the contact (GHL matches on email or phone, so a second form
 * fill updates the same person), adds the tags the follow-up workflows key
 * on, writes the consent answers as custom fields, and leaves a note with the
 * exact consent wording and where they came from.
 *
 * ── The tag contract (the GHL follow-up workflows depend on these names) ──
 *   oa-waitlist          filled the /start form
 *   oa-signup            created an account in the app
 *   oa-trade-<trade>     roofing, hvac, plumbing ... (see tradeTag)
 *   src-<source>         ?src= or utm_source on the link they came from, else "direct"
 *   oa-test              a test contact; delete it
 * Consent is NOT a tag: it is the custom fields oa_email_consent / oa_sms_consent
 * ("yes" / "no"), oa_consent_at, plus the note. Without an SMS "yes" the
 * contact is also set to SMS do-not-disturb, so no workflow can text them.
 *
 * ── Settings (Vercel env, never printed) ──
 *   GHL_API_KEY       private integration token of the Opportunity AI sub-account
 *   GHL_LOCATION_ID   that sub-account's location id
 *   GHL_API_BASE      optional, only for local tests against a fake endpoint
 * With either of the first two missing, nothing is sent and the caller is told
 * "not configured"; the waitlist row is still saved in Supabase.
 */

export const GHL_DEFAULT_BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";

export interface GhlConfig {
  token: string;
  locationId: string;
  base: string;
}

export function ghlConfig(env: NodeJS.ProcessEnv = process.env): GhlConfig | null {
  const token = (env.GHL_API_KEY || "").trim();
  const locationId = (env.GHL_LOCATION_ID || "").trim();
  if (!token || !locationId) return null;
  const base = (env.GHL_API_BASE || GHL_DEFAULT_BASE).trim().replace(/\/+$/, "");
  return { token, locationId, base };
}

/** Lowercase a-z 0-9 and single dashes, max `max` chars. "" if nothing is left. */
export function slug(value: unknown, max = 40): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

export function tradeTag(trade: string): string {
  return `oa-trade-${slug(trade, 30) || "other"}`;
}

export function sourceTag(source: string | null | undefined): string {
  return `src-${slug(source, 40) || "direct"}`;
}

/**
 * Which link someone came from. `?src=` wins (the short form used on each
 * video and platform, e.g. tiktok-john-roofer), then utm_source.
 */
export function pickSource(params: { src?: unknown; utm_source?: unknown }): string {
  return slug(params.src, 40) || slug(params.utm_source, 40) || "direct";
}

/** North American numbers to E.164. Anything else that already has a + is kept. */
export function toE164(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+") && digits.length >= 9 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return "";
}

export interface GhlPerson {
  email: string;
  phone?: string | null;
  name?: string | null;
  city?: string | null;
  tags: string[];
  /** Custom field key (without the "contact." prefix) to value. */
  fields?: Record<string, string>;
  /** true = SMS allowed, false = set SMS do-not-disturb, undefined = leave as is. */
  smsAllowed?: boolean;
  source: string;
  note?: string;
}

export type GhlResult =
  | { ok: true; contactId: string; created: boolean }
  | { ok: false; reason: "not-configured" | "refused" | "network"; status?: number };

type Fetch = typeof fetch;

/**
 * Upsert one contact, then add the note. Never throws. Error bodies are
 * logged (trimmed), not returned: they name the sub-account's fields.
 */
export async function pushToGhl(
  person: GhlPerson,
  deps: { config?: GhlConfig | null; fetch?: Fetch } = {}
): Promise<GhlResult> {
  const cfg = deps.config === undefined ? ghlConfig() : deps.config;
  if (!cfg) return { ok: false, reason: "not-configured" };
  const doFetch = deps.fetch ?? fetch;

  const call = async (path: string, body: unknown) => {
    const res = await doFetch(cfg.base + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Version: VERSION,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text().catch(() => "");
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, ok: res.ok, json, text };
  };

  const [firstName, ...rest] = (person.name || "").trim().split(/\s+/).filter(Boolean);
  const phone = toE164(person.phone);
  const base = {
    locationId: cfg.locationId,
    email: person.email,
    ...(phone && { phone }),
    ...(firstName && { firstName }),
    ...(rest.length && { lastName: rest.join(" ") }),
    ...(person.city && { city: person.city }),
    source: person.source,
    tags: [...new Set(person.tags)],
  };
  const full = {
    ...base,
    ...(person.fields && {
      customFields: Object.entries(person.fields).map(([key, value]) => ({
        key: `contact.${key}`,
        field_value: value,
      })),
    }),
    ...(person.smsAllowed !== undefined && {
      dndSettings: {
        SMS: person.smsAllowed
          ? { status: "inactive" }
          : { status: "active", message: "No SMS consent on the Opportunity AI form" },
      },
    }),
  };

  try {
    let up = await call("/contacts/upsert", full);
    // The extras (custom fields, DND) are the parts a sub-account can reject
    // when a field is missing. The contact and its tags matter most: retry bare.
    const hasExtras = "customFields" in full || "dndSettings" in full;
    if (!up.ok && (up.status === 400 || up.status === 422) && hasExtras) {
      console.error(`[ghl] upsert with extras refused ${up.status}: ${up.text.slice(0, 200)}`);
      up = await call("/contacts/upsert", base);
    }
    if (!up.ok) {
      console.error(`[ghl] upsert refused ${up.status}: ${up.text.slice(0, 200)}`);
      return { ok: false, reason: "refused", status: up.status };
    }
    const contact = (up.json?.contact ?? {}) as { id?: string };
    if (!contact.id) {
      console.error("[ghl] upsert answered without a contact id");
      return { ok: false, reason: "refused", status: up.status };
    }
    if (person.note) {
      const note = await call(`/contacts/${encodeURIComponent(contact.id)}/notes`, { body: person.note });
      if (!note.ok) console.error(`[ghl] note refused ${note.status}`);
    }
    return { ok: true, contactId: contact.id, created: up.json?.new === true };
  } catch (err) {
    console.error(`[ghl] request failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, reason: "network" };
  }
}

/** Leo's test and demo aliases (name+oatest@, name+oademo@): tagged oa-test, never followed up. */
export function isTestEmail(email: string): boolean {
  return /\+oa-?(test|demo)[^@]*@/i.test(email);
}

/** An app account, for the sign-up push and the backfill. */
export function signupPerson(user: { email: string; name?: string | null }): GhlPerson {
  return {
    email: user.email.trim().toLowerCase(),
    name: user.name ?? null,
    tags: ["oa-signup", ...(isTestEmail(user.email) ? ["oa-test"] : [])],
    source: "Opportunity AI app sign-up",
    note: "Created an Opportunity AI account (7-day free trial started at first sign-in).",
  };
}
