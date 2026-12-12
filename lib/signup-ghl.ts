/**
 * A new account goes into GoHighLevel too, tagged oa-signup.
 *
 * Called from the app layout at the one moment a trial starts: the first
 * authenticated page load, when ensureTrialCredits grants the welcome credits
 * (lib/credits.ts). That is once per account, after the email is confirmed,
 * and it covers password, magic-link and Google sign-ups alike. Run inside
 * `after()`, so the page never waits on GHL.
 *
 * Accounts that existed before this, or whose push failed: scripts/ghl-backfill.ts.
 */
import { pushToGhl, signupPerson, type GhlResult } from "./ghl";
import { createAdminClient } from "./supabase/admin";

export interface SignupUser {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export function signupName(user: SignupUser): string | null {
  const m = user.user_metadata ?? {};
  const name = [m.full_name, m.name].find((v) => typeof v === "string" && v.trim());
  return typeof name === "string" ? name.trim().slice(0, 120) : null;
}

export async function pushSignupToGhl(user: SignupUser): Promise<GhlResult | null> {
  if (!user.email) return null;
  const result = await pushToGhl(signupPerson({ email: user.email, name: signupName(user) }));
  if (!result.ok && result.reason !== "not-configured") {
    console.error(`[ghl] sign-up push failed (${result.reason}); scripts/ghl-backfill.ts will retry`);
  }
  // Link a waitlist row to the account it became. Best effort: 0026 may not
  // be applied yet.
  try {
    await createAdminClient()
      .from("waitlist_signups")
      .update({ user_id: user.id })
      .eq("email", user.email.trim().toLowerCase())
      .is("user_id", null);
  } catch {
    /* not migrated yet */
  }
  return result;
}
