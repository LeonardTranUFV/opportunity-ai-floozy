import Link from "next/link"
import { MapPin } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { isAdminIdentity } from "@/lib/privileges"

/**
 * "Set your trade and area": a client without both gets no leads from us
 * (the matcher and /admin/distribute both skip them), and nothing else told
 * them so. Hidden for admins and once both are set. Fails quiet: a lookup
 * error shows nothing rather than a wrong nudge.
 */
export async function SetupNudge() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || isAdminIdentity(user.id, user.email)) return null
  const [{ data: profile, error: pErr }, { count, error: aErr }] = await Promise.all([
    supabase.from("company_profiles").select("trades").eq("user_id", user.id).maybeSingle(),
    supabase.from("client_service_areas").select("area_id", { count: "exact", head: true }).eq("user_id", user.id),
  ])
  if (pErr || aErr) return null
  const hasTrade = ((profile?.trades as string[] | null) ?? []).length > 0
  const hasArea = (count ?? 0) > 0
  if (hasTrade && hasArea) return null
  const missing = !hasTrade && !hasArea ? "your trade and service area" : !hasTrade ? "your trade" : "your service area"
  return (
    <div
      data-testid="setup-nudge"
      className="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex items-start gap-2">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>
          <strong>Set {missing} so we can send you leads.</strong> Opportunity AI hands out local job requests by trade
          and area; until both are set, none can reach you.
        </span>
      </span>
      <Link
        href="/settings#company"
        className="inline-flex h-8 shrink-0 items-center rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground hover:bg-brand/90"
      >
        Set it now
      </Link>
    </div>
  )
}
