import Link from "next/link"
import { Reveal } from "@/components/marketing/reveal"
import { CountUp } from "@/components/marketing/count-up"
import { ArrowRight, MapPin, Radar } from "lucide-react"
import { PLAN_PRICES } from "@/lib/card-trial"
import { trialOfferCopy } from "@/app/signup/trial-offer"
import { Neighbourhood } from "./neighbourhood"
import s from "./neighbourhood.module.css"

// Signed-out root rewrite. Vancouver sample: 65 opportunities in 12 days.
export const metadata = {
  title: "Find the people already asking for what you sell",
  alternates: { canonical: "/" },
}

const STEPS = [
  {
    n: "01",
    title: "Tell it what you do",
    body: "In plain English. “I do bathroom renos in Burnaby and I want jobs over $5k.” No keyword lists to maintain.",
  },
  {
    n: "02",
    title: "It reads the groups you're already in",
    body: "Every new public post in the local community groups you follow, all day, without you scrolling.",
  },
  {
    n: "03",
    title: "It scores each post 0–100",
    body: "Real job, your area, your trade. Most posts score low — that is what makes the high ones worth opening.",
  },
  {
    n: "04",
    title: "The good ones land on your dashboard",
    body: "With the place, the ask, and a draft reply written in your own voice, ready to edit.",
  },
  {
    n: "05",
    title: "You send it",
    body: "You read it, change what you want, and answer. A person sends every message — the agent never does.",
  },
]

const ARCHIVO = "font-[family-name:var(--font-archivo)]"

