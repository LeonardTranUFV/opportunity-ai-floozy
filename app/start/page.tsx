import Link from "next/link"
import { LEADS_PER_DAY_LINE, leadsPerDay } from "@/lib/waitlist"
import { StartForm } from "./start-form"

/**
 * /start: "Your first 7 days are free." The page every ad links to.
 *
 * Copy rules (10 Dec 2026 check, floozy-aios/audits/lanes-2026-12-10/oa-audit.md):
 * - No lead number unless START_LEADS_PER_DAY is set (see lib/waitlist.ts).
 *   New clients get no leads until Floozy collection is connected.
 * - Nothing about cards: the card-trial setting is not decided here.
 * - Brand is "Opportunity AI" only. No platform names.
 * - It is a waitlist: what you get is described as what happens once your
 *   spot opens, and the only promise is the one Leo and Mark keep by hand
 *   (a message within a day).
 *
 * `?src=tiktok-john-roofer` (or utm_source) says which video sent them; the
 * form passes it on and it becomes the GHL tag src-<source>.
 */
export const dynamic = "force-dynamic"

export const metadata = {
  title: "Your first 7 days are free",
  description:
    "Grab your spot on Opportunity AI: job requests from local community groups, scored for you, with a reply drafted in your voice. Your first 7 days are free.",
  alternates: { canonical: "/start" },
  openGraph: {
    title: "Your first 7 days are free · Opportunity AI",
    description: "Grab your spot. We set up your trade and area with you, then the first 7 days are on us.",
    url: "/start",
  },
}

const ARCHIVO = "font-[family-name:var(--font-archivo)]"

export default function StartPage() {
  const perDay = leadsPerDay()
  const points = [
    "We read the local community groups where homeowners ask for help, so you don't have to scroll.",
    "Every post gets a score from 0 to 100: is it a real job, in your area, in your trade?",
    "The good ones come with a reply drafted in your voice. You edit it and send it yourself.",
    "We set up your trade and service area with you, by hand, before your 7 days start.",
  ]

  return (
    <main className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 sm:px-6">
        <Link href="/" className={`${ARCHIVO} text-lg font-bold tracking-tight`}>
          Opportunity AI
        </Link>
        <Link href="/login" className="text-sm text-muted-foreground hover:text-foreground">
          Sign in
        </Link>
      </header>

      <section className="mx-auto grid max-w-5xl gap-10 px-5 pb-16 pt-4 sm:px-6 md:grid-cols-[1fr_1.05fr] md:gap-14 md:pt-10">
        <div>
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand">Grab your spot</p>
          <h1
            className={`${ARCHIVO} text-4xl font-black leading-[1.02] tracking-tight sm:text-5xl md:text-6xl`}
            style={{ textWrap: "balance" }}
          >
            Your first 7 days are free.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">
            Opportunity AI finds the homeowners near you who are already asking for your trade, and
            helps you answer them first.
          </p>
          {/* Phones: the form is below the list, so ad traffic gets a jump to it. */}
          <a
            href="#spot"
            className="mt-6 inline-flex h-12 items-center rounded-full bg-foreground px-7 text-base font-semibold text-background md:hidden"
          >
            Grab my spot
          </a>

          {/* ── LEADS-PER-DAY LINE ─────────────────────────────────────────
              Hidden until START_LEADS_PER_DAY is set in Vercel (lib/waitlist.ts).
              Do not hard-code a number here. */}
          {perDay ? (
            <p className="mt-5 inline-block rounded-xl bg-brand/10 px-4 py-2.5 text-base font-semibold text-brand">
              {LEADS_PER_DAY_LINE(perDay)}
            </p>
          ) : null}

          <h2 className="mt-9 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            What you get when your spot opens
          </h2>
          <ul className="mt-4 flex flex-col gap-3.5">
            {points.map((p) => (
              <li key={p} className="flex gap-3 text-[15px] leading-relaxed">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-sm text-muted-foreground">
            A person sends every message. The app never posts or replies for you.
          </p>
        </div>

        <div id="spot" className="scroll-mt-4 md:pt-2">
          <StartForm />
        </div>
      </section>

      <footer className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 border-t border-border px-5 py-8 text-sm text-muted-foreground sm:px-6">
        <span>© {new Date().getFullYear()} Opportunity AI</span>
        <nav className="flex gap-6">
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
        </nav>
      </footer>
    </main>
  )
}
