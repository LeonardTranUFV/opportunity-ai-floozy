/**
 * Lead distribution: the admin hands Opportunity AI's own leads to clients
 * by hand, a few a day each. Plan: docs/lead-distribution-plan.md.
 *
 * Why it exists: Floozy's own collection (Apify + matcher) is not connected,
 * so a new trial client's app is empty. The only real leads are in the
 * owner/admin account (Leo's Nextdoor and Facebook sources). This copies
 * chosen ones into clients' accounts as ordinary `opportunities` rows
 * (source_kind 'floozy', the same kind the matcher writes), so the client's
 * dashboard, CRM, reply drafts and morning email need nothing new.
 *
 * The rules are plain code, no AI and nothing paid:
 *   - which leads: the house accounts' own leads (admins + collectors),
 *     never another client's
 *   - who fits: trade, service area/city, "jobs to never send", like the
 *     matcher (lib/lead-matcher.ts rankCandidates)
 *   - how many: per client per day (default 5), at most N clients per lead
 *     (default 3), counting what the matcher already delivered
 *   - fairness: round-robin, trial clients first, then fewest leads this week
 *
 * Everything that decides is a pure function (tested in scripts/check-logic.ts);
 * the database part loads, writes, delivers scheduled days and undoes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENT_TEMPLATES, findAgentTemplate } from "@/lib/agent-templates";
import { SERVICE_AREAS, areaForCity, choiceCovers, findServiceArea, type AreaChoice } from "@/lib/service-areas";
import { isAdminIdentity } from "@/lib/privileges";
import { collectorIds } from "@/lib/floozy-collect";
import { FREE_TRIAL_DAYS } from "@/lib/free-trial";

const DAY_MS = 86_400_000;

/** Days are counted in the team's own timezone, so "today" means Leo's today. */
export const DISTRIBUTION_TIMEZONE = "America/Vancouver";

export const DISTRIBUTION_DEFAULTS = {
  perClientPerDay: 5,
  days: 1,
  maxClientsPerLead: 3,
  minScore: 50,
  maxAgeDays: 14,
} as const;

export const DISTRIBUTION_LIMITS = {
  perClientPerDay: { min: 1, max: 20 },
  days: { min: 1, max: 14 },
  maxClientsPerLead: { min: 1, max: 5 },
  minScore: { min: 0, max: 100 },
  maxAgeDays: { min: 1, max: 60 },
} as const;

// ── places ────────────────────────────────────────────────────────────────

/**
 * Neighbourhood names people use in Nextdoor and Facebook group names, mapped
 * to the city they are in. Only the ones that are not a city name already.
 * Small on purpose: add a line when a real group name does not resolve.
 */
export const NEIGHBOURHOODS: Record<string, string> = {
  // Vancouver
  kitsilano: "Vancouver", kits: "Vancouver", "mount pleasant": "Vancouver", "main street": "Vancouver",
  kerrisdale: "Vancouver", dunbar: "Vancouver", marpole: "Vancouver", killarney: "Vancouver",
  "hastings-sunrise": "Vancouver", "hastings sunrise": "Vancouver", grandview: "Vancouver",
  "commercial drive": "Vancouver", "east van": "Vancouver", yaletown: "Vancouver", "west end": "Vancouver",
  "point grey": "Vancouver", shaughnessy: "Vancouver", "riley park": "Vancouver", "renfrew": "Vancouver",
  "fraserview": "Vancouver", "oakridge": "Vancouver", "south cambie": "Vancouver", "strathcona": "Vancouver",
  // Burnaby
  "burnaby heights": "Burnaby", brentwood: "Burnaby", metrotown: "Burnaby", edmonds: "Burnaby",
  "capitol hill": "Burnaby", "deer lake": "Burnaby", "burnaby mountain": "Burnaby", "south slope": "Burnaby",
  // North Shore
  "lynn valley": "North Vancouver", "deep cove": "North Vancouver", lonsdale: "North Vancouver",
  "lower lonsdale": "North Vancouver", "edgemont": "North Vancouver", "seymour": "North Vancouver",
  ambleside: "West Vancouver", "dundarave": "West Vancouver", "british properties": "West Vancouver",
  // Richmond, Delta
  steveston: "Richmond", "terra nova": "Richmond", ladner: "Delta", tsawwassen: "Delta", "north delta": "Delta",
  // Surrey, Langley, White Rock
  cloverdale: "Surrey", fleetwood: "Surrey", guildford: "Surrey", newton: "Surrey", "south surrey": "Surrey",
  "morgan creek": "Surrey", "panorama": "Surrey", "walnut grove": "Langley", willoughby: "Langley",
  "fort langley": "Langley", "brookswood": "Langley",
  // Tri-Cities, New West, Maple Ridge
  "burke mountain": "Coquitlam", "westwood plateau": "Coquitlam", "maillardville": "Coquitlam",
  sapperton: "New Westminster", queensborough: "New Westminster", "queens park": "New Westminster",
  "heritage mountain": "Port Moody", "albion": "Maple Ridge", "silver valley": "Maple Ridge",
  // Calgary (for the demo area outside BC)
  beltline: "Calgary", "mission calgary": "Calgary", bridgeland: "Calgary", "inglewood calgary": "Calgary",
};

export type PlaceSource = "post" | "group" | "agent";

