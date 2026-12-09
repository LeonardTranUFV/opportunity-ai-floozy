import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdmin } from "@/lib/admin";
import { readJsonBody, validationErrorResponse } from "@/lib/validate";
import {
  commitDistribution,
  placeLabel,
  prepareDistribution,
  tradeLabel,
  type PoolLeadFull,
} from "@/lib/lead-distribution";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const DAY_MS = 86_400_000;

function leadView(l: PoolLeadFull, now: number) {
  return {
    id: l.id,
    score: l.score,
    trade: tradeLabel(l.trade),
    place: placeLabel(l),
    summary: (l.summary || l.text).slice(0, 160),
    ageDays: Math.max(0, Math.floor((now - l.seenAt) / DAY_MS)),
    hasLink: !!l.postUrl,
    hasPhone: !!l.phone,
    source: l.groupName ?? l.source.platform ?? null,
    holders: l.heldBy.length,
  };
}

/**
 * Admin lead distribution (docs/lead-distribution-plan.md).
 *   { action: "preview", filters, settings, clientIds }  -> who would get what, nothing written
 *   { action: "confirm", ... same }                      -> recomputes and writes one batch
 * Undo is /api/admin/distribute/undo.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
  // Re-checked on every request against the caller's own session.
  if (!(await isAdmin(supabase, user.id))) {
    return NextResponse.json({ success: false, error: "Not authorized" }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    return validationErrorResponse(err) ?? NextResponse.json({ success: false, error: "Bad request" }, { status: 400 });
  }
  const action = body.action === "confirm" ? "confirm" : "preview";
  const asRecord = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

  const admin = createAdminClient();
  const now = Date.now();
  try {
    const prepared = await prepareDistribution(
      admin,
      { filters: asRecord(body.filters), settings: asRecord(body.settings), clientIds: body.clientIds === "all" ? undefined : body.clientIds },
      now
    );
    const byLead = new Map(prepared.matching.map((l) => [l.id, l]));
    const plan = {
      perClient: prepared.plan.perClient,
      leadsUsed: prepared.plan.leadsUsed,
      total: prepared.plan.assignments.length,
      assignments: prepared.plan.assignments.map((a) => ({
        ...a,
        lead: byLead.has(a.leadId) ? leadView(byLead.get(a.leadId)!, now) : null,
      })),
    };

    if (action === "preview") {
      return NextResponse.json({
        success: true,
        filters: prepared.filters,
        settings: prepared.settings,
        matchingCount: prepared.matching.length,
        matching: prepared.matching.slice(0, 60).map((l) => leadView(l, now)),
        chosen: prepared.chosen.map((c) => c.userId),
        plan,
      });
    }

    if (prepared.plan.assignments.length === 0) {
      return NextResponse.json({ success: false, error: "Nothing to hand out with these settings." }, { status: 400 });
    }
    const result = await commitDistribution(admin, {
      plan: prepared.plan,
      leads: prepared.matching,
      filters: prepared.filters,
      settings: prepared.settings,
      admin: { id: user.id, email: user.email ?? null },
      now,
    });
    console.log(
      `[distribute] ${user.email ?? user.id} batch ${result.distributionId}: ${result.delivered} delivered, ${result.scheduled} scheduled, ${result.skipped} skipped`
    );
    return NextResponse.json({ success: true, ...result, plan });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Distribution failed" },
      { status: 500 }
    );
  }
}
