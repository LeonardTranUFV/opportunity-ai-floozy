import { Card, CardContent } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { ShieldOff, ShieldAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { isAdmin } from "@/lib/admin"
import { DistributeLeads, type ClientOption } from "@/components/admin/distribute-leads"
import { setupLine, STATUS_LABEL } from "@/components/admin/client-overview-card"
import {
  DISTRIBUTION_DEFAULTS,
  DISTRIBUTION_LIMITS,
  isTrialLike,
  loadClients,
  recentBatches,
} from "@/lib/lead-distribution"
import { TRADE_OPTIONS } from "@/lib/company-profile"
import { SERVICE_AREAS } from "@/lib/service-areas"

export const dynamic = "force-dynamic"

export default async function DistributePage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !(await isAdmin(supabase, user.id))) {
    return (
      <Card>
        <CardContent className="py-6">
          <EmptyState icon={ShieldOff} title="Not authorized" description="This page is for Opportunity AI admins." />
        </CardContent>
      </Card>
    )
  }

  const admin = createAdminClient()
  let loaded: Awaited<ReturnType<typeof loadClients>>
  try {
    loaded = await loadClients(admin)
  } catch (err) {
    return (
      <Card>
        <CardContent className="py-6">
          <EmptyState
            icon={ShieldAlert}
            title="Can't read clients"
            description={err instanceof Error ? err.message : "Unknown error"}
          />
        </CardContent>
      </Card>
    )
  }
  const batches = await recentBatches(admin)

  const clients: ClientOption[] = loaded.clients.map((c) => ({
    userId: c.userId,
    label: c.label,
    status: c.status,
    statusLabel: STATUS_LABEL[c.status],
    trial: isTrialLike(c.status),
    setup: setupLine(c),
    leadsToday: c.leadsToday,
    leads7d: c.leads7d,
    isNew: c.isNew,
    eligible: !c.missingSetup && c.status !== "trial-ended",
  }))

  // Areas somebody works in first; the rest after.
  const used = new Set(loaded.clients.flatMap((c) => c.areas.map((a) => a.areaId)))
  const areas = [...SERVICE_AREAS]
    .sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || a.name.localeCompare(b.name))
    .map((a) => ({ id: a.id, name: a.name, used: used.has(a.id) }))

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-3xl font-bold tracking-tight">Distribute leads</h2>
        <p className="text-muted-foreground">
          Hand leads from your own account to clients by trade and area, a few a day each. Preview first;
          nothing is sent until you confirm, and every batch can be undone.
        </p>
      </div>
      <DistributeLeads
        clients={clients}
        trades={TRADE_OPTIONS.map((t) => ({ id: t.id, label: t.label }))}
        areas={areas}
        batches={batches}
        defaults={DISTRIBUTION_DEFAULTS}
        limits={DISTRIBUTION_LIMITS}
      />
    </div>
  )
}
