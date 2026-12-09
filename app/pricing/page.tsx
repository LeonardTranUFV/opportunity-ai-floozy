import Link from "next/link"
import { redirect } from "next/navigation"
import { Check } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card"
import { Reveal } from "@/components/marketing/reveal"
import { TiltCard } from "@/components/marketing/tilt-card"
import { DepthField } from "@/components/marketing/depth-field"
import { cardTrialOn } from "@/lib/card-trial"
import { SiteFooter, SiteHeader } from "@/components/site-chrome"
import { pageMeta } from "@/lib/page-meta"
import { MAX_SHARED_WITH } from "@/lib/site"

// Title carries no product suffix — the root layout's template appends it.
export async function generateMetadata() {
  const trial = cardTrialOn()
    ? "Then try the whole app free for 7 days (card required, cancel before day 8 and pay nothing)"
    : "Then try the whole app free for 7 days with no card"
  return pageMeta({
    title: "Pricing",
    shareTitle: "Opportunity AI pricing: free scan, 7 days free, then $149 CAD a month",
    description: `A free scan for recent requests for your trade near you — no card, no account to connect. ${trial}, then $149 CAD a month or $49 a week. Cancel any time.`,
    path: "/pricing",
  })
}

/**
 * Checkout goes through /api/checkout, never straight to the Stripe link.
 *
 * That route attaches the signed-in user's id as `client_reference_id` before
 * forwarding, which is the only thing that later lets a webhook say *which
 * account* just paid. Linking directly takes the money and leaves the payment
 * anonymous — the customer gets charged and their account never changes.
 *
 * It also sends anyone signed out to create an account first and returns them
 * to checkout afterwards: an account with no payment is recoverable, a payment
 * with no account is a support ticket and a refund.
 *
 * Prices are CAD because the Stripe account is Canadian; a US visitor sees the
 * CAD amount converted at checkout. Worth revisiting if the US ends up the
 * larger half of spend.
 *
 * The older $97 Starter and $197 Pro links still exist in Stripe and still
 * bill anyone already on them. They are simply no longer offered here.
 *
 * ── On the motion ──────────────────────────────────────────────────────────
 *
 * Same depth system as /welcome (components/marketing, the .mk- rules in
 * globals.css): the hero has parallax planes behind it, the three plan cards
 * surface one after another and turn toward the pointer. Prices, copy and
 * links are untouched — this page's job is to be trusted, and motion that
 * drew attention away from the numbers would work against it. Everything is
 * readable at rest and switches off under reduced motion.
 */
/**
 * The paid tiers lead with the no-card trial (lib/free-trial.ts): an account
 * first, a card whenever they choose. Checkout (/api/checkout, as above) is
 * one click away on /billing, which is where everyone signed in is sent.
 */
const SIGNUP_LINK = "/signup"

/**
 * Three columns, and the first one is the whole pitch.
 *
 * The free scan is not a teaser tier — it is the product doing its job once,
 * for free, before anyone is asked for anything. Everything about the ordering
 * here follows from that: value first, card second.
 */
function tiers(cardTrial: boolean) {
  return [
  {
    name: "Free scan",
    price: "$0",
    period: "no card",
    tagline: "See what you have been missing before you decide anything.",
    cta: "Run my free scan",
    // /scan, not /login. This tier's entire promise is "no account", and
    // pointing it at a sign-in wall breaks that in one click.
    href: "/scan",
    variant: "outline" as const,
    renewal: null,
    features: [
      "Recent public requests for your trade near you",
      "Scored, so the ones worth calling first are at the top",
      "Nothing to connect — no Facebook or Google account needed",
      "No account needed",
    ],
  },
  {
    name: "Monthly",
    price: "$149",
    period: "/month",
    tagline: "One flat price for the month. No per-lead fees.",
    cta: cardTrial ? "Start 7-day free trial" : "Try 7 days free",
    href: cardTrial ? "/api/checkout?plan=monthly" : SIGNUP_LINK,
    variant: "brand" as const,
    highlighted: true,
    renewal: cardTrial
      ? "Card required. Free for 7 days, then $149 a month, charged automatically until you cancel. Cancel in Billing before day 8 and you pay nothing."
      : null,
    features: [
      "Everything in Weekly, for less than four weeks of Weekly ($196)",
      "Unlimited agents — more trades, more cities",
      "Hourly scanning, no manual runs",
      "Priority setup help",
    ],
  },
  {
    name: "Weekly",
    price: "$49",
    period: "/week",
    tagline: "Try it for a few weeks before you commit to a month.",
    cta: cardTrial ? "Start 7-day free trial" : "Try 7 days free",
    href: cardTrial ? "/api/checkout?plan=weekly" : SIGNUP_LINK,
    variant: "outline" as const,
    renewal: cardTrial
      ? "Card required. Free for 7 days, then $49 a week, charged automatically until you cancel. Cancel in Billing before day 8 and you pay nothing."
      : null,
    features: [
      "New matches on your dashboard every day",
      cardTrial ? "7 days free, then $49 a week — cancel any time" : "7 days free, no card — then $49 a week, cancel any time",
      "Connect Facebook, LinkedIn, Nextdoor or X for several times the volume",
      "AI-drafted first messages",
    ],
  },
  ]
}

