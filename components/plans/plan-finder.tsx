"use client"

import { useState, type ReactNode } from "react"
import { ArrowDown, Check } from "lucide-react"

type Choice = {
  goal: string
  match: string
  reason: string
}

type Card = {
  id: string
  name: string
  content: ReactNode
}

export function PlanFinder({ choices, cards }: { choices: Choice[]; cards: Card[] }) {
  const [selected, setSelected] = useState(0)
  const { match, reason } = choices[selected]
  const recommended = cards.find((card) => card.id === match)

  return (
    <div className="@container">
      <div className="mb-6 flex flex-col items-center gap-3">
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
          <h2 id="plan-goal" className="text-sm font-semibold">What do you need?</h2>
          <div
            role="group"
            aria-labelledby="plan-goal"
            className={choices.length === 4 ? "grid grid-cols-2 gap-1.5 @[42rem]:flex" : "flex flex-wrap justify-center gap-1.5"}
          >
            {choices.map(({ goal }, index) => (
              <button
                type="button"
                key={goal}
                aria-pressed={selected === index}
                onClick={() => setSelected(index)}
                className="min-h-10 cursor-pointer rounded-full border border-current/20 px-3.5 text-[13px] font-medium hover:border-blue-400 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-400 aria-pressed:border-[#215bff] aria-pressed:bg-[#215bff] aria-pressed:text-white motion-safe:transition-colors"
              >
                {goal}
              </button>
            ))}
          </div>
        </div>
        <p role="status" className="text-center text-sm leading-6 text-balance">
          <a
            className="inline-flex items-center gap-1 font-semibold underline underline-offset-4"
            href={`#plan-${match}`}
          >
            {recommended?.name}
            <ArrowDown aria-hidden className="size-3.5" />
          </a>{" "}
          {reason}
        </p>
      </div>
      <div className={`grid gap-5 [reading-flow:grid-rows] ${cards.length === 3 ? "@[54rem]:grid-cols-3" : "@[37rem]:grid-cols-2"}`}>
        {cards.map(({ id, name, content }) => (
          <article
            key={id}
            id={`plan-${id}`}
            aria-label={name}
            tabIndex={-1}
            data-match={match === id}
            className={`group relative row-span-2 grid scroll-mt-6 grid-rows-subgrid gap-0 rounded-3xl border border-[#30425f] bg-[#101e35] p-6 text-white shadow-lg shadow-black/10 outline-offset-4 data-[match=true]:border-[#74f5cf] data-[match=true]:bg-[#122c55] data-[match=true]:ring-1 data-[match=true]:ring-[#74f5cf] motion-safe:transition-colors motion-safe:duration-300 ${match === id ? "order-first" : ""} ${cards.length === 3 ? "@[54rem]:order-none" : "@[37rem]:order-none"}`}
          >
            {id === match && (
              <span className="absolute -top-3 right-6 inline-flex items-center gap-1 rounded-full bg-[#74f5cf] px-3 py-1 text-xs font-bold text-[#072537] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
                <Check aria-hidden className="size-3.5" /> Best fit
              </span>
            )}
            {content}
          </article>
        ))}
      </div>
    </div>
  )
}
