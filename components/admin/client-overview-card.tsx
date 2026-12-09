import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Users, Send } from "lucide-react"
import { findAgentTemplate } from "@/lib/agent-templates"
import { findServiceArea } from "@/lib/service-areas"
import type { ClientCounts, ClientOverview, ClientStatus } from "@/lib/lead-distribution"

export const STATUS_LABEL: Record<ClientStatus, string> = {
  trial: "On trial",
  "not-started": "Signed up, app not opened",
  paying: "Paying",
  "trial-ended": "Trial ended",
}

export const STATUS_VARIANT: Record<ClientStatus, "brand" | "success" | "warning" | "outline"> = {
  trial: "brand",
  "not-started": "outline",
  paying: "success",
  "trial-ended": "warning",
}

export function setupLine(c: Pick<ClientOverview, "trades" | "areas">): string | null {
  if (c.trades.length === 0 || c.areas.length === 0) return null
  const trades = c.trades.map((t) => findAgentTemplate(t)?.label ?? t).join(", ")
  const areas = c.areas
    .map((a) => {
      const name = findServiceArea(a.areaId)?.name ?? a.areaId
      return a.cities.length ? `${name}: ${a.cities.join(", ")}` : name
    })
    .join(" · ")
  return `${trades} · ${areas}`
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: "new" | "warn" }) {
  return (
    <div
      className={
        "flex flex-col rounded-lg border p-3 " +
        (tone === "new" && value > 0
          ? "border-brand/40 bg-brand/5"
          : tone === "warn" && value > 0
            ? "border-amber-500/40 bg-amber-500/5"
            : "border-border")
      }
    >
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  )
}

/** Top of /admin: who signed up and who is waiting for leads. */
export function ClientOverviewCard({ clients, counts }: { clients: ClientOverview[]; counts: ClientCounts }) {
  const shown = clients.slice(0, 12)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-4 w-4 text-brand" />
          Clients
        </CardTitle>
        <CardDescription>
          Everyone who signed up, newest first. Leads are handed out on the Distribute Leads page; your own
          accounts are not counted here.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat value={counts.new24h} label="new in 24 h" tone="new" />
          <Stat value={counts.new7d} label="new in 7 days" />
          <Stat value={counts.trial} label="on trial" />
          <Stat value={counts.paying} label="paying" />
          <Stat value={counts.missingSetup} label="no trade or area set" tone="warn" />
          <Stat value={counts.leadsToday} label="leads sent today" />
        </div>

        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No clients yet.</p>
        ) : (
          <div className="flex flex-col divide-y rounded-lg border">
            {shown.map((c) => {
              const setup = setupLine(c)
              return (
                <div
                  key={c.userId}
                  className={"flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between " + (c.isNew ? "bg-brand/5" : "")}
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {c.isNew && <Badge variant="brand">NEW</Badge>}
                      <span className="truncate text-sm font-medium">{c.label}</span>
                      <Badge variant={STATUS_VARIANT[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                      {!c.confirmed && <Badge variant="outline">email not confirmed</Badge>}
                    </div>
                    <span className={"text-xs " + (setup ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}>
                      {setup ?? "No trade or service area yet: they get no leads until it is set"}
                    </span>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {c.leadsToday} today · {c.leads7d} this week
                  </span>
                </div>
              )
            })}
          </div>
        )}
        {clients.length > shown.length && (
          <p className="text-xs text-muted-foreground">and {clients.length - shown.length} more on the Distribute Leads page.</p>
        )}
        <div>
          <Link
            href="/admin/distribute"
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand px-3 text-sm font-medium text-brand-foreground hover:bg-brand/90"
          >
            <Send className="h-4 w-4" />
            Distribute leads
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}