export default function WelcomePage() {
  return (
    <main className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <div className={s.hero}>
        <Link className={s.offer} href="/pricing">
          <span>Save CA$47 with Monthly vs. four weekly payments</span><ArrowRight size={16} className="shrink-0"/>
        </Link>
        <header className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-5 py-6 sm:px-10">
          <span className={ARCHIVO + " flex items-center gap-2 text-base font-bold tracking-tight sm:text-xl"}><Radar className="text-[#90ffd8]"/>Opportunity AI</span>
          <nav className="flex items-center gap-4 text-sm font-medium sm:gap-7">
            <Link href="#how" className="hidden hover:underline sm:inline">How it works</Link>
            <Link href="/pricing" className="hover:underline">Pricing</Link>
            <Link href="/login" className="rounded-full border border-white/30 px-4 py-2 hover:bg-white/10">Sign in</Link>
          </nav>
        </header>
        <section className="mx-auto grid max-w-7xl items-center gap-10 px-5 pt-10 pb-20 sm:px-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16 lg:pt-14 lg:pb-24">
          <div>
            <p className="mb-6 flex items-center gap-2 text-xs font-semibold tracking-[.16em] text-[#9cf7d8] uppercase"><MapPin size={16}/>Local leads for your trade</p>
            <h1 className={ARCHIVO + " text-[clamp(2.9rem,5.6vw,5.1rem)] leading-[.99] font-bold tracking-[-.055em] text-balance"}>
              Your next job <br/>could be <span className="block text-[#96f6d4]">a post away.</span>
            </h1>
            <p className="mt-7 max-w-lg text-lg leading-relaxed text-blue-100">
              Opportunity AI finds people asking for your trade in local groups, ranks each request, and drafts a reply you can edit and send.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3 text-sm sm:gap-5 sm:text-base">
              <Link href="/scan" className="mk-lift inline-flex items-center gap-3 rounded-full bg-[#96f6d4] px-4 py-4 font-semibold text-[#07162d] sm:px-6 hover:bg-white">Scan my area free <ArrowRight size={19}/></Link>
              <Link href="/pricing" className="font-medium underline decoration-white/40 underline-offset-5 hover:decoration-white">Compare plans</Link>
            </div>
            <p className="mt-4 text-sm text-blue-200">No account or card needed for the scan.</p>
          </div>
          <Neighbourhood />
        </section>
      </div>

      {/* The measured number. The figure counts up the first time it is seen —
          the one reward for having scrolled here — and rests on the real value. */}
      <section className="mk-stage border-y border-border bg-accent/40">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-[auto_1fr] md:items-center md:gap-16 md:py-28">
          <Reveal className="flex items-baseline gap-3">
            <CountUp
              to={5}
              className={`${ARCHIVO} text-8xl font-black leading-none tracking-tighter md:text-9xl`}
            />
            <span className="text-2xl font-bold text-muted-foreground">a day</span>
          </Reveal>
          <Reveal delay={120}>
            <h2 className={`${ARCHIVO} text-2xl font-bold md:text-3xl`}>
              About five a day, in the Vancouver area.
            </h2>
            <p className="mt-4 max-w-xl text-muted-foreground">
              A Vancouver contractor saw 65 opportunities in 12 days. About four per day scored 80 or higher. Your results depend on local demand and the groups you follow.
            </p>
          </Reveal>
        </div>
      </section>

      {/* How it works. Steps surface one after another, 70ms apart, and each
          lifts under the pointer. */}
      <section id="how" className="mk-stage mx-auto max-w-6xl px-6 py-24 md:py-32">
        <Reveal>
          <h2 className={`${ARCHIVO} text-3xl font-black tracking-tight md:text-4xl`}>How it works</h2>
        </Reveal>
        <ol className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((s, i) => (
            <Reveal
              as="li"
              key={s.n}
              delay={80 + i * 70}
              className="mk-step rounded-2xl border border-border bg-card p-6"
            >
              <div className="mk-step-n text-sm font-bold tracking-[0.2em] text-muted-foreground">{s.n}</div>
              <h3 className={`${ARCHIVO} mt-3 text-xl font-bold`}>{s.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{s.body}</p>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="bg-[#0b2144] text-white">
        <div className="mx-auto grid max-w-6xl gap-8 px-6 py-16 md:grid-cols-2 md:items-center">
          <div>
            <h2 className={ARCHIVO + " text-4xl font-bold tracking-tight"}>Who should you call first?</h2>
            <p className="mt-4 max-w-md leading-relaxed text-blue-100">Set up a morning email for your trade. See the strongest new requests first and open the spreadsheet for the full list. Volume varies by area and day.</p>
          </div>
          <div>
            {(["Weekly", "Monthly"] as const).map((plan, i) =>
              <Link key={plan} href="/pricing" className="group flex items-center justify-between gap-3 border-b border-white/20 py-5 hover:text-[#96f6d4]">
                <span><strong>{plan}</strong><span className="mt-1 block text-sm text-blue-100">Up to {i ? 5 : 3} email highlights</span></span>
                <span className="flex items-center gap-2 font-semibold">{PLAN_PRICES[i ? "monthly" : "weekly"].short} USD <ArrowRight size={17}/></span>
              </Link>)}
            <p className="mt-4 text-sm leading-relaxed text-blue-100">{trialOfferCopy}</p>
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="mk-stage border-t border-border bg-accent/40">
        <div className="mx-auto max-w-6xl px-6 py-24 text-center md:py-32">
          <Reveal>
            <h2 className={`${ARCHIVO} text-4xl font-black tracking-tight md:text-5xl`}>Point it at your trade.</h2>
          </Reveal>
          <Reveal as="p" delay={90} className="mt-4 text-lg text-muted-foreground">
            Tell it what you do and where. Counting what it finds costs nothing.
          </Reveal>
          <Reveal delay={180}>
            <Link
              href="/scan"
              className="mk-lift mt-10 inline-block rounded-full bg-foreground px-10 py-4 text-base font-semibold text-background"
            >
              See what&apos;s near you
            </Link>
          </Reveal>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-10 text-sm text-muted-foreground">
        <span>© {new Date().getFullYear()} Opportunity AI</span>
        <nav className="flex gap-6">
          <Link href="/pricing" className="hover:text-foreground">
            Pricing
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <Link href="/login" className="hover:text-foreground">
            Sign in
          </Link>
        </nav>
      </footer>
    </main>
  )
}
