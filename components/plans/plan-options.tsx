import { PILOT, draftBudget } from "@/lib/pilot-plans"
import { ArrowRight, Check, Plus } from "lucide-react"
import { CARD_TRIAL_DAYS, PLAN_PRICES, type PaidPlan } from "@/lib/card-trial"
import { formatCad, packRateFor, planCentsPerCredit } from "@/lib/credit-packs"
import { CREDIT_COSTS, PLAN_ALLOWANCES } from "@/lib/credits"
import { ACTIVE_SOURCE_LIMITS, SCAN_POST_LIMITS } from "@/lib/entitlement"
import styles from "./launch.module.css"
import { LaunchBanner } from "./launch-banner"
import { UsageEstimate } from "./usage-estimate"
import { highlightLimit } from "@/lib/lead-digest"

type Action = {
  label: string
  href: string
  terms: string
}


type Props = {
  actions: Partial<Record<PaidPlan, Action>>
  current?: string
  eligible?: boolean
  trialInfo: string
  cancellationInfo: string
  unavailable?: boolean
}

const weekly = PLAN_PRICES.weekly
const monthly = PLAN_PRICES.monthly
const fourWeeks = 4 * weekly.cents
const saving = fourWeeks - monthly.cents
const amount = (cents: number) => `$${cents / 100}`
const count = (value: number) => value.toLocaleString("en-CA")

const ids = ["weekly", "monthly"] as const

export function OfferStrip({ action, dashboard }: { action?: Action; dashboard?: boolean }) {
  return <LaunchBanner saving={saving / 100} weeklyTotal={fourWeeks / 100} monthly={monthly.cents / 100}
    weeklyCredits={4 * PLAN_ALLOWANCES.weekly} monthlyCredits={PLAN_ALLOWANCES.monthly}
    href={dashboard ? "/billing#pricing" : action?.href} label={action ? action.label + " · Monthly" : undefined} terms={action?.terms} />
}

function CoverageArt({ wide }: { wide: boolean }) {
  return (
    <svg className={styles.art} viewBox="0 0 240 168" fill="none" aria-hidden>
      {Array.from({length: 19}, (_, i) => (
        <path key={i} d="M-85 30C-76 -17 -34 -59 -2 -51S25 -75 64 -58S102 -2 74 21S52 46 5 59S-94 82 -85 30Z"
          transform={`translate(174 30) rotate(-24) scale(${.22+i*.104})`}
          stroke="currentColor" vectorEffect="non-scaling-stroke" opacity={.46-i*.023} />
      ))}
      {(wide ? [[107,55],[175,32],[202,89]] : [[175,32]]).map(([x,y]) =>
        <g key={x} transform={`translate(${x} ${y})`}>
          <circle r="13" fill="currentColor" opacity=".16"/><circle r="5" fill="currentColor"/>
        </g>)}
    </svg>
  )
}

export function PlanOptions({ actions, current, eligible, trialInfo, unavailable }: Omit<Props,"cancellationInfo">) {
  const Heading = current ? "h2" : "h1"
  return (
    <section id="pricing" className={styles.shell} aria-label="Plans">
      {current && <OfferStrip action={actions.monthly} />}
      <div className={styles.body}>
        <div className={styles.title}>
          <Heading>{eligible ? <>Your first <em>7 days are free.</em></> : <>Find your next <em>local job.</em></>}</Heading>
          <p>{eligible ? "Track local requests and draft replies with AI. Card required. Cancel anytime. Cancel before day 8 to pay nothing." : trialInfo}</p>
          {unavailable && <p role="status">Card checkout is unavailable on this deployment. No payment has been taken.</p>}
        </div>
        <div className={styles.grid}>
          {ids.map(id => {
            const price = PLAN_PRICES[id]
            const action = actions[id]
            const wide = id === "monthly"
            const name = wide ? "Monthly" : "Weekly"
            return <article id={"plan-" + id} key={id} className={styles.card} data-featured={wide}>
              <CoverageArt wide={wide} />
              <h3>{name} {wide && <span className={styles.badge}>SAVE {amount(saving)}</span>}</h3>
              <p className={styles.price}>{amount(price.cents)} <small>USD / {price.interval}</small></p>
              <p className={styles.intro}>{wide ? <>Save {amount(saving)} vs. four weekly payments.</> : "Pay one week at a time."}</p>
              {action ? <>
                <a href={action.href} className={styles.cta} aria-label={action.label + " for " + name}>{action.label}<ArrowRight size={18} aria-hidden /></a>
                <p className={styles.terms}>{action.terms}</p>
              </> : <button className={styles.cta} disabled style={{opacity:.6}}>Checkout unavailable</button>}
              <ul>{[
                "Up to " + PILOT[id].daily + " leads a day · " + PILOT[id].leads + " per " + price.interval,
                count(PLAN_ALLOWANCES[id]) + " credits per " + price.interval,
                "Room for " + draftBudget(id) + " AI drafts at the lead limit¹",
                "Monitor up to " + ACTIVE_SOURCE_LIMITS[id] + " groups",
                "Scan up to " + count(SCAN_POST_LIMITS[id]) + " posts per run",
              ].map(item => <li key={item}><Check size={16} aria-hidden/>{item}</li>)}</ul>
            </article>
          })}
        </div>
        <p className="mt-5 text-center text-sm text-zinc-300">¹ Each new lead uses {CREDIT_COSTS.lead} credits. Each AI draft or rewrite uses {CREDIT_COSTS.draftGeneration}. Other tools share your balance. Local demand varies.</p>
        <div className={styles.links}>
          <a href="#comparison">Compare all features</a>
          {current ? <a href="#account">Your plan and credits</a> : <a href="/scan">Try a free local scan</a>}
          <a href="#plan-faq">Trial and cancellation</a>
        </div>
      </div>
    </section>
  )
}

