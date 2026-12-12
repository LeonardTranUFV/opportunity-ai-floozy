"use client"

import { useState } from "react"
import { ArrowUpRight } from "lucide-react"

type Props = { subscribed?: boolean; weekly: number; monthly: number; batch: number; draft: number }

export function UsageEstimate({ subscribed, weekly, monthly, batch, draft }: Props) {
  const [batches, setBatches] = useState(4)
  const [drafts, setDrafts] = useState(5)
  const [days, setDays] = useState(30)
  const total = days * (batches * batch + drafts * draft)
  const allowance = days === 7 ? weekly : monthly
  const plan = days === 7 ? "Weekly" : "Monthly"
  const left = allowance - total
  return (
    <section className="grid gap-6 rounded-3xl border border-current/15 p-5 sm:p-8 md:grid-cols-[1.3fr_1fr] md:gap-12">
      <div>
        <h2 className="font-heading text-2xl font-bold tracking-tight">How many credits will you use?</h2>
        <p className="mt-2 text-sm leading-relaxed">Estimate a typical day. Each scan batch covers up to 100 posts. Setup and group searches are extra.</p>
        {[
          { label: "Scan batches per day", value: batches, update: setBatches },
          { label: "AI drafts per day", value: drafts, update: setDrafts },
        ].map(({label, value, update}) => (
          <label key={label} className="mt-5 block text-sm font-medium">
            <span className="flex justify-between gap-3">{label}<b>{value}</b></span>
            <input className="h-8 w-full cursor-pointer accent-blue-500" type="range" min="0" max="30" value={value} aria-label={label} onChange={e => update(Number(e.target.value))}/>
          </label>
        ))}
      </div>
      <div className="rounded-2xl bg-[#102445] p-5 text-white">
        <div className="flex gap-1 rounded-xl bg-[#07162d] p-1">
          {[7,30].map(n => <button type="button" key={n} aria-pressed={days === n} onClick={()=>setDays(n)}
            className="min-h-10 flex-1 cursor-pointer rounded-lg text-sm font-semibold aria-pressed:bg-blue-600 motion-safe:transition-colors">
            {n === 7 ? "Weekly" : "Monthly"}
          </button>)}
        </div>
        <div aria-live="polite" className="mt-6">
          <p className="text-sm text-blue-100">In {days} days</p>
          <p className="my-1 text-xl tabular-nums"><strong className="text-3xl">{total.toLocaleString("en-CA")}</strong> / {allowance.toLocaleString("en-CA")} credits</p>
          <div className="my-4 flex gap-1" aria-hidden>{Array.from({length:24},(_,i)=>
            <span key={i} className={`h-4 flex-1 rounded-xs motion-safe:transition-colors ${i < total/allowance*24 ? left < 0 ? "bg-amber-300" : "bg-[#74f5cf]" : "bg-white/15"}`}/>)}</div>
          <p className="text-sm">{left >= 0 ? left + " credits left" : (-left) + " extra credits needed"} on {plan}.</p>
        </div>
        <a href={subscribed ? "#comparison" : "#plan-" + plan.toLowerCase()} className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-[#74f5cf] hover:underline">Review {plan} <ArrowUpRight size={16}/></a>
      </div>
    </section>
  )
}
