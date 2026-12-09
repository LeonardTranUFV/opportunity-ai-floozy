import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdmin } from "@/lib/admin";
import { readJsonBody, validationErrorResponse } from "@/lib/validate";
import { undoDistribution } from "@/lib/lead-distribution";

export const dynamic = "force-dynamic";

/** Takes one hand-out batch back. Copies a client already worked on are kept and counted. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
  if (!(await isAdmin(supabase, user.id))) {
    return NextResponse.json({ success: false, error: "Not authorized" }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    return validationErrorResponse(err) ?? NextResponse.json({ success: false, error: "Bad request" }, { status: 400 });
  }
  const id = typeof body.distributionId === "string" ? body.distributionId : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ success: false, error: "distributionId is required" }, { status: 400 });
  }
  try {
    const result = await undoDistribution(createAdminClient(), id, { id: user.id });
    console.log(`[distribute] ${user.email ?? user.id} undid batch ${id}: ${JSON.stringify(result)}`);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : "Undo failed" }, { status: 500 });
  }
}
