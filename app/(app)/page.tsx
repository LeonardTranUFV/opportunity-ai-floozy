import { OfferStrip } from "@/components/plans/plan-options"
import { localReview } from "@/lib/local-review"
import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/ui/empty-state"
import { ArrowRight, Compass, Inbox, MapPin, MessageCircle, Send } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { RecentAlertsList } from "@/components/dashboard/recent-alerts-list"
import { LocationMapSheet } from "@/components/dashboard/location-map-sheet"
import { LeadOverview } from "@/components/dashboard/lead-overview"
import { BillingNotice } from "@/components/dashboard/billing-notice"
import { DismissibleNotice } from "@/components/dashboard/dismissible-notice"
import { getSubscriptionSummary } from "@/lib/entitlement"
import { formatRelative } from "@/lib/format-date"
import { SetupChecklist } from "@/components/dashboard/setup-checklist"
import { isPrivacyMode, maskName } from "@/lib/privacy-mode"
import { listSessions } from "@/lib/session-store"
import { dedupeOpportunities } from "@/lib/dedupe-opportunities"
import { countPostsByGroup } from "@/lib/post-counts"

export const dynamic = "force-dynamic"

export default async function Home() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // One fetch, collapsed once, and every number on this page derives from
  // it. Six head-only count queries were cheaper per call, but they counted
  // duplicates — the tiles said 706 where the customer had 223 leads. The
  // collapse needs rows, so the rows are fetched once and counted in memory.
  const [{ data: allOpportunities, error: leadsError }, { count: communitiesMonitored }, { data: allGroups }] =
    await Promise.all([
      supabase
        .from("opportunities")
        .select(
          "id, agent_id, source_posted_at, author_name, ai_summary, content, status, urgency, location_mentioned, platform, post_url, author_profile_url, comment_sent_at, dm_sent_at, created_at, posts:source_post_id(posted_at, scraped_at)"
        )
        .order("created_at", { ascending: false }),
      supabase.from("groups").select("*", { count: "exact", head: true }).eq("active", true),
      supabase.from("groups").select("id, platform, name, active").eq("active", true).order("created_at", { ascending: false }).limit(4),
    ])

  const leads = dedupeOpportunities(allOpportunities ?? [])
  const highIntentCount = leads.filter((o) => o.status !== "lost" && (o.urgency === "asap" || o.urgency === "high")).length
  const activeConversations = leads.filter((o) => o.status === "qualified").length
  const pendingReview = leads.filter((o) => o.status === "new").length
  const commentsSent = leads.filter((o) => o.comment_sent_at).length
  const dmsSent = leads.filter((o) => o.dm_sent_at).length
  const recentOpportunities = leads.slice(0, 20)
  const locationsData = leads.filter((o) => o.location_mentioned).map((o) => ({ location_mentioned: o.location_mentioned }))

  // Read post totals for the four sources shown below.
  const groupIds = (allGroups ?? []).map((g) => g.id)

  const locationCounts = new Map<string, number>()
  for (const row of locationsData ?? []) {
    const key = row.location_mentioned?.trim()
    if (!key) continue
    locationCounts.set(key, (locationCounts.get(key) || 0) + 1)
  }
  const heatMap = Array.from(locationCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
  const maxHeat = heatMap.length > 0 ? heatMap[0][1] : 1

  // Setup progress, derived from real evidence rather than a stored flag —
  // head-only count queries so this costs almost nothing on every load.
  const [
    { count: agentCount },
    { count: postCount },
    { count: anySourceCount },
    sessions,
    postCountByGroup,
    privacyMode,
    subscription,
    credits,
  ] = await Promise.all([
    supabase.from("agents").select("*", { count: "exact", head: true }),
    supabase.from("posts").select("*", { count: "exact", head: true }),
    supabase.from("groups").select("*", { count: "exact", head: true }),
    /**
     * Through the session store, not the request client.
     *
     * browser_sessions has RLS on with no policies at all — deliberately, so
     * that no browser-side client can ever read a session's ciphertext. That
     * same wall stopped this count: the request-scoped client got zero rows
     * for everyone, always, and the step this was meant to tick off stayed
     * unticked for every customer who had connected. listSessions reads with
     * the service role and scopes to this user explicitly.
     */
    user && !localReview ? listSessions(user.id) : Promise.resolve([]),
    countPostsByGroup(supabase, groupIds),
    isPrivacyMode(supabase),
    user ? getSubscriptionSummary(supabase, user.id) : null,
    user ? supabase.from("user_credits").select("balance, plan").eq("user_id", user.id).maybeSingle() : null,
  ])
  const monitoredGroups = (allGroups ?? []).map((g) => ({ ...g, post_count: postCountByGroup.get(g.id) ?? 0 }))
  const connectedCount = sessions.filter((s) => s.status === "active").length
  const setupState = {
    /**
     * A connected account, read from the thing that actually records one.
     *
     * This used to be inferred from post count, because when it was written a
     * session lived in a Chrome profile on the operator's own disk and was
     * invisible to a hosted deployment. Cloud connect changed that: a session
     * is now a row in `browser_sessions`.
     *
     * The stale inference had a real cost. Someone who completed the entire
     * cloud login — password, 2FA, the lot — still saw "0 of 4 done" with
     * "Connect an account" waiting for them, because nothing had been
     * collected yet. The hardest step in the product was the one it refused to
     * acknowledge.
     *
     * Posts still count, so a local-only deployment — which has no
     * browser_sessions row — behaves exactly as before.
     */
    hasScrapedPosts: (connectedCount ?? 0) > 0 || (postCount ?? 0) > 0,
    hasSources: (anySourceCount ?? 0) > 0,
    hasAgents: (agentCount ?? 0) > 0,
    hasOpportunities: leads.length > 0,
  }

  // Only pass the fields displayed in the recent list across the client boundary.
  const recentAlerts = recentOpportunities.map((o) => ({
    id: o.id,
    urgency: o.urgency,
    ai_summary: o.ai_summary,
    content: o.content,
    location_mentioned: o.location_mentioned,
    platform: o.platform,
    post_url: o.post_url,
    created_at: o.created_at,
    author_name: maskName(o.author_name, privacyMode),
  }))

  // Prefer urgent, untouched leads. Never ask someone to contact a lead
  // they already replied to, even if its pipeline status is still "new".
  const waiting = leads.filter((o) => o.status === "new" && !o.comment_sent_at && !o.dm_sent_at).slice(0, 20)
  const match = waiting.find((o) => o.urgency === "asap")
    ?? waiting.find((o) => o.urgency === "high")
    ?? waiting[0]
  const post = Array.isArray(match?.posts) ? match.posts[0] : match?.posts
  const posted = post?.posted_at || match?.source_posted_at
  const timestamp = posted || post?.scraped_at || match?.created_at

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 [overflow-wrap:anywhere] sm:gap-5">
      {subscription?.state === "free" && (
        <div className="overflow-hidden rounded-xl"><OfferStrip dashboard /></div>
      )}
      {leadsError ? (
        <div role="alert" className="rounded-xl bg-card p-5 ring-1 ring-border">
          We couldn’t load your leads. <Link href="/opportunities" className="underline">Open opportunities</Link>
        </div>
      ) : (
        <LeadOverview
          pending={pendingReview}
          highIntent={highIntentCount}
          qualified={activeConversations}
          sources={communitiesMonitored}
          hasLeads={setupState.hasOpportunities}
        />
      )}

      {user && subscription && (
        <BillingNotice userId={user.id} subscription={subscription} credits={credits?.data ?? null} />
      )}

      {!leadsError && <SetupChecklist state={setupState} />}

      {user && match && (
        <DismissibleNotice storageKey={`dashboard:match:${user.id}`} version={match.id} label="lead suggestion">
          <div className="flex flex-col gap-3 rounded-2xl bg-card py-5 pr-12 pl-5 ring-1 ring-blue-500/35 sm:pl-6 lg:flex-row lg:items-center lg:gap-6 lg:pr-16">
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold tracking-wider text-blue-700 uppercase dark:text-blue-300">
                  {match.urgency === "asap" ? "ASAP request" : match.urgency === "high" ? "High intent" : "Next to review"}
                </span>
                {timestamp && Number.isFinite(Date.parse(timestamp)) && (
                  <span className="text-muted-foreground">{posted ? "Posted" : "Found"} {formatRelative(timestamp)}</span>
                )}
              </div>
              <h3 className="line-clamp-2 font-heading text-lg leading-snug font-semibold tracking-tight">
                {privacyMode ? "A lead is ready for review" : match.ai_summary || match.content}
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {[maskName(match.author_name, privacyMode), match.location_mentioned, match.platform].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Link href={`/opportunities?id=${match.id}`}
              className="inline-flex h-10 w-fit shrink-0 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 motion-safe:transition-colors">
              Open lead <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        </DismissibleNotice>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card className="min-w-0 rounded-2xl sm:[--card-spacing:--spacing(6)]">
          <CardHeader className="flex items-center justify-between">
            <CardTitle className="text-lg font-semibold tracking-tight">Recent leads</CardTitle>
            <Link href="/opportunities" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
              View all
            </Link>
          </CardHeader>
          <CardContent className="min-w-0 [&_[role=link]]:flex-wrap [&_[role=link]]:gap-2 sm:[&_[role=link]]:gap-4 [&_[role=link]>div.flex-1]:min-w-[min(100%,11rem)] [&_[role=link]>div.flex-1>div]:flex-wrap [&_[role=link]>div.flex-1>p:nth-child(2)]:line-clamp-3">
            {leadsError ? (
              <p className="text-sm text-muted-foreground">Recent leads are unavailable.</p>
            ) : recentAlerts.length === 0 ? (
              <EmptyState icon={Inbox} title="No leads yet"
                description="New matches will appear here. You can also scan posts from your sources."
                action={<Link href="/agents" className="font-medium underline underline-offset-4">View AI agents</Link>}
              />
            ) : (
              <RecentAlertsList leads={recentAlerts} />
            )}
          </CardContent>
        </Card>

        <div className="grid min-w-0 content-start gap-5">
          <Card className="rounded-2xl sm:[--card-spacing:--spacing(5)]">
            <CardHeader>
              <CardTitle className="text-lg font-semibold tracking-tight">Outreach sent</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 divide-x">
              {[
                { icon: MessageCircle, value: commentsSent, label: "Comments" },
                { icon: Send, value: dmsSent, label: "Direct messages" },
              ].map(({ icon: Icon, value, label }) => (
                <div key={label} className="last:pl-5">
                  <div className="flex items-center gap-2 font-heading text-2xl font-semibold tabular-nums">
                    <Icon aria-hidden className="size-4 text-blue-600 dark:text-blue-300" />
                    {leadsError ? "Unavailable" : value}
                  </div>
                  <span className="text-xs text-muted-foreground">{label}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="rounded-2xl sm:[--card-spacing:--spacing(5)]">
            <CardHeader>
              <CardTitle className="text-lg font-semibold tracking-tight">Active sources</CardTitle>
            </CardHeader>
            <CardContent>
              {monitoredGroups.length === 0 && <EmptyState icon={Compass} title="No active sources" className="py-5" />}
              {monitoredGroups.map((g) => (
                <Link key={g.id} href="/communities" className="flex items-center gap-3 rounded-lg py-2 hover:bg-muted/50">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{g.name}</p>
                    <p className="text-xs text-muted-foreground">{g.post_count} {g.post_count === 1 ? "post" : "posts"} collected</p>
                  </div>
                  <Badge variant="outline" className="shrink-0 capitalize">{g.platform}</Badge>
                </Link>
              ))}
              <Link href="/communities" className="mt-3 inline-flex items-center gap-2 font-medium text-blue-700 hover:underline dark:text-blue-300">
                Manage sources <ArrowRight aria-hidden className="size-4" />
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
      <Card className="rounded-2xl sm:[--card-spacing:--spacing(5)]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <MapPin aria-hidden className="size-4 text-blue-600 dark:text-blue-300" />
            Leads by location
          </CardTitle>
          <CardDescription>Select a location to see its leads or open the map.</CardDescription>
        </CardHeader>
        <CardContent>
          {heatMap.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {leadsError ? "Locations are unavailable." : "Locations appear when a lead mentions a place."}
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {heatMap.map(([location, count]) => (
                <div
                  key={location}
                  className="flex items-center gap-3 rounded-lg p-1.5 -mx-1.5 transition-colors hover:bg-muted/50"
                >
                  <LocationMapSheet location={location} count={count} />
                  <Link
                    href={`/opportunities?location=${encodeURIComponent(location)}`}
                    className="flex w-28 shrink-0 items-center text-sm hover:underline"
                  >
                    <span className="truncate">{location}</span>
                  </Link>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-linear-to-r from-blue-600 to-teal-400 motion-safe:animate-in motion-safe:slide-in-from-left-full motion-safe:duration-500"
                      style={{ width: `${Math.max((count / maxHeat) * 100, 4)}%` }}
                    />
                  </div>
                  <span className="w-6 shrink-0 text-right text-sm font-medium tabular-nums">{count}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
