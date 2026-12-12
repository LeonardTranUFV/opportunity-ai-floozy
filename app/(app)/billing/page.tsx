import { Check, Gem, Sparkles, Clock, TriangleAlert, Radar, PenLine, Wand2, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { PlanOptions } from "@/components/plans/plan-options"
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

/**
 * The plan page for someone already signed in.
 *
 * Until this existed, every "Upgrade" and every click on the credit bar led
 * to /pricing — the public funnel, with "See the leads before your
 * competitors even look" and a "Run my free scan" button — shown to a
 * customer who had already run the scan, made the account, and possibly
 * paid. What they wanted was three things: what plan am I on, how many
 * credits do I have, and how do I get more. This page answers those in that
 * order and nothing else.
 *
 * Plans still check out through the payment links in /api/checkout; packs go
 * through /api/credits/checkout. Prices shown here are display copies of the
 * ones on /pricing and in Stripe — change them there first.
 */

const PLAN_LABEL: Record<string, string> = { trial: "Free trial", weekly: "Weekly", monthly: "Monthly" }

const CREDIT_USES = [
  { icon: Radar, label: "Scan a batch of up to 100 posts", cost: CREDIT_COSTS.scanBatch },
  { icon: PenLine, label: "Draft or redraft one reply", cost: CREDIT_COSTS.draftGeneration },
  { icon: Wand2, label: "Set up an agent with AI", cost: CREDIT_COSTS.agentSetup },
  { icon: Sparkles, label: "AI shortlist of groups to join", cost: CREDIT_COSTS.groupRecommendations },
  { icon: Search, label: "Search Facebook live for groups", cost: CREDIT_COSTS.discoverGroups },
]

export default async function BillingPage(props: {
  searchParams: Promise<{ purchased?: string; started?: string; checkout?: string; trial?: string }>
}) {
  const { purchased, started, checkout, trial } = await props.searchParams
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
  const ctaLabel = (name: string) =>
    !apiReady
      ? `Choose ${name.toLowerCase()}`
      : offer.kind === "days"
        ? `Start ${offer.days}-day free trial`
        : offer.kind === "until"
          ? `Add card · free until ${formatDate(offer.end)}`
          : `Choose ${name.toLowerCase()}`
  const paying = subscription.state === "trialing" || subscription.state === "active" || subscription.state === "past_due"
  const fromSocial = user.user_metadata?.oa_funnel === "start"
  const planAction = (id: PaidPlan) => {
    if (paying || id === plan || (fromSocial && !apiReady)) return undefined
    return {
      label: ctaLabel(id),
      href: `/api/checkout?plan=${id}${apiReady && offer.kind === "days" ? "&offer=7days" : ""}`,
      terms: apiReady
        ? renewalSentence(id, offer, formatDate)
        : `3 days free after adding a card, then ${PLAN_PRICES[id].long} automatically until cancelled. Cancel using your Stripe email before the trial ends to avoid a charge.`,
    }
  }
  const checkoutNotice = checkout ? CHECKOUT_NOTICES[checkout] : undefined

  const showOffer = trial === "start" && !paying && offer.kind === "days" && apiReady && ft?.cardRequired
  const balance = creditsRow.data?.balance ?? 0
  const allowance = PLAN_ALLOWANCES[creditsRow.data?.plan ?? plan] ?? PLAN_ALLOWANCES.trial
  const pct = allowance > 0 ? Math.max(0, Math.min(100, (balance / allowance) * 100)) : 0
  const planName = PLAN_LABEL[plan] ?? plan
  const packRate = packRateFor(plan)
  const purchasedCredits = Number(purchased)
  const trialInfo = paying
    ? "You already have a subscription. To switch plans, cancel your current subscription first and wait for it to end."
    : !apiReady
      ? fromSocial ? "Card checkout is not available yet." : "Paid plans include a 3-day trial from the day you add your card."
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

      {showOffer && (
        <section className="rounded-3xl border border-blue-200 bg-blue-50 p-6 text-slate-950 sm:p-8">
          <p className="text-sm font-semibold text-blue-700">Account created · Step 2 of 2</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight">Start your seven free days</h2>
          <p className="mt-3 max-w-xl text-sm leading-6">
            Add your card securely with Stripe. Pay $0 today, then CAD {PLAN_PRICES.monthly.short} automatically
            until you cancel. Cancel in Billing before your trial ends to pay nothing.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-5">
            <a href="/api/checkout?plan=monthly&offer=7days" className="rounded-full bg-blue-700 px-6 py-3 font-semibold text-white hover:bg-blue-800">
              Continue to secure checkout
            </a>
            <a href="#pricing" className="text-sm font-medium underline underline-offset-4">Compare plans</a>
          </div>
        </section>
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-bold tracking-tight">Plan and credits</h1>
        <a href="#pricing" className="text-sm font-medium underline underline-offset-4">Compare plans</a>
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
                (subscription.freeTrial?.cardRequired
                  ? `Start your ${CARD_TRIAL_DAYS}-day free trial by picking a plan below and adding a card. Nothing is charged until ${formatDate(firstChargeDate(offer))}, and you can cancel here before then.`
                  : subscription.freeTrial?.ended
                    ? `Your ${FREE_TRIAL_DAYS}-day free trial has ended, so scanning and drafting are paused. Pick a plan below to pick up where you left off — everything you found is still here.`
                    : subscription.freeTrial
                      ? `You're on the free trial until ${formatDate(subscription.freeTrial.endsAt)}. No card needed until then — pick a plan below whenever you're ready to keep going after it.`
                      : "You're on the free plan. Pick a plan below when you want credits every period and the groups that come with it.")}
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
            <CardDescription>Only AI actions cost credits. Sending a reply from your own account is free.</CardDescription>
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
              {CREDIT_USES.map(({ icon: Icon, label, cost }) => (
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
          <CardTitle>Buy more credits</CardTitle>
          <CardDescription>
            Top up without changing your plan. Packs on the {planName.toLowerCase()} plan are {formatCad(packRate)} a
            credit{plan !== "monthly" ? " — the monthly plan gets the cheapest packs" : ""}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BuyCredits centsPerCredit={packRate} planLabel={planName.toLowerCase()} enabled={packsEnabled()} />
        </CardContent>
      </Card>

      <section id="pricing" aria-label="Available plans" className="scroll-mt-5 pt-4">
        <div className="mx-auto mb-6 max-w-2xl text-center">
          <h2 className="font-heading text-3xl font-bold tracking-tight">Choose your coverage</h2>
          <p className="mt-2 text-sm leading-relaxed text-balance text-muted-foreground">
            Prices in CAD. {trialInfo}
          </p>
        </div>
        <PlanOptions
          firstCard={ft?.cardRequired ? undefined : "trial"}
          current={plan}
          trialEnded={ft?.ended}
          actions={{ weekly: planAction("weekly"), monthly: planAction("monthly") }}
          trialInfo={trialInfo}
          cancellationInfo={apiReady
            ? "Use the cancellation control under Your plan. Cancel before the trial ends to avoid the first charge. For a paid subscription, access continues until the end of your billing period."
            : "Use the link in your Stripe email to manage or cancel your subscription. Cancel before your trial ends to avoid the first charge."}
        />
      </section>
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