export default async function PricingPage() {
  // Someone signed in has already been through this funnel. Their plan,
  // credits and the upgrade buttons live on /billing, where the page can say
  // what they have rather than sell it to them again.
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (user) redirect("/billing")
  const TIERS = tiers(cardTrialOn())

  return (
    <div className="min-h-screen overflow-x-hidden bg-background">
      <SiteHeader width="max-w-5xl" showPricing={false} />

      {/* Tighter on a phone. Three-quarters of paid traffic lands on one, and
          at the desktop spacing the hero filled the entire first screen — the
          prices, which are the reason anyone opened this page, sat below the
          fold behind a scroll. */}
      <section className="mk-stage relative">
        <DepthField />
        <div className="relative z-10 mx-auto max-w-3xl px-6 pt-6 pb-10 text-center sm:pt-10 sm:pb-16">
          <Reveal>
            <Badge variant="brand" className="mb-4">
              For trades &amp; local service businesses
            </Badge>
          </Reveal>
          {/* Heading and intro render at rest, no entrance animation: they are
              this page's largest paint and hiding them delayed LCP (5.1 s once). */}
          <h1 className="text-balance text-[2rem] font-semibold leading-[1.12] tracking-tight sm:text-5xl sm:leading-tight">
            See the leads before your competitors even look.
          </h1>
          <p className="mt-4 text-pretty text-lg text-muted-foreground">
            Lead sites charge per lead and sell the same name to several of your
            competitors. We find the people near you asking for a plumber, roofer,
            electrician — whatever you do — for one flat monthly price.
          </p>
          <Reveal delay={210} className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button
              variant="brand"
              size="lg"
              className="mk-lift"
              nativeButton={false}
              render={<Link href="/scan" />}
            >
              Run my free scan
            </Button>
            <Button
              variant="outline"
              size="lg"
              className="mk-lift"
              nativeButton={false}
              render={<a href="#pricing" />}
            >
              See pricing
            </Button>
          </Reveal>
          <Reveal as="p" delay={280} className="mt-3 text-xs text-muted-foreground">
            The free scan needs your trade and your city, and that is it. No card, no
            accounts to connect.
          </Reveal>
        </div>
      </section>

      <section id="pricing" className="mk-stage mx-auto max-w-5xl px-6 pb-24">
        <div className="grid gap-6 sm:grid-cols-3">
          {TIERS.map((tier, i) => (
            <Reveal key={tier.name} delay={80 + i * 90} className="flex">
              {/* A small tilt, and the same on every column: the popular plan
                  is already marked, and making it move more than its
                  neighbours would be a thumb on the scale. */}
              <TiltCard max={5} className="flex w-full rounded-xl">
                <Card
                  className={`w-full ${tier.highlighted ? "relative ring-2 ring-brand" : "relative"}`}
                >
                  {tier.highlighted && (
                    <Badge
                      variant="brand"
                      className="absolute -top-2.5 left-1/2 -translate-x-1/2"
                    >
                      Best value
                    </Badge>
                  )}
                  <CardHeader>
                    <CardTitle className="text-lg">{tier.name}</CardTitle>
                    <div className="mt-1 flex items-baseline gap-1">
                      <span className="text-3xl font-semibold tracking-tight">{tier.price}</span>
                      <span className="text-sm text-muted-foreground">{tier.period}</span>
                    </div>
                    <CardDescription className="mt-1">{tier.tagline}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex-1">
                    <ul className="flex flex-col gap-2.5">
                      {tier.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-2 text-sm">
                          <Check className="mt-0.5 size-4 shrink-0 text-brand" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                  <CardFooter className="!border-t-0 !bg-transparent flex-col items-stretch gap-2 pt-0">
                    <Button
                      variant={tier.variant}
                      className="mk-lift w-full"
                      nativeButton={false}
                      // Plain <a> for /api/checkout: next/link would fetch the
                      // route handler and then navigate, opening two checkouts.
                      render={tier.href.startsWith("/api/") ? <a href={tier.href} /> : <Link href={tier.href} />}
                    >
                      {tier.cta}
                    </Button>
                    {/* Price, renewal and how to cancel, right beside the button. */}
                    {tier.renewal && <p className="text-xs text-muted-foreground">{tier.renewal}</p>}
                  </CardFooter>
                </Card>
              </TiltCard>
            </Reveal>
          ))}
        </div>
        {/* This paragraph has now been wrong in both directions, which is worth a
            note so it doesn't flip a third time.

            It first promised Facebook, LinkedIn and Nextdoor as self-serve when
            they weren't. It was then rewritten to say Reddit "runs itself" —
            true at the time, and false since Reddit closed new Data API
            registrations to anything that isn't a moderation tool.

            What is true as of 2026-08-30: the cloud-browser connect works, so
            the signed-in platforms are the ones a customer can switch on alone.
            Reddit is the one that can't currently collect. Whatever this says,
            it has to match what a customer gets on the day they pay. */}
        <Reveal as="p" delay={120} className="mx-auto mt-8 max-w-2xl text-center text-xs text-muted-foreground">
          Facebook, LinkedIn, Nextdoor and X each take one sign-in with your own
          account — about two minutes in a secure browser session you drive
          yourself. Prefer a hand? We&apos;ll do it with you on a call.
        </Reveal>
        <p className="mx-auto mt-4 max-w-2xl text-center text-xs text-muted-foreground">
          No contracts. Cancel any time in Billing. Prices in Canadian dollars, plus tax where it
          applies. Posts from groups you connect are yours alone; posts we find in our own area groups
          go to at most {MAX_SHARED_WITH} contractors in your trade.
        </p>
      </section>
      <SiteFooter width="max-w-5xl" />
    </div>
  )
}