export interface Place {
  city: string | null;
  areaId: string | null;
  from: PlaceSource | null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The city named anywhere in a piece of text ("Roof leak in North Van?" is not a city; "North Vancouver" is). */
export function cityInText(text: string | null | undefined): { city: string; areaId: string } | null {
  const t = (text ?? "").toLowerCase();
  if (!t.trim()) return null;
  const names: { name: string; city: string }[] = [];
  for (const a of SERVICE_AREAS) for (const c of a.cities) names.push({ name: c.toLowerCase(), city: c });
  for (const [hood, city] of Object.entries(NEIGHBOURHOODS)) names.push({ name: hood, city });
  // Longest first, so "North Vancouver" wins over "Vancouver" and "Burnaby Heights" over "Burnaby".
  names.sort((a, b) => b.name.length - a.name.length);
  for (const n of names) {
    if (new RegExp(`(^|[^a-z])${escapeRe(n.name)}($|[^a-z])`).test(t)) {
      const area = areaForCity(n.city);
      if (area) return { city: area.cities.find((c) => c.toLowerCase() === n.city.toLowerCase()) ?? n.city, areaId: area.id };
    }
  }
  return null;
}

/**
 * Where a lead is. In order: what the post or the scorer said, the group or
 * neighbourhood name, the owner agent's location ("Metro Vancouver" gives the
 * area but no city). `from` says which, so the card can label a guess.
 */
export function inferPlace(input: {
  location: string | null | undefined;
  groupName?: string | null;
  groupAreaId?: string | null;
  agentLocation?: string | null;
}): Place {
  const said = cityInText(input.location);
  if (said) return { ...said, from: "post" };
  const group = cityInText(input.groupName);
  if (group) return { ...group, from: "group" };
  if (input.groupAreaId && findServiceArea(input.groupAreaId)) return { city: null, areaId: input.groupAreaId, from: "group" };
  // An area name ("Metro Vancouver") is an area, not its namesake city.
  const loc = (input.agentLocation ?? "").trim().toLowerCase();
  const area = loc ? SERVICE_AREAS.find((a) => loc.includes(a.name.toLowerCase())) : undefined;
  if (area) return { city: null, areaId: area.id, from: "agent" };
  const agentCity = cityInText(input.agentLocation);
  if (agentCity) return { ...agentCity, from: "agent" };
  return { city: null, areaId: null, from: null };
}

/** The Location line on a card when the post did not say: "Burnaby (from the group)". */
export function locationLabel(location: string | null | undefined, place: Place): string | null {
  if (location && location.trim()) return location.trim();
  if (!place.from || place.from === "post") return null;
  const where = place.city ?? (place.areaId ? findServiceArea(place.areaId)?.name ?? null : null);
  if (!where) return null;
  return place.from === "group" ? `${where} (from the group)` : `${where} (area)`;
}

// ── trades ────────────────────────────────────────────────────────────────

/**
 * The trade a lead belongs to, from its own words first (category, summary,
 * post), the agent that found it as a tie-break. The owner's agent is a broad
 * "Contractor Scout", so its name alone would call every lead general
 * contracting. Null when nothing fits; the admin can force a trade.
 */
export function guessTrade(input: {
  category?: string | null;
  summary?: string | null;
  content?: string | null;
  agentName?: string | null;
  agentGoal?: string | null;
}): string | null {
  const text = `${input.category ?? ""} ${input.summary ?? ""} ${input.content ?? ""}`.toLowerCase();
  const agentText = `${input.agentName ?? ""} ${input.agentGoal ?? ""}`.toLowerCase();
  let best: { id: string; hits: number; agent: number } | null = null;
  for (const t of AGENT_TEMPLATES) {
    const stems = t.keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
    stems.push(t.label.toLowerCase());
    const hits = stems.filter((s) => new RegExp(`(^|[^a-z])${escapeRe(s)}`).test(text)).length;
    const agent = agentText.includes(t.label.toLowerCase()) || agentText.includes(t.id) ? 1 : 0;
    if (hits === 0) continue;
    if (!best || hits > best.hits || (hits === best.hits && agent > best.agent)) best = { id: t.id, hits, agent };
  }
  return best?.id ?? null;
}

// ── clients ───────────────────────────────────────────────────────────────

export type ClientStatus = "trial" | "paying" | "trial-ended" | "not-started";

/**
 * Where a client is with us, for the admin card and the order of turns.
 * "not-started" = signed up but never opened the app (the trial clock starts
 * on the first page load, lib/free-trial.ts), so they are a trial too.
 */
export function clientStatus(input: {
  subscriptionStatus?: string | null;
  creditPlan?: string | null;
  trialGrantAt?: string | null;
  now?: number;
}): ClientStatus {
  const now = input.now ?? Date.now();
  const sub = input.subscriptionStatus ?? "none";
  if (sub === "active" || sub === "past_due") return "paying";
  if (sub === "trialing") return "trial";
  if (input.creditPlan === "weekly" || input.creditPlan === "monthly") return "paying";
  if (!input.trialGrantAt) return "not-started";
  const granted = new Date(input.trialGrantAt).getTime();
  if (Number.isNaN(granted)) return "not-started";
  const launch = Date.parse("2026-10-01T00:00:00Z");
  const start = Math.max(granted, launch);
  return now < start + FREE_TRIAL_DAYS * DAY_MS ? "trial" : "trial-ended";
}

export const isTrialLike = (s: ClientStatus) => s === "trial" || s === "not-started";

// ── the plan ──────────────────────────────────────────────────────────────

export interface PoolLead {
  id: string;
  score: number;
  trade: string | null;
  areaId: string | null;
  city: string | null;
  placeFrom: PlaceSource | null;
  text: string;
  postUrl: string | null;
  phone: string | null;
  category: string | null;
  summary: string | null;
  /** When it was posted if known, else when we found it (ms). */
  seenAt: number;
  /** Clients who already have it (handed out or matched). */
  heldBy: string[];
}

export interface DistributionFilters {
  trade: string | null;
  areaId: string | null;
  city: string | null;
  word: string | null;
  minScore: number;
  maxAgeDays: number;
  hasLink: boolean;
  hasPhone: boolean;
  includeUnknownArea: boolean;
}

export const DEFAULT_FILTERS: DistributionFilters = {
  trade: null,
  areaId: null,
  city: null,
  word: null,
  minScore: DISTRIBUTION_DEFAULTS.minScore,
  maxAgeDays: DISTRIBUTION_DEFAULTS.maxAgeDays,
  hasLink: false,
  hasPhone: false,
  includeUnknownArea: false,
};

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const str = (v: unknown, max = 80): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Filters from a request body or the URL, clamped; unknown trade/area dropped. */
export function normalizeFilters(raw: Record<string, unknown> | null | undefined): DistributionFilters {
  const r = raw ?? {};
  const trade = str(r.trade);
  const areaId = str(r.areaId);
  return {
    trade: trade && findAgentTemplate(trade) ? trade : null,
    areaId: areaId && findServiceArea(areaId) ? areaId : null,
    city: str(r.city),
    word: str(r.word, 60),
    minScore: clampInt(r.minScore, DISTRIBUTION_LIMITS.minScore.min, DISTRIBUTION_LIMITS.minScore.max, DEFAULT_FILTERS.minScore),
    maxAgeDays: clampInt(r.maxAgeDays, DISTRIBUTION_LIMITS.maxAgeDays.min, DISTRIBUTION_LIMITS.maxAgeDays.max, DEFAULT_FILTERS.maxAgeDays),
    hasLink: r.hasLink === true || r.hasLink === "1" || r.hasLink === "true",
    hasPhone: r.hasPhone === true || r.hasPhone === "1" || r.hasPhone === "true",
    includeUnknownArea: r.includeUnknownArea === true || r.includeUnknownArea === "1" || r.includeUnknownArea === "true",
  };
}

export interface DistributionSettings {
  perClientPerDay: number;
  days: number;
  maxClientsPerLead: number;
}

export function normalizeSettings(raw: Record<string, unknown> | null | undefined): DistributionSettings {
  const r = raw ?? {};
  const L = DISTRIBUTION_LIMITS;
  const D = DISTRIBUTION_DEFAULTS;
  return {
    perClientPerDay: clampInt(r.perClientPerDay, L.perClientPerDay.min, L.perClientPerDay.max, D.perClientPerDay),
    days: clampInt(r.days, L.days.min, L.days.max, D.days),
    maxClientsPerLead: clampInt(r.maxClientsPerLead, L.maxClientsPerLead.min, L.maxClientsPerLead.max, D.maxClientsPerLead),
  };
}

/** The leads that pass the admin's filters. A forced trade fills in leads with no trade of their own. */
export function filterLeads(leads: PoolLead[], f: DistributionFilters, now = Date.now()): PoolLead[] {
  const word = f.word?.toLowerCase() ?? null;
  const city = f.city?.toLowerCase() ?? null;
  return leads
    .filter((l) => l.score >= f.minScore)
    .filter((l) => now - l.seenAt <= f.maxAgeDays * DAY_MS)
    .filter((l) => !f.hasLink || !!l.postUrl)
    .filter((l) => !f.hasPhone || !!l.phone)
    .filter((l) => !f.trade || l.trade === f.trade || l.trade === null)
    .filter((l) => (l.areaId ? !f.areaId || l.areaId === f.areaId : f.includeUnknownArea))
    .filter((l) => !city || (l.city ?? "").toLowerCase() === city)
    .filter((l) => !word || `${l.text} ${l.summary ?? ""} ${l.category ?? ""}`.toLowerCase().includes(word))
    .map((l) => (f.trade && l.trade === null ? { ...l, trade: f.trade } : l));
}

export interface PlanClient {
  userId: string;
  label: string;
  trades: string[];
  areas: AreaChoice[];
  wantedJobs: string;
  unwantedJobs: string;
  status: ClientStatus;
  /** Leads from us in the last 7 days. */
  recentLeads: number;
  /** Leads from us already counted against each upcoming day: index 0 = today. */
  alreadyByDay: number[];
}

export interface PlannedAssignment {
  leadId: string;
  userId: string;
  /** 0 = today (lands at once), 1 = tomorrow, ... */
  day: number;
  score: number;
  note: string;
}

export interface DistributionPlan {
  assignments: PlannedAssignment[];
  /** Per client: how many, and why fewer than asked when so. */
  perClient: { userId: string; label: string; count: number; capacity: number; reason: string | null }[];
  leadsUsed: number;
}

/** "leaks, storm damage; anything under $500" -> terms (same rule as the matcher). */
function jobTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[,;\n]|\band\b|\bor\b/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
}

