import Link from "next/link"
import { ArrowRight, ArrowUpRight } from "lucide-react"

interface Props {
  pending: number
  highIntent: number
  qualified: number
  sources: number | null
  hasLeads: boolean
}

export function LeadOverview({ pending, highIntent, qualified, sources, hasLeads }: Props) {
  const stats = [
    { title: "Awaiting review", count: pending, href: "/opportunities?status=new" },
    { title: "High intent", count: highIntent, href: "/opportunities?highIntent=1" },
    { title: "Qualified leads", count: qualified, href: "/opportunities?status=qualified" },
    { title: "Active sources", count: sources, href: "/communities" },
  ]

  return (
    <section aria-label="Lead overview" className="overflow-hidden rounded-2xl bg-[#081a3b] text-white shadow-sm">
      <div className="relative isolate overflow-hidden px-5 py-6 sm:px-7 sm:py-7">
        <svg
          viewBox="0 0 560 200"
          preserveAspectRatio="none"
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[62%] opacity-50 [mask-image:linear-gradient(to_right,transparent,black)] sm:opacity-100"
          fill="none"
        >
          {Array.from({ length: 24 }, (_, i) => (
            <path key={i}
              d={`M0 ${60 + 6 * i} C220 ${235 - i * 9} 282 ${-100 + i * 12} 560 ${85 + i * 6}`}
              stroke={i === 0 ? "#62f5ce" : "#387dff"}
              strokeWidth={i === 0 ? 2 : 1.4}
              opacity={1 - i * 0.026}
            />
          ))}
        </svg>
        <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
          {hasLeads ? "Your opportunities" : "Find your first lead"}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-blue-100">
          {!hasLeads ? "Set your trade and service area so Floozy can match local requests to your business."
            : pending ? "Review new requests and move the best fits into your pipeline."
              : "No leads are waiting for review. Check your pipeline for follow-ups."}
        </p>
        <Link
          href={!hasLeads ? "/settings" : pending ? "/opportunities?status=new" : "/crm"}
          className="group mt-4 inline-flex h-10 items-center gap-3 rounded-lg bg-[#64f3ce] px-4 text-sm font-semibold text-[#081a3b] hover:bg-[#99ffe1] focus-visible:outline-2 focus-visible:outline-offset-4"
        >
          {!hasLeads ? "Set up your profile" : pending ? "Review leads" : "Open pipeline"}
          <ArrowRight aria-hidden className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 lg:grid-cols-4">
        {stats.map(({ title, count, href }) => (
          <Link key={title} href={href}
            className="group relative flex flex-col gap-1 bg-[#10274f] px-5 py-4 hover:bg-[#17386f] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#64f3ce] motion-safe:transition-colors sm:px-7">
            <span className="text-xs font-medium text-blue-100 sm:text-sm">{title}</span>
            <span className="font-heading text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{count ?? "Unavailable"}</span>
            <ArrowUpRight aria-hidden className="absolute right-4 bottom-5 size-4 text-blue-300 group-hover:text-[#64f3ce] motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </section>
  )
}
