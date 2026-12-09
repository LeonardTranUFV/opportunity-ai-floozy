import Link from "next/link"
import Image from "next/image"
import { Reveal } from "@/components/marketing/reveal"
import { TiltCard } from "@/components/marketing/tilt-card"
import { CountUp } from "@/components/marketing/count-up"
import { DepthField } from "@/components/marketing/depth-field"
import { SiteFooter, SiteHeader } from "@/components/site-chrome"
import { pageMeta } from "@/lib/page-meta"
import { cardTrialOn, CARD_TRIAL_DAYS } from "@/lib/card-trial"
import { LEAD_RATE, MAX_SHARED_WITH } from "@/lib/site"

/**
 * The public marketing page.
 *
 * Served at `/` by a middleware **rewrite** for signed-out visitors, so the
 * canonical URL a crawler indexes is `/` and not this path. `/welcome` is
 * disallowed in robots.txt for the same reason — it exists only as the rewrite
 * target, and letting both URLs into the index would split the page against
 * itself.
 *
 * Every claim here has to be true for a stranger who signs up today. The
 * "about five a day" figure (65 opportunities over 12 days on one owner
 * account, Vancouver contractors) is not: new clients get their leads from
 * area collection, which has no measured rate yet. The number is now behind
 * LEAD_RATE.show in lib/site.ts, OFF until 14 days of real deliveries.
 *
 * Two standing rules this page follows: it never uses the word "scraper", and
 * it never names the platforms it reads.
 *
 * The hero states the price and the trial terms (card or no card, from the
 * same switch checkout uses), because the alternative is a visitor
 * discovering the number two clicks later and wondering what else was left out.
 *
 * ── On the motion ──────────────────────────────────────────────────────────
 *
 * The copy is unchanged from the version above; what changed is that the page
 * now has depth. Sections surface from behind the page rather than fading onto
 * it, the hero has a layered background that parallaxes as you scroll, and the
 * example lead card turns toward the pointer — or the finger. All of it is in
 * components/marketing and the `.mk-` rules in globals.css; none of it reaches
 * the signed-in app, which has to stay fast and plain.
 *
 * Everything is readable at rest: the resting state is the visible one, so the
 * page is complete with JavaScript off, in a thumbnail, and for anyone with
 * reduced motion set — for whom every effect here is simply off.
 */
export const metadata = pageMeta({
  title: "Find the people already asking for what you sell",
  shareTitle: "Opportunity AI: local job requests for your trade, with the reply drafted",
  description:
    "Opportunity AI reads local community groups for people asking for your trade, scores each post, and drafts your reply. Free scan, then 7 days free.",
  path: "/",
})

// The trial line reads the card switch; re-render every 10 minutes so a
// switch date set in the future takes effect without a redeploy.
export const revalidate = 600