export function leadFitsClient(lead: PoolLead, c: PlanClient): boolean {
  if (!lead.trade || !c.trades.includes(lead.trade)) return false;
  if (lead.areaId) {
    if (!c.areas.some((a) => choiceCovers(a, lead.areaId!, lead.city))) return false;
  } else if (c.areas.length === 0) {
    return false;
  }
  const text = `${lead.text} ${lead.summary ?? ""}`.toLowerCase();
  return !jobTerms(c.unwantedJobs).some((t) => text.includes(t));
}

function noteFor(lead: PoolLead, c: PlanClient): string {
  const trade = lead.trade ? findAgentTemplate(lead.trade)?.label ?? lead.trade : "A job";
  const where = lead.city ?? (lead.areaId ? findServiceArea(lead.areaId)?.name : null);
  const text = `${lead.text} ${lead.summary ?? ""}`.toLowerCase();
  const wanted = jobTerms(c.wantedJobs).find((t) => text.includes(t));
  return `${trade}${where ? ` in ${where}` : ""}, picked for you by the Opportunity AI team${wanted ? `; matches "${wanted}"` : ""}.`;
}

/**
 * Who gets what. Round-robin per day: clients take turns, one lead a turn,
 * each taking the best lead that fits them, has the fewest holders and is
 * still under the per-lead limit. Turn order: trial clients first, then
 * fewest leads this week. Stops when every cap is full or nothing fits.
 */
