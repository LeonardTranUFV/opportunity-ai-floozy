/**
 * Which existing accounts the GHL backfill would send, and why the rest are
 * skipped. Pure, so scripts/check-logic.ts can pin it down.
 */
import { isTestEmail } from "./ghl";

export interface BackfillUser {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export interface BackfillPlan {
  accounts: number;
  noTrial: number;
  unconfirmed: number;
  operators: number;
  /** Included and tagged oa-test as well as oa-signup. */
  testAliases: number;
  send: BackfillUser[];
}

export function planSignupBackfill(
  users: BackfillUser[],
  trialUserIds: Set<string>,
  isOperator: (id: string, email: string | null | undefined) => boolean
): BackfillPlan {
  const plan: BackfillPlan = { accounts: users.length, noTrial: 0, unconfirmed: 0, operators: 0, testAliases: 0, send: [] };
  for (const u of users) {
    if (!trialUserIds.has(u.id)) plan.noTrial++;
    else if (!u.email || !u.email_confirmed_at) plan.unconfirmed++;
    else if (isOperator(u.id, u.email)) plan.operators++;
    else {
      if (isTestEmail(u.email)) plan.testAliases++;
      plan.send.push(u);
    }
  }
  return plan;
}
