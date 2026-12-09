"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Filter, Users, Settings2, Eye, Send, Undo2, History, Link2, Phone } from "lucide-react"
import type { BatchSummary, ClientStatus } from "@/lib/lead-distribution"

export interface ClientOption {
  userId: string
  label: string
  status: ClientStatus
  statusLabel: string
  trial: boolean
  setup: string | null
  leadsToday: number
  leads7d: number
  isNew: boolean
  eligible: boolean
}

interface LeadView {
  id: string
  score: number
  trade: string
  place: string
  summary: string
  ageDays: number
  hasLink: boolean
  hasPhone: boolean
  source: string | null
  holders: number
}

interface PlanView {
  perClient: { userId: string; label: string; count: number; capacity: number; reason: string | null }[]
  leadsUsed: number
  total: number
  assignments: { leadId: string; userId: string; day: number; score: number; note: string; lead: LeadView | null }[]
}

interface PreviewView {
  matchingCount: number
  matching: LeadView[]
  plan: PlanView
}

type Limits = Record<"perClientPerDay" | "days" | "maxClientsPerLead" | "minScore" | "maxAgeDays", { min: number; max: number }>

const field = "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm dark:bg-input/30"

function dayLabel(d: number) {
  return d === 0 ? "today" : d === 1 ? "tomorrow" : `day ${d + 1}`
}