export function planDistribution(leads: PoolLead[], clients: PlanClient[], s: DistributionSettings): DistributionPlan {
  const holders = new Map(leads.map((l) => [l.id, new Set(l.heldBy)]));
  const recent = new Map(clients.map((c) => [c.userId, c.recentLeads]));
  const assignments: PlannedAssignment[] = [];
  const given = new Map<string, number>();
  const fitCount = new Map<string, number>();

  for (const c of clients) fitCount.set(c.userId, leads.filter((l) => leadFitsClient(l, c)).length);

  for (let day = 0; day < s.days; day++) {
    const left = new Map(clients.map((c) => [c.userId, Math.max(0, s.perClientPerDay - (c.alreadyByDay[day] ?? 0))]));
    let progress = true;
    while (progress) {
      progress = false;
      const order = [...clients].sort(
        (a, b) =>
          Number(isTrialLike(b.status)) - Number(isTrialLike(a.status)) ||
          (recent.get(a.userId) ?? 0) - (recent.get(b.userId) ?? 0) ||
          a.userId.localeCompare(b.userId)
      );
      for (const c of order) {
        if ((left.get(c.userId) ?? 0) <= 0) continue;
        const text = (l: PoolLead) => `${l.text} ${l.summary ?? ""}`.toLowerCase();
        const wanted = jobTerms(c.wantedJobs);
        const options = leads.filter((l) => {
          const h = holders.get(l.id)!;
          return !h.has(c.userId) && h.size < s.maxClientsPerLead && leadFitsClient(l, c);
        });
        if (options.length === 0) continue;
        options.sort(
          (a, b) =>
            Number(wanted.some((t) => text(b).includes(t))) - Number(wanted.some((t) => text(a).includes(t))) ||
            holders.get(a.id)!.size - holders.get(b.id)!.size ||
            b.score - a.score ||
            b.seenAt - a.seenAt ||
            a.id.localeCompare(b.id)
        );
        const pick = options[0];
        holders.get(pick.id)!.add(c.userId);
        left.set(c.userId, (left.get(c.userId) ?? 0) - 1);
        recent.set(c.userId, (recent.get(c.userId) ?? 0) + 1);
        given.set(c.userId, (given.get(c.userId) ?? 0) + 1);
        assignments.push({ leadId: pick.id, userId: c.userId, day, score: pick.score, note: noteFor(pick, c) });
        progress = true;
      }
    }
  }

  const perClient = clients.map((c) => {
    const count = given.get(c.userId) ?? 0;
    const capacity = Array.from({ length: s.days }, (_, d) => Math.max(0, s.perClientPerDay - (c.alreadyByDay[d] ?? 0))).reduce((a, b) => a + b, 0);
    let reason: string | null = null;
    if (c.trades.length === 0 || c.areas.length === 0) reason = "no trade or service area set";
    else if (capacity === 0) reason = "already at today's limit";
    else if ((fitCount.get(c.userId) ?? 0) === 0) reason = "no lead fits their trade and area";
    else if (count < capacity) reason = `only ${count} fitting lead${count === 1 ? "" : "s"} left`;
    return { userId: c.userId, label: c.label, count, capacity, reason };
  });

  return { assignments, perClient, leadsUsed: new Set(assignments.map((a) => a.leadId)).size };
}

// ── days ──────────────────────────────────────────────────────────────────

/** "2026-12-10" in the team's timezone. */
export function localDate(at: number | Date, timezone = DISTRIBUTION_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    typeof at === "number" ? new Date(at) : at
  );
}

/** The local date `n` days after `date` ("2026-12-10", 2 -> "2026-12-12"). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Can this copy be taken back? Not once the client has worked on it: a status
 * change, a comment or DM sent, or it already went out in their morning email.
 */
export function copyIsUntouched(copy: { status: string | null; comment_sent_at: string | null; dm_sent_at: string | null }, emailed: boolean): boolean {
  return (copy.status ?? "new") === "new" && !copy.comment_sent_at && !copy.dm_sent_at && !emailed;
}

// ── the database ──────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

export interface AuthUserLite {
  id: string;
  email: string | null;
  createdAt: string;
  confirmed: boolean;
}

export async function listAuthUsers(sb: SupabaseClient): Promise<AuthUserLite[]> {
  const out: AuthUserLite[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`auth users: ${error.message}`);
    const users = data?.users ?? [];
    for (const u of users) {
      out.push({
        id: u.id,
        email: u.email ?? null,
        createdAt: u.created_at,
        confirmed: !!(u.email_confirmed_at || (u as unknown as Row).confirmed_at),
      });
    }
    if (users.length < 200) break;
  }
  return out;
}

/** The accounts whose leads are ours to hand out: admins and Floozy collectors. */
export async function houseAccountIds(sb: SupabaseClient, users: AuthUserLite[]): Promise<Set<string>> {
  const ids = new Set(users.filter((u) => isAdminIdentity(u.id, u.email)).map((u) => u.id));
  for (const id of await collectorIds(sb)) ids.add(id);
  return ids;
}

export interface ClientOverview {
  userId: string;
  email: string | null;
  label: string;
  createdAt: string;
  confirmed: boolean;
  status: ClientStatus;
  trades: string[];
  areas: AreaChoice[];
  wantedJobs: string;
  unwantedJobs: string;
  missingSetup: boolean;
  leadsToday: number;
  leads7d: number;
  /** Scheduled hand-outs not yet landed, per local date. */
  scheduled: Record<string, number>;
  isNew: boolean;
}

export interface ClientCounts {
  total: number;
  new24h: number;
  new7d: number;
  trial: number;
  paying: number;
  trialEnded: number;
  missingSetup: number;
  leadsToday: number;
}

