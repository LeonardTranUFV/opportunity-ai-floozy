/**
 * Save one /start sign-up: Supabase first, then GoHighLevel.
 *
 * Either one succeeding is enough to tell the person "you're in": the row
 * without GHL is sent later by scripts/ghl-backfill.ts --waitlist, and GHL
 * without the row (migration 0026 not applied yet) is still a person Leo and
 * Mark can answer. Only both failing is an error.
 */
import { pushToGhl, type GhlConfig, type GhlResult } from "./ghl";
import {
  CONSENT_EMAIL_TEXT,
  CONSENT_SMS_TEXT,
  CONSENT_VERSION,
  isTestSignup,
  waitlistPerson,
  type WaitlistInput,
} from "./waitlist";

/** The slice of the Supabase client this needs, so the checks can pass a fake. */
export interface WaitlistDb {
  from(table: "waitlist_signups"): {
    upsert(
      row: Record<string, unknown>,
      opts: { onConflict: string }
    ): { select(cols: string): { single(): PromiseLike<{ data: { id: string } | null; error: { message: string } | null }> } };
    update(row: Record<string, unknown>): { eq(col: string, value: string): PromiseLike<{ error: { message: string } | null }> };
  };
}

export function waitlistRow(input: WaitlistInput, at: Date) {
  const iso = at.toISOString();
  return {
    email: input.email,
    phone: input.phone,
    name: input.name,
    trade: input.trade,
    area: input.area,
    source: input.source,
    utm: input.utm,
    landing_page: input.landing,
    referrer: input.referrer,
    email_consent_at: input.emailConsent ? iso : null,
    email_consent_text: input.emailConsent ? CONSENT_EMAIL_TEXT : null,
    sms_consent_at: input.smsConsent ? iso : null,
    sms_consent_text: input.smsConsent ? CONSENT_SMS_TEXT : null,
    consent_version: CONSENT_VERSION,
    is_test: isTestSignup(input),
    updated_at: iso,
  };
}

export interface SaveOutcome {
  saved: boolean;
  ghl: GhlResult;
  dbError?: string;
}

export async function saveWaitlistSignup(
  input: WaitlistInput,
  deps: { db: WaitlistDb; ghlConfig?: GhlConfig | null; fetch?: typeof fetch; now?: Date }
): Promise<SaveOutcome> {
  const at = deps.now ?? new Date();

  let rowId: string | null = null;
  let dbError: string | undefined;
  try {
    const { data, error } = await deps.db
      .from("waitlist_signups")
      .upsert(waitlistRow(input, at), { onConflict: "email" })
      .select("id")
      .single();
    if (error) dbError = error.message;
    else rowId = data?.id ?? null;
  } catch (err) {
    dbError = err instanceof Error ? err.message : String(err);
  }
  if (dbError) console.error(`[waitlist] save failed: ${dbError}`);

  const ghl = await pushToGhl(waitlistPerson(input, at), { config: deps.ghlConfig, fetch: deps.fetch });

  if (rowId) {
    const patch = ghl.ok
      ? { ghl_contact_id: ghl.contactId, ghl_synced_at: new Date().toISOString(), ghl_error: null }
      : { ghl_error: ghl.reason + (ghl.status ? ` ${ghl.status}` : "") };
    try {
      const { error } = await deps.db.from("waitlist_signups").update(patch).eq("id", rowId);
      if (error) console.error(`[waitlist] could not record the GHL result: ${error.message}`);
    } catch {
      /* the person is saved either way */
    }
  }

  return { saved: !!rowId, ghl, ...(dbError && { dbError }) };
}
