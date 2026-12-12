import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, tooManyRequests, LIMITS } from "@/lib/rate-limit";
import { parseWaitlist } from "@/lib/waitlist";
import { saveWaitlistSignup, type WaitlistDb } from "@/lib/waitlist-store";

/**
 * POST /api/waitlist: the /start form ("Your first 7 days are free").
 *
 * Saves the person to waitlist_signups and pushes them into GoHighLevel with
 * the oa-waitlist tags (lib/ghl.ts has the tag contract). Answers only
 * { ok: true } or an error message for the form: nothing about GHL, the row,
 * or anyone else reaches the browser.
 */

export const dynamic = "force-dynamic";

function callerIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(request: Request) {
  // @public-route — the waitlist is for people without an account. Guarded by
  // the strict per-IP limit below and a honeypot; writes only to
  // waitlist_signups (no read policies) and returns nothing but ok / a message.
  const rl = await rateLimit(`waitlist:${callerIp(request)}`, LIMITS.strict.limit, LIMITS.strict.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, "sign-ups");

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }

  // Honeypot: a field people never see. Bots fill it; pretend it worked.
  if (typeof body.website === "string" && body.website.trim()) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseWaitlist(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const outcome = await saveWaitlistSignup(parsed.input, {
    db: createAdminClient() as unknown as WaitlistDb,
  });

  if (!outcome.saved && !outcome.ghl.ok) {
    return NextResponse.json(
      { error: "We couldn't save that just now. Try again in a minute." },
      { status: 503 }
    );
  }
  return NextResponse.json({ ok: true });
}