const STEPS = [
  {
    n: "01",
    title: "Tell it what you do",
    body: "In plain English. “I do bathroom renos in Burnaby and I want jobs over $5k.” No keyword lists to maintain.",
  },
  {
    n: "02",
    title: "It reads the local groups for you",
    body: "Neighbourhood and community groups in your area, read all day by us, plus any groups you connect yourself. No scrolling.",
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

/**
 * The product's most characteristic object: one lead, as the dashboard shows
 * it. Marked as an example, names nobody, names no platform.
 */
function ExampleLead() {
  return (
    <TiltCard className="rounded-2xl border border-border bg-card p-5 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.35)] sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <span className="whitespace-nowrap rounded-full bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand">Example lead</span>
        <span className="text-right text-xs text-muted-foreground">Made up, not a real post</span>
      </div>
      <p className="mt-4 text-[15px] leading-relaxed sm:text-base">
        “Can anyone recommend a good electrician? Breaker keeps tripping in the garage and I&apos;d like
        it sorted this week if possible. North Burnaby.”
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3 border-y border-border py-3 text-sm">
        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Score</div>
          <div className={`${ARCHIVO} mt-0.5 text-2xl font-black text-brand`}>91</div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Where</div>
          <div className="mt-1 font-medium">North Burnaby</div>
        </div>
      </div>
      <div className="mt-4 rounded-xl bg-accent/60 p-3.5 text-sm leading-relaxed">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Draft reply</div>
        Hi — a breaker that keeps tripping is usually a quick find. I&apos;m in Burnaby and can come by
        this week. Happy to take a look and tell you straight what it is.
      </div>
    </TiltCard>
  )
}

/**
 * Three trades, three ordinary winter jobs. AI-made photos (Codex imagegen,
 * 10 Dec 2026, prompts beside the originals in assets/generated/oa-site-2026-12-10/),
 * so they are labelled as illustrations and never as customers.
 */
const TRADES = [
  { src: "/photos/roofer-winter.webp", alt: "A roofer prying up a damaged shingle on a snowy suburban roof", label: "Roofing" },
  { src: "/photos/hvac-furnace.webp", alt: "An HVAC technician checking a furnace in a basement", label: "Heating & cooling" },
  { src: "/photos/plumber-sink.webp", alt: "A plumber tightening a trap under a kitchen sink", label: "Plumbing" },
]

export default function WelcomePage() {
  const cardTrial = cardTrialOn()

  return (
    <main className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <SiteHeader />

      {/* Hero: copy on the left, the product's one characteristic object on the right,
          three depth planes drifting behind both. The heading and the lead
          paragraph are NOT wrapped in <Reveal>: they are the largest paint on
          a phone, and hiding them for an entrance animation pushed LCP back. */}
      <section className="mk-stage relative">
        <DepthField />
        <div className="relative z-10 mx-auto grid max-w-6xl gap-10 px-6 pb-20 pt-6 md:grid-cols-[1.15fr_1fr] md:items-center md:gap-12 md:pt-16 lg:gap-16">
          <div>
            <p className="mb-5 text-sm font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              For roofers, plumbers, HVAC &amp; every trade
            </p>
            <h1
              className={`${ARCHIVO} text-[2.6rem] font-black leading-[1] tracking-tight sm:text-5xl md:text-7xl`}
              style={{ textWrap: "balance" }}
            >
              Find the people already asking for what you sell.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground md:mt-8 md:text-xl">
              Every day someone near you posts “can anyone recommend a good roofer?” in a local
              community group. Everyone in the group sees it before you do. Opportunity AI reads those
              posts, tells you which ones are a real job, and drafts your reply.
            </p>
            {/* The offer appears in exactly one shape across the site — here, on
                /pricing, and on the Stripe checkout. If it changes again, it has
                to change in all three. */}
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
              <Link
                href="/scan"
                className="mk-lift inline-flex min-h-12 items-center justify-center rounded-full bg-foreground px-8 py-3.5 text-base font-semibold text-background"
              >
                See what&apos;s near you — free
              </Link>
              <Link
                href="/pricing"
                className="mk-lift inline-flex min-h-12 items-center justify-center rounded-full border border-border bg-background/60 px-8 py-3.5 text-base font-semibold backdrop-blur hover:bg-accent"
              >
                See pricing
              </Link>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              {cardTrial
                ? `The scan is free, no card. Then ${CARD_TRIAL_DAYS} days of the full app free (card required), $149 CAD a month after — cancel any time in Billing.`
                : `The scan is free, no card. Then ${CARD_TRIAL_DAYS} days of the full app free, $149 CAD a month after — cancel any time.`}
            </p>
          </div>

          <Reveal delay={160} className="md:justify-self-end md:w-full md:max-w-md">
            <ExampleLead />
          </Reveal>
        </div>
      </section>

      {/* Who it's for. Real-looking work, not a stock-photo handshake. */}
      <section className="border-y border-border bg-accent/40">
        <div className="mx-auto max-w-6xl px-6 py-16 md:py-24">
          <Reveal>
            <h2 className={`${ARCHIVO} max-w-2xl text-3xl font-black tracking-tight md:text-4xl`}>
              Built for people who are on a roof, not on their phone.
            </h2>
          </Reveal>
          <Reveal as="p" delay={70} className="mt-4 max-w-2xl text-lg leading-relaxed text-muted-foreground">
            You can&apos;t scroll ten community groups between jobs. It reads them for you and only
            interrupts you when someone nearby is asking for your trade.
          </Reveal>
          {/* A swipe row on a phone (three stacked photos were most of a screen
              each), three columns from sm up. */}
          <ul className="-mx-6 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0">
            {TRADES.map((t, i) => (
              <Reveal as="li" key={t.src} delay={80 + i * 70} className="w-[78%] shrink-0 snap-start overflow-hidden rounded-2xl border border-border bg-card sm:w-auto">
                <div className="relative aspect-[3/2]">
                  <Image
                    src={t.src}
                    alt={t.alt}
                    fill
                    sizes="(min-width: 1152px) 368px, (min-width: 640px) 31vw, 78vw"
                    className="object-cover"
                  />
                </div>
                <p className={`${ARCHIVO} px-4 py-3 font-bold`}>{t.label}</p>
              </Reveal>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Illustrative photos, not customers.</p>
        </div>
      </section>

      {/* The lead rate. OFF until it is measured for new clients (lib/site.ts):
          until then this section says what is true instead of a number. */}
      {LEAD_RATE.show ? (
        <section className="mk-stage border-b border-border">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-[auto_1fr] md:items-center md:gap-16 md:py-28">
            <Reveal className="flex items-baseline gap-3">
              <CountUp
                to={LEAD_RATE.perDay}
                className={`${ARCHIVO} text-8xl font-black leading-none tracking-tighter md:text-9xl`}
              />
              <span className="text-2xl font-bold text-muted-foreground">a day</span>
            </Reveal>
            <Reveal delay={120}>
              <h2 className={`${ARCHIVO} text-2xl font-bold md:text-3xl`}>
                About {LEAD_RATE.perDay} a day, in {LEAD_RATE.area}.
              </h2>
              <p className="mt-4 max-w-xl text-muted-foreground">{LEAD_RATE.basis}</p>
            </Reveal>
          </div>
        </section>
      ) : (
        <section className="mk-stage border-b border-border">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-2 md:items-center md:gap-16 md:py-28">
            <Reveal>
              <h2 className={`${ARCHIVO} text-3xl font-black tracking-tight md:text-4xl`}>
                See your real number before you pay.
              </h2>
              <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">
                How many requests turn up depends on your trade, your area and the season, so we
                won&apos;t promise you a number. The free scan looks for recent requests for your trade
                in your city. Then the {CARD_TRIAL_DAYS}-day trial shows you what lands on your
                dashboard every day, before your first payment.
              </p>
              <Link
                href="/scan"
                className="mk-lift mt-8 inline-flex min-h-12 items-center rounded-full bg-foreground px-8 py-3.5 text-base font-semibold text-background"
              >
                Run my free scan
              </Link>
            </Reveal>
            <Reveal delay={120} className="mx-auto w-full max-w-sm">
              <figure className="overflow-hidden rounded-3xl border border-border bg-card shadow-[0_30px_80px_-30px_rgb(0_0_0/0.35)]">
                <div className="relative aspect-[4/5]">
                  <Image
                    src="/photos/phone-in-hand.webp"
                    alt="A contractor in his truck holding a phone that shows an example lead"
                    fill
                    sizes="(min-width: 768px) 384px, 90vw"
                    className="object-cover"
                  />
                </div>
                <figcaption className="px-4 py-3 text-xs text-muted-foreground">
                  Illustration: an example lead on a phone, between jobs.
                </figcaption>
              </figure>
            </Reveal>
          </div>
        </section>
      )}

      {/* How it works. Steps surface one after another, 70ms apart, and each
          lifts under the pointer. */}
      <section className="mk-stage mx-auto max-w-6xl px-6 py-20 md:py-28">
        <Reveal>
          <h2 className={`${ARCHIVO} text-3xl font-black tracking-tight md:text-4xl`}>How it works</h2>
        </Reveal>
        <ol className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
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

      {/* Against bought leads. Honest about sharing: leads from our own area
          groups go to up to MAX_SHARED_WITH matching contractors (lib/lead-matcher.ts). */}
      <section className="mk-stage border-t border-border">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-28">
          <Reveal>
            <h2 className={`${ARCHIVO} text-3xl font-black tracking-tight md:text-4xl`}>Not a lead you rent.</h2>
          </Reveal>
          <div className="mt-8 grid gap-8 md:grid-cols-2">
            <Reveal as="p" delay={90} className="text-lg leading-relaxed text-muted-foreground">
              Buying leads means buying a race. You pay per name, the same name goes to several
              contractors, and whoever calls back inside ten minutes wins the job you already paid for.
            </Reveal>
            <Reveal as="p" delay={180} className="text-lg leading-relaxed text-muted-foreground">
              Here you pay one flat price, not per lead, and you get the post itself — what they need,
              where, in their own words. Posts from groups you connect are yours alone; posts we find
              in our area groups go to at most {MAX_SHARED_WITH} contractors in your trade.
            </Reveal>
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="mk-stage border-t border-border bg-accent/40">
        <div className="mx-auto max-w-6xl px-6 py-20 text-center md:py-28">
          <Reveal>
            <h2 className={`${ARCHIVO} text-4xl font-black tracking-tight md:text-5xl`}>Point it at your trade.</h2>
          </Reveal>
          <Reveal as="p" delay={90} className="mt-4 text-lg text-muted-foreground">
            Tell it what you do and where. Seeing what it finds costs nothing.
          </Reveal>
          <Reveal delay={180}>
            <Link
              href="/scan"
              className="mk-lift mt-10 inline-flex min-h-12 items-center rounded-full bg-foreground px-10 py-3.5 text-base font-semibold text-background"
            >
              See what&apos;s near you
            </Link>
          </Reveal>
        </div>
      </section>

      <SiteFooter />
    </main>
  )
}