/** Every client (not the house accounts), with what the admin card and the distribute screen need. */
export async function loadClients(
  sb: SupabaseClient,
  opts: { now?: number; users?: AuthUserLite[]; house?: Set<string> } = {}
): Promise<{ clients: ClientOverview[]; counts: ClientCounts; house: Set<string> }> {
  const now = opts.now ?? Date.now();
  const users = opts.users ?? (await listAuthUsers(sb));
  const house = opts.house ?? (await houseAccountIds(sb, users));
  const people = users.filter((u) => !house.has(u.id));
  const ids = people.map((u) => u.id);
  const today = localDate(now);
  const weekAgo = new Date(now - 7 * DAY_MS).toISOString();

  const none = { data: [] as Row[] };
  const [profiles, areas, subs, credits, grants, recent, scheduled] =
    ids.length === 0
      ? [none, none, none, none, none, none, none]
      : await Promise.all([
          sb.from("company_profiles").select("user_id, business_name, trades, wanted_jobs, unwanted_jobs").in("user_id", ids),
          sb.from("client_service_areas").select("user_id, area_id, cities").in("user_id", ids),
          sb.from("subscriptions").select("user_id, status").in("user_id", ids),
          sb.from("user_credits").select("user_id, plan").in("user_id", ids),
          sb.from("credit_transactions").select("user_id, created_at").eq("reason", "trial_grant").in("user_id", ids),
          sb
            .from("opportunities")
            .select("user_id, created_at")
            .eq("source_kind", "floozy")
            .gte("created_at", weekAgo)
            .in("user_id", ids),
          sb
            .from("lead_assignments")
            .select("user_id, deliver_on")
            .is("delivered_at", null)
            .is("undone_at", null)
            .in("user_id", ids),
        ]);

  const byUser = <T extends Row>(rows: T[] | null | undefined) => {
    const m = new Map<string, T[]>();
    for (const r of rows ?? []) {
      const k = r.user_id as string;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const profileBy = byUser(profiles.data as Row[]);
  const areasBy = byUser(areas.data as Row[]);
  const subBy = byUser(subs.data as Row[]);
  const creditBy = byUser(credits.data as Row[]);
  const grantBy = byUser(grants.data as Row[]);
  const recentBy = byUser(recent.data as Row[]);
  const schedBy = byUser((scheduled as { data: Row[] | null }).data ?? []);

  const clients: ClientOverview[] = people.map((u) => {
    const p = profileBy.get(u.id)?.[0];
    const trades = ((p?.trades as string[] | null) ?? []).filter(Boolean);
    const choice = (areasBy.get(u.id) ?? []).map((a) => ({ areaId: a.area_id as string, cities: (a.cities as string[] | null) ?? [] }));
    const grantAt = (grantBy.get(u.id) ?? []).map((g) => g.created_at as string).sort()[0] ?? null;
    const status = clientStatus({
      subscriptionStatus: (subBy.get(u.id)?.[0]?.status as string | undefined) ?? null,
      creditPlan: (creditBy.get(u.id)?.[0]?.plan as string | undefined) ?? null,
      trialGrantAt: grantAt,
      now,
    });
    const rec = recentBy.get(u.id) ?? [];
    const sched: Record<string, number> = {};
    for (const s of schedBy.get(u.id) ?? []) sched[s.deliver_on as string] = (sched[s.deliver_on as string] ?? 0) + 1;
    const business = (p?.business_name as string | null) ?? null;
    return {
      userId: u.id,
      email: u.email,
      label: business ? `${business}${u.email ? ` (${u.email})` : ""}` : (u.email ?? u.id.slice(0, 8)),
      createdAt: u.createdAt,
      confirmed: u.confirmed,
      status,
      trades,
      areas: choice,
      wantedJobs: (p?.wanted_jobs as string | null) ?? "",
      unwantedJobs: (p?.unwanted_jobs as string | null) ?? "",
      missingSetup: trades.length === 0 || choice.length === 0,
      leadsToday: rec.filter((r) => localDate(new Date(r.created_at as string)) === today).length,
      leads7d: rec.length,
      scheduled: sched,
      isNew: now - new Date(u.createdAt).getTime() <= DAY_MS,
    };
  });

  clients.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.createdAt.localeCompare(a.createdAt));

  const counts: ClientCounts = {
    total: clients.length,
    new24h: clients.filter((c) => now - new Date(c.createdAt).getTime() <= DAY_MS).length,
    new7d: clients.filter((c) => now - new Date(c.createdAt).getTime() <= 7 * DAY_MS).length,
    trial: clients.filter((c) => isTrialLike(c.status)).length,
    paying: clients.filter((c) => c.status === "paying").length,
    trialEnded: clients.filter((c) => c.status === "trial-ended").length,
    missingSetup: clients.filter((c) => c.missingSetup).length,
    leadsToday: clients.reduce((n, c) => n + c.leadsToday, 0),
  };
  return { clients, counts, house };
}

export function toPlanClient(c: ClientOverview, days: number, now = Date.now()): PlanClient {
  const today = localDate(now);
  return {
    userId: c.userId,
    label: c.label,
    trades: c.trades,
    areas: c.areas,
    wantedJobs: c.wantedJobs,
    unwantedJobs: c.unwantedJobs,
    status: c.status,
    recentLeads: c.leads7d,
    alreadyByDay: Array.from({ length: days }, (_, d) => (d === 0 ? c.leadsToday : 0) + (c.scheduled[addDays(today, d)] ?? 0)),
  };
}

interface SourceRow {
  id: string;
  user_id: string;
  source_post_id: string | null;
  platform: string | null;
  author_name: string | null;
  author_profile_url: string | null;
  post_url: string | null;
  location_mentioned: string | null;
  phone_number: string | null;
  content: string;
  category: string | null;
  intent_score: number | null;
  urgency: string | null;
  estimated_value: string | null;
  ai_summary: string | null;
  status: string | null;
  created_at: string;
  agents: { name: string | null; goal: string | null; location: string | null } | null;
  posts: { posted_at: string | null; scraped_at: string | null; group_id: string | null } | null;
}

export interface PoolLeadFull extends PoolLead {
  source: SourceRow;
  groupName: string | null;
}

const SOURCE_SELECT =
  "id, user_id, source_post_id, platform, author_name, author_profile_url, post_url, location_mentioned, phone_number, content, category, intent_score, urgency, estimated_value, ai_summary, status, created_at, agents(name, goal, location), posts:source_post_id(posted_at, scraped_at, group_id)";

/** The house accounts' leads from the last `maxAgeDays`, with trade, place and who already has each. */
export async function loadPool(
  sb: SupabaseClient,
  house: Set<string>,
  opts: { maxAgeDays: number; now?: number; ids?: string[] }
): Promise<PoolLeadFull[]> {
  const now = opts.now ?? Date.now();
  if (house.size === 0) return [];
  let q = sb
    .from("opportunities")
    .select(SOURCE_SELECT)
    .in("user_id", [...house])
    .eq("source_kind", "own")
    .neq("status", "lost");
  if (opts.ids) q = q.in("id", opts.ids);
  else q = q.gte("created_at", new Date(now - (opts.maxAgeDays + 1) * DAY_MS).toISOString());
  const { data, error } = await q.order("created_at", { ascending: false }).limit(2000);
  if (error) throw new Error(`owner leads: ${error.message}`);
  const rows = (data ?? []) as unknown as SourceRow[];

  const groupIds = [...new Set(rows.map((r) => r.posts?.group_id).filter(Boolean))] as string[];
  const groups = new Map<string, { name: string; area_id: string | null }>();
  for (let i = 0; i < groupIds.length; i += 200) {
    const { data: g } = await sb.from("groups").select("id, name, area_id").in("id", groupIds.slice(i, i + 200));
    for (const x of (g ?? []) as Row[]) groups.set(x.id as string, { name: x.name as string, area_id: (x.area_id as string | null) ?? null });
  }

  const held = new Map<string, Set<string>>();
  const add = (k: string, u: string) => held.set(k, (held.get(k) ?? new Set()).add(u));
  const oppIds = rows.map((r) => r.id);
  const postIds = [...new Set(rows.map((r) => r.source_post_id).filter(Boolean))] as string[];
  for (let i = 0; i < oppIds.length; i += 200) {
    const { data: a } = await sb
      .from("lead_assignments")
      .select("source_opportunity_id, user_id")
      .is("undone_at", null)
      .in("source_opportunity_id", oppIds.slice(i, i + 200));
    for (const x of (a ?? []) as Row[]) add(`o:${x.source_opportunity_id}`, x.user_id as string);
  }
  for (let i = 0; i < postIds.length; i += 200) {
    const { data: m } = await sb.from("lead_matches").select("post_id, user_id").in("post_id", postIds.slice(i, i + 200));
    for (const x of (m ?? []) as Row[]) add(`p:${x.post_id}`, x.user_id as string);
  }

  return rows.map((r) => {
    const group = r.posts?.group_id ? groups.get(r.posts.group_id) ?? null : null;
    const place = inferPlace({
      location: r.location_mentioned,
      groupName: group?.name ?? null,
      groupAreaId: group?.area_id ?? null,
      agentLocation: r.agents?.location ?? null,
    });
    const posted = r.posts?.posted_at ? Date.parse(r.posts.posted_at) : NaN;
    const seenAt = Number.isFinite(posted) ? posted : Date.parse(r.posts?.scraped_at ?? r.created_at);
    const heldBy = new Set([...(held.get(`o:${r.id}`) ?? []), ...(r.source_post_id ? held.get(`p:${r.source_post_id}`) ?? [] : [])]);
    return {
      id: r.id,
      score: r.intent_score ?? 0,
      trade: guessTrade({ category: r.category, summary: r.ai_summary, content: r.content, agentName: r.agents?.name, agentGoal: r.agents?.goal }),
      areaId: place.areaId,
      city: place.city,
      placeFrom: place.from,
      text: r.content,
      postUrl: r.post_url,
      phone: r.phone_number,
      category: r.category,
      summary: r.ai_summary,
      seenAt: Number.isFinite(seenAt) ? seenAt : now,
      heldBy: [...heldBy],
      source: r,
      groupName: group?.name ?? null,
    };
  });
}

/** The client's copy of a house lead. Drafts are not copied: they were written for the owner's business. */
export function copyRow(lead: PoolLeadFull, userId: string, note: string): Row {
  const s = lead.source;
  const place: Place = { city: lead.city, areaId: lead.areaId, from: lead.placeFrom };
  return {
    user_id: userId,
    agent_id: null,
    source_post_id: s.source_post_id,
    platform: s.platform,
    author_name: s.author_name,
    author_profile_url: s.author_profile_url,
    post_url: s.post_url,
    location_mentioned: locationLabel(s.location_mentioned, place),
    phone_number: s.phone_number,
    content: s.content,
    category: s.category,
    intent_score: s.intent_score,
    urgency: s.urgency,
    estimated_value: s.estimated_value,
    ai_summary: s.ai_summary,
    status: "new",
    source_kind: "floozy",
    source_group_name: lead.groupName ?? (s.platform ? s.platform.charAt(0).toUpperCase() + s.platform.slice(1) : null),
    source_posted_at: s.posts?.posted_at ?? null,
    match_note: note,
  };
}

export interface CommitResult {
  distributionId: string;
  delivered: number;
  scheduled: number;
  skipped: number;
  log: string[];
}

/** Writes one batch: the record, every assignment, and day 1's copies at once. */
export async function commitDistribution(
  sb: SupabaseClient,
  input: {
    plan: DistributionPlan;
    leads: PoolLeadFull[];
    filters: DistributionFilters;
    settings: DistributionSettings;
    admin: { id: string; email: string | null };
    now?: number;
  }
): Promise<CommitResult> {
  const now = input.now ?? Date.now();
  const today = localDate(now);
  const { data: batch, error } = await sb
    .from("lead_distributions")
    .insert({
      created_by: input.admin.id,
      created_by_email: input.admin.email,
      filters: input.filters,
      per_client_per_day: input.settings.perClientPerDay,
      days: input.settings.days,
      max_clients_per_lead: input.settings.maxClientsPerLead,
      planned: input.plan.assignments.length,
    })
    .select("id")
    .single();
  if (error || !batch) throw new Error(`can't record the batch (is 0027 applied?): ${error?.message ?? "no row"}`);
  const distributionId = batch.id as string;
  const byId = new Map(input.leads.map((l) => [l.id, l]));
  const result: CommitResult = { distributionId, delivered: 0, scheduled: 0, skipped: 0, log: [] };

  for (const a of input.plan.assignments) {
    const lead = byId.get(a.leadId);
    if (!lead) {
      result.skipped++;
      continue;
    }
    const { data: row, error: aErr } = await sb
      .from("lead_assignments")
      .insert({
        distribution_id: distributionId,
        source_opportunity_id: lead.id,
        source_post_id: lead.source.source_post_id,
        user_id: a.userId,
        score: a.score,
        deliver_on: addDays(today, a.day),
      })
      .select("id")
      .single();
    if (aErr || !row) {
      // The unique index: somebody (another tab, an earlier batch) already gave it to them.
      result.skipped++;
      result.log.push(`skipped one for ${a.userId.slice(0, 8)}: ${aErr?.message ?? "no row"}`);
      continue;
    }
    if (a.day === 0) {
      const ok = await deliverOne(sb, { id: row.id as string, userId: a.userId, lead, note: a.note }, now);
      if (ok) result.delivered++;
      else result.skipped++;
    } else {
      result.scheduled++;
    }
  }
  // The note for scheduled days is rebuilt at delivery from the same rule.
  return result;
}

async function deliverOne(
  sb: SupabaseClient,
  a: { id: string; userId: string; lead: PoolLeadFull; note: string },
  now: number
): Promise<boolean> {
  const { data: opp, error } = await sb.from("opportunities").insert(copyRow(a.lead, a.userId, a.note)).select("id").single();
  if (error || !opp) return false;
  await sb
    .from("lead_assignments")
    .update({ opportunity_id: opp.id, delivered_at: new Date(now).toISOString() })
    .eq("id", a.id);
  // So the matcher's fairness and "at most N clients" rule see it too.
  if (a.lead.source.source_post_id) {
    await sb.from("lead_matches").insert({
      post_id: a.lead.source.source_post_id,
      user_id: a.userId,
      opportunity_id: opp.id,
      score: a.lead.score,
      rank: 1,
    });
  }
  return true;
}

/**
 * Lands the scheduled days that are due (deliver_on today or earlier, batch
 * not undone). Called by the hourly /api/cron/match-leads. Service role only.
 */
export async function deliverDueAssignments(
  sb: SupabaseClient,
  opts: { now?: number; limit?: number } = {}
): Promise<{ delivered: number; skipped: number; skippedReason?: string }> {
  const now = opts.now ?? Date.now();
  const { data, error } = await sb
    .from("lead_assignments")
    .select("id, distribution_id, source_opportunity_id, user_id")
    .is("delivered_at", null)
    .is("undone_at", null)
    .lte("deliver_on", localDate(now))
    .limit(opts.limit ?? 500);
  if (error) return { delivered: 0, skipped: 0, skippedReason: `lead_assignments: ${error.message}` };
  const due = (data ?? []) as Row[];
  if (due.length === 0) return { delivered: 0, skipped: 0 };

  const batchIds = [...new Set(due.map((d) => d.distribution_id as string))];
  const { data: batches } = await sb.from("lead_distributions").select("id, undone_at").in("id", batchIds);
  const undone = new Set(((batches ?? []) as Row[]).filter((b) => b.undone_at).map((b) => b.id as string));

  const sourceIds = [...new Set(due.map((d) => d.source_opportunity_id).filter(Boolean))] as string[];
  const { data: srcRows } = await sb.from("opportunities").select("user_id").in("id", sourceIds);
  const house = new Set(((srcRows ?? []) as Row[]).map((r) => r.user_id as string));
  const leads = new Map((await loadPool(sb, house, { maxAgeDays: 60, now, ids: sourceIds })).map((l) => [l.id, l]));

  const { data: profiles } = await sb
    .from("company_profiles")
    .select("user_id, trades, wanted_jobs, unwanted_jobs")
    .in("user_id", [...new Set(due.map((d) => d.user_id as string))]);
  const profileBy = new Map(((profiles ?? []) as Row[]).map((p) => [p.user_id as string, p]));

  let delivered = 0;
  let skipped = 0;
  for (const d of due) {
    const lead = d.source_opportunity_id ? leads.get(d.source_opportunity_id as string) : undefined;
    if (undone.has(d.distribution_id as string) || !lead) {
      await sb
        .from("lead_assignments")
        .update({ undone_at: new Date(now).toISOString(), undo_result: "cancelled" })
        .eq("id", d.id as string);
      skipped++;
      continue;
    }
    const p = profileBy.get(d.user_id as string);
    const note = noteFor(lead, {
      userId: d.user_id as string,
      label: "",
      trades: (p?.trades as string[] | null) ?? [],
      areas: [],
      wantedJobs: (p?.wanted_jobs as string | null) ?? "",
      unwantedJobs: (p?.unwanted_jobs as string | null) ?? "",
      status: "trial",
      recentLeads: 0,
      alreadyByDay: [],
    });
    if (await deliverOne(sb, { id: d.id as string, userId: d.user_id as string, lead, note }, now)) delivered++;
    else skipped++;
  }
  return { delivered, skipped };
}

export interface UndoResult {
  removed: number;
  cancelled: number;
  kept: number;
}

/**
 * Takes a batch back: scheduled days are cancelled, landed copies removed,
 * except copies the client already worked on (kept, and counted).
 */
export async function undoDistribution(
  sb: SupabaseClient,
  distributionId: string,
  admin: { id: string },
  now = Date.now()
): Promise<UndoResult> {
  const at = new Date(now).toISOString();
  const { data: batch, error } = await sb.from("lead_distributions").select("id, undone_at").eq("id", distributionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!batch) throw new Error("No such batch");
  if (batch.undone_at) return { removed: 0, cancelled: 0, kept: 0 };

  const { data: rows, error: rErr } = await sb
    .from("lead_assignments")
    .select("id, user_id, source_post_id, opportunity_id, delivered_at")
    .eq("distribution_id", distributionId)
    .is("undone_at", null);
  if (rErr) throw new Error(rErr.message);
  const list = (rows ?? []) as Row[];

  const copyIds = list.map((r) => r.opportunity_id).filter(Boolean) as string[];
  const copies = new Map<string, Row>();
  const emailed = new Set<string>();
  if (copyIds.length) {
    const { data: c } = await sb.from("opportunities").select("id, status, comment_sent_at, dm_sent_at").in("id", copyIds);
    for (const x of (c ?? []) as Row[]) copies.set(x.id as string, x);
    const { data: e } = await sb.from("lead_deliveries").select("opportunity_id").in("opportunity_id", copyIds);
    for (const x of (e ?? []) as Row[]) emailed.add(x.opportunity_id as string);
  }

  const result: UndoResult = { removed: 0, cancelled: 0, kept: 0 };
  for (const r of list) {
    const copyId = r.opportunity_id as string | null;
    let outcome: "removed" | "cancelled" | "kept";
    if (!r.delivered_at) outcome = "cancelled";
    else if (!copyId || !copies.has(copyId)) outcome = "removed"; // the client already deleted it
    else {
      const c = copies.get(copyId)!;
      if (copyIsUntouched(c as { status: string | null; comment_sent_at: string | null; dm_sent_at: string | null }, emailed.has(copyId))) {
        if (r.source_post_id) {
          await sb.from("lead_matches").delete().eq("post_id", r.source_post_id as string).eq("user_id", r.user_id as string).eq("opportunity_id", copyId);
        }
        const { error: dErr } = await sb.from("opportunities").delete().eq("id", copyId).eq("user_id", r.user_id as string);
        outcome = dErr ? "kept" : "removed";
      } else outcome = "kept";
    }
    await sb.from("lead_assignments").update({ undone_at: at, undo_result: outcome }).eq("id", r.id as string);
    result[outcome]++;
  }
  await sb
    .from("lead_distributions")
    .update({
      undone_at: at,
      undone_by: admin.id,
      undo_note: `removed ${result.removed}, cancelled ${result.cancelled}, kept ${result.kept}`,
    })
    .eq("id", distributionId);
  return result;
}

export interface BatchSummary {
  id: string;
  createdAt: string;
  by: string | null;
  perClientPerDay: number;
  days: number;
  planned: number;
  delivered: number;
  waiting: number;
  clients: number;
  undoneAt: string | null;
  undoNote: string | null;
}

export async function recentBatches(sb: SupabaseClient, limit = 15): Promise<BatchSummary[]> {
  const { data, error } = await sb
    .from("lead_distributions")
    .select("id, created_at, created_by_email, per_client_per_day, days, planned, undone_at, undo_note")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data?.length) return [];
  const ids = (data as Row[]).map((d) => d.id as string);
  const { data: rows } = await sb.from("lead_assignments").select("distribution_id, user_id, delivered_at, undone_at").in("distribution_id", ids);
  return (data as Row[]).map((d) => {
    const mine = ((rows ?? []) as Row[]).filter((r) => r.distribution_id === d.id);
    return {
      id: d.id as string,
      createdAt: d.created_at as string,
      by: (d.created_by_email as string | null) ?? null,
      perClientPerDay: d.per_client_per_day as number,
      days: d.days as number,
      planned: d.planned as number,
      delivered: mine.filter((r) => r.delivered_at && !r.undone_at).length,
      waiting: mine.filter((r) => !r.delivered_at && !r.undone_at).length,
      clients: new Set(mine.map((r) => r.user_id)).size,
      undoneAt: (d.undone_at as string | null) ?? null,
      undoNote: (d.undo_note as string | null) ?? null,
    };
  });
}

