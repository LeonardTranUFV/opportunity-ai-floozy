import { isTestEmail, pushToGhl, signupPerson, sourceTag, type GhlPerson, type GhlResult } from "./ghl";
import { SIGNUP_SMS_TEXT, signupPhone, signupSource } from "./signup-details";
import { createAdminClient } from "./supabase/admin";

export interface SignupUser {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
}

export function signupName(user: SignupUser): string | null {
  const m = user.user_metadata ?? {};
  const name = [m.full_name, m.name].find((v) => typeof v === "string" && v.trim());
  return typeof name === "string" ? name.trim().slice(0, 120) : null;
}

// Only pass users returned by Supabase auth.getUser or admin.getUserById.
// Metadata supplies form answers only, never identity or permission to undo DND.
export function accountPerson(user: SignupUser): GhlPerson | null {
  if (!user.email?.trim() || !user.email_confirmed_at) return null;
  const email = user.email.trim().toLowerCase();
  const m = user.user_metadata;
  const social = m?.oa_funnel === "start";
  const source = signupSource(m?.oa_source);
  const phone = social ? signupPhone(m?.oa_phone) : "";
  const sms = !!phone && m?.oa_sms_consent === true && m.oa_sms_text === SIGNUP_SMS_TEXT;
  return {
    email,
    name: signupName(user),
    tags: ["oa-account", ...(social ? [sourceTag(source)] : []), ...(isTestEmail(email) ? ["oa-test"] : [])],
    source: "Opportunity AI app sign-up",
    ...(social && {
      phone,
      fields: { oa_sms_consent: sms ? "yes" : "no", oa_source: source, oa_consent_at: new Date().toISOString() },
      smsAllowed: sms ? undefined : false,
    }),
    note: social
      ? `Verified Opportunity AI account via ${source}. Recorded ${new Date().toISOString()}. SMS consent: ${sms ? SIGNUP_SMS_TEXT : "No"}`
      : "Verified Opportunity AI account.",
  };
}

/** Reserved for the successful Stripe trial webhook. */
export async function pushSignupToGhl(user: SignupUser): Promise<GhlResult | null> {
  if (!user.email?.trim() || !user.email_confirmed_at) return null;
  return pushToGhl(signupPerson({ email: user.email, name: signupName(user) }));
}

export async function pushAccountToGhl(user: SignupUser): Promise<GhlResult | null> {
  const person = accountPerson(user);
  if (!person) return null;
  const result = await pushToGhl(person);
  if (result.ok) {
    try {
      const { error } = await createAdminClient().auth.admin.updateUserById(user.id, {
        app_metadata: { oa_account_synced: true },
      });
      if (error) console.error("[ghl] account sync marker failed");
    } catch {
      console.error("[ghl] account sync marker unavailable");
    }
  }
  // Link a waitlist row to the account it became. Best effort: 0026 may not
  // be applied yet.
  try {
    await createAdminClient()
      .from("waitlist_signups")
      .update({ user_id: user.id })
      .eq("email", person.email)
      .is("user_id", null);
  } catch {
    /* not migrated yet */
  }
  return result;
}
