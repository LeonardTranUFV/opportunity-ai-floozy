// Keep delivery limits in sync with 0027_pilot_leads.sql. A top-up buys
// credits for more drafts and tools, never extra delivery slots.
export const LEAD_COST = 5
export const DRAFT_COST = 1
export const PILOT = {
  weekly: { daily: 3, leads: 20, credits: 175 },
  monthly: { daily: 5, leads: 100, credits: 800 },
} as const
export type PilotPlan = keyof typeof PILOT

export function draftBudget(plan: PilotPlan, leads: number = PILOT[plan].leads) {
  return Math.floor((PILOT[plan].credits - leads * LEAD_COST) / DRAFT_COST)
}
