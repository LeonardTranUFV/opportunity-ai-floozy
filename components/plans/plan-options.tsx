import { ArrowRight, Check, Plus } from "lucide-react"
import { CARD_TRIAL_DAYS, PLAN_PRICES, type PaidPlan } from "@/lib/card-trial"
import { formatCad, packRateFor, planCentsPerCredit } from "@/lib/credit-packs"
import { CREDIT_COSTS, PLAN_ALLOWANCES } from "@/lib/credits"
import { ACTIVE_SOURCE_LIMITS, SCAN_POST_LIMITS } from "@/lib/entitlement"
import { FREE_TRIAL_DAYS } from "@/lib/free-trial"
import { PlanFinder } from "./plan-finder"
import { UsageEstimate } from "./usage-estimate"
import { highlightLimit } from "@/lib/lead-digest"

type PlanId = PaidPlan | "trial" | "scan"

type Action = {
  label: string
  href: string
  terms: string
}

type Plan = {
  id: PlanId
  name: string
  price: string
  period: string
  intro: string
  features: string[]
  action?: Action
}

type Props = {
  actions: Partial<Record<PaidPlan, Action>>
  current?: string
  trialEnded?: boolean
  firstCard?: "scan" | "trial"
  trialInfo: string
  cancellationInfo: string
}

const weekly = PLAN_PRICES.weekly
const monthly = PLAN_PRICES.monthly
const fourWeeks = 4 * weekly.cents
const saving = fourWeeks - monthly.cents
const amount = (cents: number) => `$${cents / 100}`
const count = (value: number) => value.toLocaleString("en-CA")
const savingsLine = `${amount(saving)} less than four weekly payments`
const groups = ACTIVE_SOURCE_LIMITS

const scan: Plan = {
  id: "scan",
  name: "Free scan",
  price: "$0",
  period: "one search",
  intro: "See what people near you have been asking for before you sign up.",
  features: [
    "Search by trade and city",
    "Look back over the past 90 days",
    "Preview ranked requests",
    "No social accounts to connect",
  ],
  action: { label: "Run my free scan", href: "/scan", terms: "No account or credit card required." },
}

const trial: Plan = {
  id: "trial",
  name: "Free trial",
  price: "$0",
  period: `for ${FREE_TRIAL_DAYS} days`,
  intro: "Try the tools with your own groups before starting a paid plan.",
  features: [
    `${PLAN_ALLOWANCES.trial} credits once`,
    `Monitor up to ${groups.trial} groups`,
    "Scan posts and draft replies",
    "No card needed for this trial",
  ],
}

function paidPlan(id: PaidPlan, action?: Action): Plan {
  const price = PLAN_PRICES[id]
  const isWeekly = id === "weekly"
  return {
    id,
    name: isWeekly ? "Weekly" : "Monthly",
    price: amount(price.cents),
    period: `per ${price.interval}`,
    intro: isWeekly
      ? "Fill a gap in your schedule and decide each week whether to keep going."
      : "Cover more areas with unlimited agents and priority setup help.",
    features: [
      `Up to ${highlightLimit(id)} highlights per morning email`,
      `${count(PLAN_ALLOWANCES[id])} credits per ${price.interval}`,
      `Monitor up to ${groups[id]} groups`,
      `Scan up to ${count(SCAN_POST_LIMITS[id])} posts per run`,
      "AI drafts you can edit and send",
    ],
    action,
  }
}