export function DistributeLeads({
  clients,
  trades,
  areas,
  batches,
  defaults,
  limits,
}: {
  clients: ClientOption[]
  trades: { id: string; label: string }[]
  areas: { id: string; name: string; used: boolean }[]
  batches: BatchSummary[]
  defaults: { perClientPerDay: number; days: number; maxClientsPerLead: number; minScore: number; maxAgeDays: number }
  limits: Limits
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  const [trade, setTrade] = useState("")
  const [areaId, setAreaId] = useState("")
  const [city, setCity] = useState("")
  const [word, setWord] = useState("")
  const [minScore, setMinScore] = useState(String(defaults.minScore))
  const [maxAgeDays, setMaxAgeDays] = useState(String(defaults.maxAgeDays))
  const [hasLink, setHasLink] = useState(false)
  const [hasPhone, setHasPhone] = useState(false)
  const [includeUnknownArea, setIncludeUnknownArea] = useState(false)

  const [allMatching, setAllMatching] = useState(true)
  const [picked, setPicked] = useState<Set<string>>(() => new Set(clients.filter((c) => c.eligible).map((c) => c.userId)))

  const [perClientPerDay, setPerClientPerDay] = useState(String(defaults.perClientPerDay))
  const [days, setDays] = useState(String(defaults.days))
  const [maxClientsPerLead, setMaxClientsPerLead] = useState(String(defaults.maxClientsPerLead))

  const [preview, setPreview] = useState<PreviewView | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  const labelOf = useMemo(() => new Map(clients.map((c) => [c.userId, c.label])), [clients])

  const body = () => ({
    filters: { trade, areaId, city, word, minScore, maxAgeDays, hasLink, hasPhone, includeUnknownArea },
    settings: { perClientPerDay, days, maxClientsPerLead },
    clientIds: allMatching ? "all" : [...picked],
  })

  // Any change makes the preview stale: it must be looked at again before confirming.
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPreview(null)
  }

  const runPreview = () => {
    setMessage(null)
    startTransition(async () => {
      const res = await fetch("/api/admin/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", ...body() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setPreview(null)
        setMessage({ tone: "error", text: data.error || "Preview failed" })
        return
      }
      setPreview({ matchingCount: data.matchingCount, matching: data.matching, plan: data.plan })
    })
  }

  const confirm = () => {
    if (!preview || preview.plan.total === 0) return
    const clientsN = preview.plan.perClient.filter((p) => p.count > 0).length
    if (!window.confirm(`Send ${preview.plan.total} lead(s) to ${clientsN} client(s)? They appear in each client's app. You can undo the batch.`)) return
    setMessage(null)
    startTransition(async () => {
      const res = await fetch("/api/admin/distribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm", ...body() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setMessage({ tone: "error", text: data.error || "Sending failed" })
        return
      }
      setPreview(null)
      setMessage({
        tone: "ok",
        text: `Sent ${data.delivered} lead(s) now${data.scheduled ? `, ${data.scheduled} scheduled for the next days` : ""}${data.skipped ? `, ${data.skipped} skipped (already theirs)` : ""}.`,
      })
      router.refresh()
    })
  }

  const undo = (b: BatchSummary) => {
    if (!window.confirm(`Undo the batch of ${new Date(b.createdAt).toLocaleString()}? Leads a client already worked on are kept.`)) return
    setMessage(null)
    startTransition(async () => {
      const res = await fetch("/api/admin/distribute/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ distributionId: b.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setMessage({ tone: "error", text: data.error || "Undo failed" })
        return
      }
      setMessage({
        tone: "ok",
        text: `Undone: ${data.removed} removed, ${data.cancelled} scheduled cancelled${data.kept ? `, ${data.kept} kept (client already worked on them)` : ""}.`,
      })
      setPreview(null)
      router.refresh()
    })
  }

  const togglePick = (id: string) => {
    setPreview(null)
    setAllMatching(false)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const byClient = useMemo(() => {
    const m = new Map<string, PlanView["assignments"]>()
    for (const a of preview?.plan.assignments ?? []) m.set(a.userId, [...(m.get(a.userId) ?? []), a])
    return m
  }, [preview])

  return (
    <div className="flex flex-col gap-6">
      {message && (
        <div
          role="status"
          className={
            "rounded-lg border p-3 text-sm " +
            (message.tone === "ok" ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5 text-destructive")
          }
        >
          {message.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-brand" />
              1. Leads to hand out
            </CardTitle>
            <CardDescription>From your own account. Area comes from the post, else the group name, else your agent&apos;s area.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Trade
              <select className={field} value={trade} onChange={(e) => touch(setTrade)(e.target.value)}>
                <option value="">Any (each client gets their own trade)</option>
                {trades.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Area
              <select className={field} value={areaId} onChange={(e) => touch(setAreaId)(e.target.value)}>
                <option value="">Any area</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}{a.used ? " ·" : ""}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              City (optional)
              <Input value={city} placeholder="e.g. Burnaby" onChange={(e) => touch(setCity)(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Request has the word
              <Input value={word} placeholder="e.g. leak" onChange={(e) => touch(setWord)(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Lowest score
              <Input type="number" min={limits.minScore.min} max={limits.minScore.max} value={minScore} onChange={(e) => touch(setMinScore)(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Oldest (days)
              <Input type="number" min={limits.maxAgeDays.min} max={limits.maxAgeDays.max} value={maxAgeDays} onChange={(e) => touch(setMaxAgeDays)(e.target.value)} />
            </label>
            <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={hasLink} onChange={(e) => touch(setHasLink)(e.target.checked)} /> has post link</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={hasPhone} onChange={(e) => touch(setHasPhone)(e.target.checked)} /> has phone</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={includeUnknownArea} onChange={(e) => touch(setIncludeUnknownArea)(e.target.checked)} /> include unknown area</label>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4 text-brand" />
              2. Clients
            </CardTitle>
            <CardDescription>Trial clients go first. A client needs a trade and a service area to get leads.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={allMatching}
                onChange={(e) => {
                  setPreview(null)
                  setAllMatching(e.target.checked)
                  if (e.target.checked) setPicked(new Set(clients.filter((c) => c.eligible).map((c) => c.userId)))
                }}
              />
              All matching clients ({clients.filter((c) => c.eligible).length})
            </label>
            <div className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border">
              {clients.length === 0 && <p className="p-3 text-sm text-muted-foreground">No clients yet.</p>}
              {clients.map((c) => (
                <label key={c.userId} className={"flex cursor-pointer items-start gap-2 p-2.5 text-sm " + (c.isNew ? "bg-brand/5" : "")}>
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={allMatching ? c.eligible : picked.has(c.userId)}
                    disabled={!c.setup}
                    onChange={() => togglePick(c.userId)}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {c.isNew && <Badge variant="brand">NEW</Badge>}
                      <span className="truncate font-medium">{c.label}</span>
                      <Badge variant={c.trial ? "brand" : c.status === "paying" ? "success" : "warning"}>{c.statusLabel}</Badge>
                    </span>
                    <span className={"text-xs " + (c.setup ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}>
                      {c.setup ?? "No trade or area set"}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{c.leadsToday} today</span>
                </label>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-brand" />
            3. How many
          </CardTitle>
          <CardDescription>
            The daily amount counts every lead the client got from us that day. More than 1 day: today&apos;s land now,
            the rest each morning through the hourly job.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Per client per day
              <Input type="number" min={limits.perClientPerDay.min} max={limits.perClientPerDay.max} value={perClientPerDay} onChange={(e) => touch(setPerClientPerDay)(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Days
              <Input type="number" min={limits.days.min} max={limits.days.max} value={days} onChange={(e) => touch(setDays)(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Max clients per lead
              <Input type="number" min={limits.maxClientsPerLead.min} max={limits.maxClientsPerLead.max} value={maxClientsPerLead} onChange={(e) => touch(setMaxClientsPerLead)(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={runPreview} disabled={pending}>
              <Eye />
              {pending && !preview ? "Working..." : "Preview"}
            </Button>
            <Button variant="brand" onClick={confirm} disabled={pending || !preview || preview.plan.total === 0}>
              <Send />
              {preview ? `Confirm and send ${preview.plan.total} lead${preview.plan.total === 1 ? "" : "s"}` : "Confirm (preview first)"}
            </Button>
          </div>

          {preview && (
            <div className="flex flex-col gap-4" data-testid="preview">
              <p className="text-sm">
                <strong>{preview.matchingCount}</strong> lead{preview.matchingCount === 1 ? "" : "s"} match the filters;{" "}
                <strong>{preview.plan.total}</strong> hand-out{preview.plan.total === 1 ? "" : "s"} using{" "}
                {preview.plan.leadsUsed} lead{preview.plan.leadsUsed === 1 ? "" : "s"}.
              </p>
              <div className="flex flex-col gap-3">
                {preview.plan.perClient.map((p) => (
                  <div key={p.userId} className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">{labelOf.get(p.userId) ?? p.label}</span>
                      <span className="text-sm tabular-nums">
                        gets <strong>{p.count}</strong>
                        {p.reason ? <span className="text-muted-foreground"> · {p.reason}</span> : null}
                      </span>
                    </div>
                    {(byClient.get(p.userId) ?? []).length > 0 && (
                      <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                        {(byClient.get(p.userId) ?? []).map((a) => (
                          <li key={a.leadId + a.day} className="flex flex-wrap gap-x-2">
                            <Badge variant="outline">{dayLabel(a.day)}</Badge>
                            <span className="tabular-nums font-medium text-foreground">{a.score}</span>
                            <span>{a.lead?.trade}</span>
                            <span>· {a.lead?.place}</span>
                            <span className="min-w-0 flex-1 truncate">· {a.lead?.summary}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer text-sm font-medium">Matching leads ({preview.matchingCount})</summary>
                <ul className="mt-2 flex flex-col divide-y text-xs">
                  {preview.matching.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                      <span className="w-7 font-medium tabular-nums">{l.score}</span>
                      <span>{l.trade}</span>
                      <span className="text-muted-foreground">· {l.place}</span>
                      <span className="text-muted-foreground">· {l.ageDays}d</span>
                      {l.hasLink && <Link2 className="h-3 w-3" aria-label="has link" />}
                      {l.hasPhone && <Phone className="h-3 w-3" aria-label="has phone" />}
                      {l.holders > 0 && <Badge variant="outline">{l.holders} client{l.holders === 1 ? "" : "s"} have it</Badge>}
                      <span className="w-full truncate text-muted-foreground">{l.summary}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-brand" />
            Recent batches
          </CardTitle>
          <CardDescription>Every confirm, who sent it and when. Undo takes back copies the client hasn&apos;t touched and cancels scheduled days.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {batches.length === 0 && <p className="text-sm text-muted-foreground">Nothing handed out yet.</p>}
          {batches.map((b) => (
            <div key={b.id} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-0.5 text-sm">
                <span className="font-medium">
                  {new Date(b.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {b.by ? ` · ${b.by}` : ""}
                </span>
                <span className="text-xs text-muted-foreground">
                  {b.delivered} delivered{b.waiting ? `, ${b.waiting} scheduled` : ""} to {b.clients} client{b.clients === 1 ? "" : "s"} ·{" "}
                  {b.perClientPerDay}/day × {b.days} day{b.days === 1 ? "" : "s"}
                  {b.undoneAt ? ` · undone (${b.undoNote ?? ""})` : ""}
                </span>
              </div>
              {b.undoneAt ? (
                <Badge variant="outline">Undone</Badge>
              ) : (
                <Button variant="destructive" size="sm" onClick={() => undo(b)} disabled={pending}>
                  <Undo2 />
                  Undo batch
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
