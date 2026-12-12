import { PILOT } from "@/lib/pilot-plans"
import { Check, Gem, Sparkles, Clock, TriangleAlert, Radar, PenLine, Wand2, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { PlanOptions, PlanDetails } from "@/components/plans/plan-options"
import { createClient } from "@/lib/supabase/server"
import { getSubscriptionSummary, getPlan, getSourceCapacity } from "@/lib/entitlement"
import { PLAN_ALLOWANCES, CREDIT_COSTS } from "@/lib/credits"
import { packRateFor, packsEnabled, formatCad, isPackSize } from "@/lib/credit-packs"
import { BuyCredits } from "@/components/billing/buy-credits"
import Link from "next/link"
import { highlightLimit } from "@/lib/lead-digest"
import { formatDate } from "@/lib/format-date"
import { FREE_TRIAL_DAYS } from "@/lib/free-trial"
import {
  CARD_TRIAL_DAYS,
  PLAN_PRICES,
  type PaidPlan,
  firstChargeDate,
  isPaidPlan,
  renewalSentence,
  stripeApiReady,
  subscriptionCheckoutReady,
  trialOffer,
  type TrialOffer,
} from "@/lib/card-trial"
import { getLiveSubscription, type LiveSubscription } from "@/lib/stripe"
import { ManageSubscription } from "@/components/billing/manage-subscription"

/** What came back from Stripe Checkout or a refused checkout, as a banner. */
const CHECKOUT_NOTICES: Record<string, string> = {
  unavailable: "Card checkout is unavailable right now. Your account is saved and nothing was charged.",
  ineligible: "We could not confirm another free trial. Review the regular plan price before continuing.",
  failed: "Checkout couldn't start just now. Nothing was charged — try again in a minute.",
  busy: "Too many checkout attempts in a row. Wait a few minutes and try again.",
  already: "You already have a plan, so a second checkout was stopped. Manage it below.",
}

export const dynamic = "force-dynamic"

// Show plans first for prospects and account controls first for subscribers.

const PLAN_LABEL: Record<string, string> = { trial: "Free trial", weekly: "Weekly", monthly: "Monthly" }

const CREDIT_USES = [
  { icon: PenLine, label: "Draft or redraft one reply", cost: CREDIT_COSTS.draftGeneration },
  { icon: Wand2, label: "Set up an agent with AI", cost: CREDIT_COSTS.agentSetup },
  { icon: Sparkles, label: "AI shortlist of groups to join", cost: CREDIT_COSTS.groupRecommendations },
  { icon: Search, label: "Search Facebook live for groups", cost: CREDIT_COSTS.discoverGroups },
]

export default async function BillingPage(props: {
  searchParams: Promise<{ purchased?: string; started?: string; checkout?: string; trial?: string }>
}) {
  const { purchased, started, checkout } = await props.searchParams
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const [subscription, plan, capacity, creditsRow, subRow] = await Promise.all([
    getSubscriptionSummary(supabase, user.id),
    getPlan(supabase, user.id),
    getSourceCapacity(supabase, user.id),
    supabase.from("user_credits").select("balance, plan").eq("user_id", user.id).maybeSingle(),
    supabase
      .from("subscriptions")
      .select("stripe_customer_id, stripe_subscription_id")
      .eq("user_id", user.id)
      .maybeSingle(),
  ])

  const checkoutReady = subscriptionCheckoutReady()
  const apiReady = stripeApiReady()
  const subscriptionId = (subRow.data?.stripe_subscription_id as string | null | undefined) ?? null
  const customerId = (subRow.data?.stripe_customer_id as string | null | undefined) ?? null
  // Asked of Stripe only when there is a plan to manage: it is the one place
  // that knows whether a cancel is already scheduled.
  const live: LiveSubscription | null =
    apiReady && subscriptionId && subscription.state !== "free" ? await getLiveSubscription(subscriptionId) : null
  const cancelScheduled = !!live?.cancelAtPeriodEnd
  const endsAt =
    (subscription.state === "trialing" ? (live?.trialEnd ?? subscription.periodEnd) : (live?.periodEnd ?? subscription.periodEnd)) ??
    null

  // What a checkout from this page would give them. The checkout route makes
  // the final call (it also asks Stripe about this email); this is for the
  // sentence beside each button, so it never promises a trial they won't get.
  const ft = subscription.freeTrial
  const offer: TrialOffer = trialOffer({
    hadSubscription: !!subscriptionId || checkout === "ineligible",
    cardRequired: !!ft?.cardRequired,
    noCardTrial: ft && !ft.cardRequired ? { endsAt: ft.endsAt } : null,
  })
  const paying = subscription.state === "trialing" || subscription.state === "active" || subscription.state === "past_due"
  const planAction = (id: PaidPlan) => {
    if (paying || id === plan || !checkoutReady) return undefined
    return {
      label: offer.kind === "days" ? "Start 7-day free trial" : offer.kind === "until" ? "Add card" : "Choose " + id,
      href: "/api/checkout?plan=" + id + (offer.kind === "days" ? "&offer=7days" : ""),
      terms: renewalSentence(id, offer, formatDate),
    }
  }
  const checkoutNotice = checkout ? CHECKOUT_NOTICES[checkout] : undefined

  const balance = creditsRow.data?.balance ?? 0
  const allowance = PLAN_ALLOWANCES[creditsRow.data?.plan ?? plan] ?? PLAN_ALLOWANCES.trial
  const pct = allowance > 0 ? Math.max(0, Math.min(100, (balance / allowance) * 100)) : 0
  const planName = PLAN_LABEL[plan] ?? plan
  const packRate = packRateFor(plan)
  const purchasedCredits = Number(purchased)
  const trialInfo = paying
    ? "You already have a subscription. To switch plans, cancel your current subscription first and wait for it to end."
      : offer.kind === "days"
        ? `Each plan starts with ${offer.days} days free. Your card is charged automatically when the trial ends unless you cancel.`
        : offer.kind === "until"
          ? `Add a card now and you still aren't charged until your free trial ends on ${formatDate(offer.end)}.`
          : "Your first payment is due at checkout. No additional trial applies."

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {isPackSize(purchasedCredits) && (
        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm">
          <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <div className="font-medium">Back from checkout</div>
            <div className="text-muted-foreground">
              Your {purchasedCredits} credits appear once Stripe confirms payment. Refresh in a moment to check your balance.
            </div>
          </div>
        </div>
      )}

      {isPaidPlan(started) && subscription.state === "free" && (
        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm">
          <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <div className="font-medium">Card saved.</div>
            <div className="text-muted-foreground">
              Your {started} plan is being switched on — refresh in a moment if it doesn&apos;t show yet.
            </div>
          </div>
        </div>
      )}

      {checkoutNotice && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm" role="status">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>{checkoutNotice}</div>
        </div>
      )}

      <h1 className="sr-only">Plan and credits</h1>
      {!paying && <PlanOptions
        current={plan} eligible={offer.kind === "days"} unavailable={!checkoutReady}
        actions={{weekly: planAction("weekly"), monthly: planAction("monthly")}}
        trialInfo={trialInfo}
      />}
      <div id="account" className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-heading text-2xl font-bold tracking-tight">Your plan and credits</h2>
        <a href="#comparison" className="text-sm font-medium underline underline-offset-4">Compare plans</a>
      </div>
      {/* ── Where you stand ─────────────────────────────────────────────── */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="rounded-3xl bg-blue-50 dark:bg-[#0c1d39] dark:[--border:#334868] dark:[--muted-foreground:#c3d1e9]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Your plan
              <PlanState state={subscription.state} />
            </CardTitle>
            <CardDescription>
              {subscription.state === "free" &&
                (subscription.freeTrial?.cardRequired && offer.kind === "days" && checkoutReady
                  ? `Start your ${CARD_TRIAL_DAYS}-day free trial by picking a plan above and adding a card. Nothing is charged until ${formatDate(firstChargeDate(offer))}, and you can cancel here before then.`
                  : subscription.freeTrial?.cardRequired
                    ? trialInfo
                    : subscription.freeTrial?.ended
                    ? `Your ${FREE_TRIAL_DAYS}-day free trial has ended, so scanning and drafting are paused. Pick a plan above to pick up where you left off — everything you found is still here.`
                    : subscription.freeTrial
                      ? `You're on the free trial until ${formatDate(subscription.freeTrial.endsAt)}. No card needed until then — pick a plan above whenever you're ready to keep going after it.`
                      : "You're on the free plan. Pick a plan above when you want credits every period and the groups that come with it.")}
              {subscription.state === "trialing" &&
                (cancelScheduled
                  ? `Your trial ends ${endsAt ? `on ${formatDate(endsAt)}` : "soon"} and you won't be charged.`
                  : `Your ${planName.toLowerCase()} plan starts billing ${
                      endsAt ? `on ${formatDate(endsAt)}` : "when the trial ends"
                    }${subscription.plan && isPaidPlan(subscription.plan) ? ` at ${PLAN_PRICES[subscription.plan].long}` : ""}. ${
                      apiReady ? "Cancel below before then and you won't be charged." : "Cancel any time from the email Stripe sent you."
                    }`)}
              {subscription.state === "active" &&
                (cancelScheduled
                  ? `Cancelled — your plan stays on until ${endsAt ? formatDate(endsAt) : "the end of this period"}.`
                  : `Renews ${endsAt ? formatDate(endsAt) : "each period"}. ${apiReady ? "Cancel any time below." : "Manage or cancel from the email Stripe sent you."}`)}
              {subscription.state === "past_due" &&
                `Your last payment failed and Stripe is retrying. ${apiReady ? "Update your card below" : "Update your card from the email Stripe sent you"} — everything keeps working in the meantime.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <span className="font-heading text-3xl font-semibold text-blue-700 dark:text-[#74f5cf]">{planName}</span>
              {paying && isPaidPlan(subscription.plan) && (
                <span className="text-sm text-muted-foreground">
                  {PLAN_PRICES[subscription.plan].long}
                </span>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-border p-3">
                <dt className="text-xs text-muted-foreground">Monitored groups</dt>
                <dd className="mt-0.5 font-medium tabular-nums">
                  {capacity.unlimited ? `${capacity.used} · no limit` : `${capacity.used} of ${capacity.limit}`}
                </dd>
              </div>
              <div className="rounded-lg border border-border p-3">
                <dt className="text-xs text-muted-foreground">Credits per period</dt>
                <dd className="mt-0.5 font-medium tabular-nums">
                  {plan === "trial" ? `${PLAN_ALLOWANCES.trial} once` : `${allowance} / ${plan === "weekly" ? "week" : "month"}`}
                </dd>
              </div>
            </dl>
            {isPaidPlan(plan) && (
              <Link href="/delivery" className="text-sm font-medium text-brand hover:underline">
                Set up morning delivery · Up to {highlightLimit(plan)} highlights per email →
              </Link>
            )}
            {capacity.unlimited && (
              <p className="text-xs text-muted-foreground">
                This account has admin / pool access, so the group limit doesn&apos;t apply to it.
              </p>
            )}
            {apiReady && paying && subscriptionId && (
              <ManageSubscription
                trialing={subscription.state === "trialing"}
                cancelScheduled={cancelScheduled}
                endsAtLabel={endsAt ? formatDate(endsAt) : null}
                hasCustomer={!!customerId}
              />
            )}
          </CardContent>
        </Card>

        <Card className="rounded-3xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Gem className="size-4 text-brand" />
              Credits
            </CardTitle>
            <CardDescription>{isPaidPlan(plan) ? `Up to ${PILOT[plan].daily} new leads a day and ${PILOT[plan].leads} per billing period.` : "Weekly and Monthly charge 5 credits per new lead."} Sending a reply from your own account is free.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div>
              <div className="flex items-baseline justify-between">
                <span className="font-heading text-3xl font-semibold tabular-nums">{balance.toLocaleString("en-CA")}</span>
                <span className="text-sm text-muted-foreground">Available credits</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-blue-600" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {cancelScheduled
                  ? "Your plan is set to end. Bought packs never expire."
                  : paying && subscription.periodEnd
                    ? `${allowance} more arrive ${formatDate(subscription.periodEnd)}. Bought packs never expire.`
                    : "Trial credits don't renew. A plan adds credits every period. A pack adds them now."}
              </p>
            </div>
            <ul className="flex flex-col gap-1.5 text-sm">
              {[isPaidPlan(plan) ? { icon: Radar, label: "New lead delivered", cost: CREDIT_COSTS.lead } : { icon: Radar, label: "Legacy scan of up to 100 posts", cost: CREDIT_COSTS.scanBatch }, ...CREDIT_USES].map(({ icon: Icon, label, cost }) => (
                <li key={label} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Icon className="size-3.5 shrink-0" />
                    {label}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {cost} credit{cost === 1 ? "" : "s"}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* ── Buy more ────────────────────────────────────────────────────── */}
      <Card className="rounded-3xl">
        <CardHeader>
          <CardTitle>Buy more credits · CAD</CardTitle>
          <CardDescription>
            Extra credits do not increase lead limits. Packs on the {planName.toLowerCase()} plan are {formatCad(packRate)} a
            credit{plan !== "monthly" ? " — the monthly plan gets the cheapest packs" : ""}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BuyCredits centsPerCredit={packRate} planLabel={planName.toLowerCase()} enabled={packsEnabled()} />
        </CardContent>
      </Card>

      <PlanDetails subscribed={paying}
          trialInfo={trialInfo}
          cancellationInfo={apiReady
            ? "Use the cancellation control under Your plan. Cancel before the trial ends to avoid the first charge. For a paid subscription, access continues until the end of your billing period."
            : "Use the link in your Stripe email to manage or cancel your subscription. Cancel before your trial ends to avoid the first charge."}
        />

    </div>
  )
}

function PlanState({ state }: { state: "free" | "trialing" | "active" | "past_due" }) {
  if (state === "trialing")
    return (
      <Badge variant="secondary" className="gap-1">
        <Clock className="size-3" /> Trial
      </Badge>
    )
  if (state === "active") return <Badge variant="success">Active</Badge>
  if (state === "past_due")
    return (
      <Badge variant="warning" className="gap-1">
        <TriangleAlert className="size-3" /> Payment failed
      </Badge>
    )
  return null
}
