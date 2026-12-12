"use client"

import { useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { DRAFT_COST, LEAD_COST, PILOT, draftBudget, type PilotPlan } from "@/lib/pilot-plans"

export function UsageEstimate({ subscribed }: { subscribed?: boolean }) {
  const [plan, setPlan] = useState<PilotPlan>("monthly")
  return <section className="rounded-3xl border border-current/15 p-5 sm:p-8">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="font-heading text-2xl font-bold tracking-tight">Plan your follow-ups</h2>
      <div className="flex gap-1 rounded-xl bg-[#171a21] p-1 text-white">
        {(["weekly", "monthly"] as const).map(id => <button type="button" key={id} aria-pressed={plan === id} onClick={() => setPlan(id)}
          className="min-h-10 cursor-pointer rounded-lg px-4 text-sm font-semibold capitalize aria-pressed:bg-[#dcff48] aria-pressed:text-black">{id}</button>)}
      </div>
    </div>
    <Estimate key={plan} plan={plan} subscribed={subscribed}/>
  </section>
}

function Estimate({ plan, subscribed }: { plan: PilotPlan; subscribed?: boolean }) {
  const limits = PILOT[plan]
  const [leads, setLeads] = useState<number>(limits.leads)
  const [drafts, setDrafts] = useState(draftBudget(plan))
  const total = leads * LEAD_COST + drafts * DRAFT_COST
  const left = limits.credits - total
  const period = plan === "weekly" ? "week" : "month"
  return <div className="mt-5 grid items-center gap-6 md:grid-cols-[1.3fr_1fr] md:gap-12">
    <div>
      <p className="text-sm leading-relaxed">Each new lead costs {LEAD_COST} credits. Each AI draft or rewrite costs {DRAFT_COST}. Allow extra credits for setup and group searches.</p>
      {[
        { label: "New leads per " + period, value: leads, max: limits.leads, update: setLeads },
        { label: "AI drafts per " + period, value: drafts, max: draftBudget(plan, 0), update: setDrafts },
      ].map(({label, value, max, update}) => (
        <label key={label} className="mt-4 block text-sm font-medium">
          <span className="flex justify-between gap-3">{label}<b>{value}</b></span>
          <input className="h-8 w-full cursor-pointer accent-blue-500" type="range" min="0" max={max} value={value} aria-label={label} onChange={e => update(Number(e.target.value))}/>
        </label>
      ))}
      <p className="text-sm">Up to {limits.daily} new leads per UTC day, depending on local demand.</p>
    </div>
    <div className="rounded-2xl border border-white/10 bg-[#181b22] p-6 text-white">
      <div aria-live="polite">
        <p className="text-sm text-zinc-300">{leads * LEAD_COST} for leads + {drafts * DRAFT_COST} for drafts</p>
        <p className="my-2 text-lg tabular-nums"><strong className="text-4xl">{total}</strong> / {limits.credits} credits</p>
        <div className="my-4 flex h-3 overflow-hidden rounded-full bg-white/15">
          <div className="bg-[#dcff48]" style={{width: 100 * leads * LEAD_COST / Math.max(total, limits.credits) + "%"}}/>
          <div className="bg-[#92b1ff]" style={{width: 100 * drafts * DRAFT_COST / Math.max(total, limits.credits) + "%"}}/>
        </div>
        <p className="text-sm">{left >= 0 ? left + " credits left" : (-left) + " extra credits needed"} this {period}.</p>
      </div>
      <a href={subscribed ? "#comparison" : "#plan-" + plan} className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-[#dcff48] hover:underline">Review {plan} plan <ArrowUpRight size={16}/></a>
    </div>
  </div>
}