const rows = ["Price (USD)", "Daily lead limit", "Leads per billing period", "Morning highlights", "Credits", "Groups at once", "Posts per run", "AI drafts", "Cost per included credit (USD)", "Top-up per credit (CAD)"]
export function PlanDetails({ trialInfo, cancellationInfo, subscribed }: Pick<Props,"trialInfo"|"cancellationInfo"> & {subscribed?: boolean}) {
  const plans = ids.map(id => ({id, name: id === "weekly" ? "Weekly" : "Monthly"}))
  const columns = ids.map(id => [
    PLAN_PRICES[id].short, PILOT[id].daily, PILOT[id].leads, "Up to " + highlightLimit(id), count(PLAN_ALLOWANCES[id]) + "/" + PLAN_PRICES[id].interval,
    ACTIVE_SOURCE_LIMITS[id], count(SCAN_POST_LIMITS[id]), "Yes", planCentsPerCredit(id)?.toFixed(1) + "¢", formatCad(packRateFor(id)),
  ])
  const questions = [
    ["How does the free trial work?", trialInfo],
    ["What uses credits?", `On Weekly and Monthly, each unique lead delivered costs ${CREDIT_COSTS.lead} credits. A scan with no new matches costs nothing. Each AI draft or rewrite uses ${CREDIT_COSTS.draftGeneration} credit. Sending a reply yourself is free. Unused credits roll over while your subscription stays active.`],
    ["How many leads will I get?", "Weekly allows up to 3 new leads a day and 20 per week. Monthly allows up to 5 a day and 100 per month. Days reset at midnight UTC. Top-ups do not raise these limits. Availability depends on local demand."],
    ["Do I need to connect my accounts?", "You can run a free scan without connecting anything. To monitor your own Facebook, LinkedIn, Nextdoor or X sources, sign in to the platforms you want to use."],
    ["How do I cancel?", cancellationInfo],
  ]

  return (
    <div className="space-y-12">
      <UsageEstimate subscribed={subscribed} />
      <section id="comparison" className="scroll-mt-6">
        <h2 className="font-heading text-2xl font-bold tracking-tight">Compare plans</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed">
          Four weekly payments total {amount(fourWeeks)} and include {count(PLAN_ALLOWANCES.weekly * 4)} credits.
          One monthly payment is {amount(monthly.cents)} for {count(PLAN_ALLOWANCES.monthly)} credits.
          You save {amount(saving)} and get {PLAN_ALLOWANCES.monthly - PLAN_ALLOWANCES.weekly * 4} more credits.
        </p>
        <table aria-label="Plan prices and limits" className="mt-5 w-full table-fixed text-center text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-current/25">
              <th scope="col" className="w-[30%] py-3 text-left">Feature</th>
              {plans.map((plan) => <th scope="col" key={plan.id}>{plan.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row} className="border-b border-current/15">
                <th scope="row" className="py-3 pr-1 text-left font-medium">{row}</th>
                {columns.map((column, j) => (
                  <td key={plans[j].id} className="px-1 wrap-anywhere tabular-nums">{column[i]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section id="plan-faq" className="mx-auto max-w-3xl">
        <h2 className="mb-4 font-heading text-2xl font-bold tracking-tight">Frequently asked questions</h2>
        {questions.map(([question, answer]) => (
          <details key={question} className="group border-b border-current/20">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-medium [&::-webkit-details-marker]:hidden">
              {question}
              <Plus aria-hidden className="size-5 shrink-0 group-open:rotate-45 motion-safe:transition-transform" />
            </summary>
            <p className="max-w-2xl pb-5 text-sm leading-6">{answer}</p>
          </details>
        ))}
      </section>
    </div>
  )
}


export function publicPlanAction(plan: PaidPlan): Action {
  return {
    label: "Start " + CARD_TRIAL_DAYS + "-day free trial",
    href: "/signup?next=" + encodeURIComponent("/api/checkout?plan=" + plan + "&offer=7days"),
    terms: "Card required. Eligible new customers pay $0 today, then " + PLAN_PRICES[plan].short + " USD automatically unless cancelled.",
  }
}