function PlanContent({ plan, current, trialEnded }: { plan: Plan; current: boolean; trialEnded?: boolean }) {
  const { name, price, period, intro, features, action } = plan
  return (
    <>
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-heading text-xl font-semibold tracking-tight">{name}</h3>
          {current && (
            <span className="text-sm font-medium text-[#74f5cf]">
              {trialEnded ? "Trial ended" : "Current plan"}
            </span>
          )}
        </div>
        <p className="mt-4 flex items-baseline gap-2">
          <span className="font-heading text-5xl font-bold tracking-[-0.055em]">{price}</span>
          <span className="text-sm text-[#bfcee6]">{period}</span>
        </p>
        <p className="mt-3 text-sm leading-relaxed text-pretty text-[#cfdbef]">{intro}</p>
        <ul className="mt-5 grid gap-3 border-t border-white/15 pt-5 text-sm">
          {features.map((feature) => (
            <li key={feature} className="flex gap-2.5">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[#74f5cf]" /> {feature}
            </li>
          ))}
        </ul>
        {plan.id === "monthly" && <p className="mt-4 text-sm font-medium text-[#74f5cf]">{savingsLine}</p>}
        {action && (
          <div className="mt-auto pt-6">
            {/* Never prefetch a checkout route. Each request can create a Stripe session. */}
            <a
              href={action.href}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/30 px-3 py-2 text-center text-sm font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 group-data-[match=true]:border-[#215bff] group-data-[match=true]:bg-[#215bff] group-data-[match=true]:hover:bg-[#184bd9] motion-safe:transition motion-safe:hover:-translate-y-0.5"
            >
              {action.label}<span className="sr-only"> for {name}</span>
              <ArrowRight aria-hidden className="size-4 shrink-0" />
            </a>
          </div>
        )}
      </div>
      {action && <p className="mt-3 text-xs leading-5 text-[#c3d1e9]">{action.terms}</p>}
    </>
  )
}

function comparison(plan: Plan) {
  const { id, price } = plan
  if (id === "scan") return ["Free", "–", "None needed", "–", "90-day preview", "No", "–", "–"]
  const rate = planCentsPerCredit(id)
  return [
    id === "trial" ? "Free" : `${price}/${PLAN_PRICES[id].interval}`,
    id === "trial" ? "Preview" : `Up to ${highlightLimit(id)}`,
    `${count(PLAN_ALLOWANCES[id])}${id === "trial" ? " once" : `/${PLAN_PRICES[id].interval}`}`,
    groups[id],
    count(SCAN_POST_LIMITS[id]),
    "Yes",
    rate === null ? "–" : `${rate.toFixed(1)}¢`,
    formatCad(packRateFor(id)),
  ]
}

const rows = ["Price (CAD)", "Morning highlights", "Credits", "Groups at once", "Posts per run", "AI drafts", "Cost per included credit", "Top-up per credit"]

export function PlanOptions({ actions, current, trialEnded, firstCard, trialInfo, cancellationInfo }: Props) {
  const plans = [paidPlan("weekly", actions.weekly), paidPlan("monthly", actions.monthly)]
  if (firstCard) plans.unshift(firstCard === "scan" ? scan : trial)
  const choices = [
    { goal: "Ongoing work", match: "monthly", reason: `costs ${savingsLine}.` },
    { goal: "A few weeks", match: "weekly", reason: `lets you pay one week at a time for up to ${groups.weekly} groups.` },
    { goal: `${groups.weekly + 1}–${groups.monthly} groups`, match: "monthly", reason: `covers up to ${groups.monthly} groups at once. Weekly covers ${groups.weekly}.` },
  ]
  if (firstCard === "scan") choices.push({ goal: "Check local demand", match: "scan", reason: "shows recent requests in your area without an account." })

  const columns = plans.map(comparison)
  const questions = [
    ["How does the free trial work?", trialInfo],
    ["What uses credits?", `Scanning up to 100 posts costs ${CREDIT_COSTS.scanBatch} credits per batch. Each AI draft or rewrite uses ${CREDIT_COSTS.draftGeneration} credit. Sending a reply yourself is free. Unused credits roll over while your subscription stays active.`],
    ["How many leads will I get?", "Volume depends on local demand. Set up Lead Delivery to get a morning email when there are new matches. Weekly highlights up to three and Monthly up to five. The spreadsheet includes all qualifying matches. Credits pay for AI actions, so one credit does not equal one lead."],
    ["Do I need to connect my accounts?", "You can run a free scan without connecting anything. To monitor your own Facebook, LinkedIn, Nextdoor or X sources, sign in to the platforms you want to use."],
    ["How do I cancel?", cancellationInfo],
  ]

  return (
    <div className="space-y-12">
      <PlanFinder
        choices={choices}
        cards={plans.map((plan) => ({
          id: plan.id,
          name: plan.name,
          content: <PlanContent plan={plan} current={current === plan.id} trialEnded={plan.id === "trial" && trialEnded} />,
        }))}
      />
      <UsageEstimate weekly={PLAN_ALLOWANCES.weekly} monthly={PLAN_ALLOWANCES.monthly} batch={CREDIT_COSTS.scanBatch} draft={CREDIT_COSTS.draftGeneration}/>
      <section id="comparison" className="scroll-mt-6">
        <h2 className="font-heading text-2xl font-bold tracking-tight">Compare plans</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed">
          Four weekly payments total {amount(fourWeeks)} and include {count(PLAN_ALLOWANCES.weekly * 4)} credits.
          One monthly payment is {amount(monthly.cents)} for {count(PLAN_ALLOWANCES.monthly)} credits.
          You save {amount(saving)} and get {PLAN_ALLOWANCES.weekly * 4 - PLAN_ALLOWANCES.monthly} fewer credits.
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
      <section className="mx-auto max-w-3xl">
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

export function publicPlanAction(plan: PaidPlan, cardTrial: boolean): Action {
  return {
    label: `Start ${cardTrial ? CARD_TRIAL_DAYS : FREE_TRIAL_DAYS}-day free trial`,
    href: cardTrial ? `/api/checkout?plan=${plan}` : "/signup",
    terms: cardTrial
      ? `Card required. After ${CARD_TRIAL_DAYS} days, ${PLAN_PRICES[plan].long} is charged automatically until you cancel. Cancel in Billing before day ${CARD_TRIAL_DAYS + 1} to pay nothing.`
      : `No card required. After the trial, choose ${PLAN_PRICES[plan].long} to continue. No automatic charge.`,
  }
}