// ── one call for the preview and the confirm ─────────────────────────────

export interface PreparedDistribution {
  filters: DistributionFilters;
  settings: DistributionSettings;
  clients: ClientOverview[];
  chosen: ClientOverview[];
  matching: PoolLeadFull[];
  plan: DistributionPlan;
}

/**
 * Loads everything and works out who gets what. The confirm button calls this
 * again rather than trusting the preview it was shown, so a lead somebody else
 * handed out in the meantime is not handed out twice.
 *
 * `clientIds` "all" = every client with a trade and an area whose trial has
 * not ended without paying (the matcher's rule). An ended trial can still be
 * ticked by name.
 */
export async function prepareDistribution(
  sb: SupabaseClient,
  body: { filters?: Record<string, unknown>; settings?: Record<string, unknown>; clientIds?: unknown },
  now = Date.now()
): Promise<PreparedDistribution> {
  const filters = normalizeFilters(body.filters);
  const settings = normalizeSettings(body.settings);
  const { clients, house } = await loadClients(sb, { now });
  const pool = await loadPool(sb, house, { maxAgeDays: filters.maxAgeDays, now });
  const matching = filterLeads(pool, filters, now) as PoolLeadFull[];

  const wanted = Array.isArray(body.clientIds) ? new Set(body.clientIds.filter((x): x is string => typeof x === "string")) : null;
  const chosen = clients.filter((c) =>
    wanted ? wanted.has(c.userId) : !c.missingSetup && c.status !== "trial-ended"
  );
  const plan = planDistribution(matching, chosen.map((c) => toPlanClient(c, settings.days, now)), settings);
  return { filters, settings, clients, chosen, matching, plan };
}

export function tradeLabel(id: string | null): string {
  return id ? findAgentTemplate(id)?.label ?? id : "Unknown trade";
}

export function placeLabel(l: Pick<PoolLead, "city" | "areaId" | "placeFrom">): string {
  const where = l.city ?? (l.areaId ? findServiceArea(l.areaId)?.name ?? l.areaId : null);
  if (!where) return "Area unknown";
  return l.placeFrom === "group" ? `${where} (group)` : l.placeFrom === "agent" ? `${where} (agent area)` : where;
}
