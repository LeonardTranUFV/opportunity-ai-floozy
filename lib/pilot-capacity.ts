import { LEAD_COST } from "@/lib/pilot-plans";
import type { SupabaseClient } from "@supabase/supabase-js";
import { freeTrialBlocksSpending } from "@/lib/credits";
import { isAdmin } from "@/lib/privileges";

/** -1 keeps legacy batch billing. Only SQL can reserve and bill a paid lead. */
export async function pilotLeadRemaining(db: SupabaseClient, userId: string): Promise<number> {
  try {
    const { data, error } = await db.rpc("pilot_lead_remaining", { p_user_id: userId });
    if (!error && Number.isSafeInteger(data) && data >= -1) {
      if (data <= 0) return data;
      // The RPC returns slots. Never spend on a
      // subscriber who cannot afford the five-credit insert.
      const balance = await db.from("user_credits").select("balance").eq("user_id", userId).maybeSingle();
      const credits = balance.data?.balance;
      if (balance.error || !Number.isSafeInteger(credits) || credits < LEAD_COST) return 0;
      return Math.min(data, Math.floor(credits / LEAD_COST));
    }
  } catch {
    // During rollout, distinguish an old account from an unavailable paid limit.
  }
  try {
    if (await isAdmin(db, userId)) return -1;
    // getPlan falls back to free on errors, which could accidentally enable
    // legacy billing for a subscriber when the migration isn't available.
    const { data, error } = await db.from("subscriptions").select("status").eq("user_id", userId).maybeSingle();
    if (error) return 0;
    return !data || ["canceled", "unpaid", "incomplete_expired"].includes(data.status) ? -1 : 0;
  } catch {
    return 0;
  }
}

export async function canReceiveLead(db: SupabaseClient, userId: string): Promise<boolean> {
  const remaining = await pilotLeadRemaining(db, userId);
  return remaining > 0 || (remaining === -1 && !(await freeTrialBlocksSpending(db, userId)));
}
