import Link from "next/link"
import { redirect } from "next/navigation"
import { PlanOptions, publicPlanAction } from "@/components/plans/plan-options"
import { CARD_TRIAL_DAYS, PLAN_PRICES, cardTrialOn } from "@/lib/card-trial"
import { PLAN_ALLOWANCES } from "@/lib/credits"
import { FREE_TRIAL_DAYS } from "@/lib/free-trial"
import { createClient } from "@/lib/supabase/server"

export async function generateMetadata() {
  const trial = cardTrialOn()
    ? `${CARD_TRIAL_DAYS} days free with a card, then automatic renewal unless you cancel`
    : `${FREE_TRIAL_DAYS} days free without a card`
  return {
    title: "Pricing",
    description: `Preview local requests for free. Try Opportunity AI for ${trial}. Compare ${PLAN_PRICES.weekly.long} and ${PLAN_PRICES.monthly.long} in CAD.`,
    alternates: { canonical: "/pricing" },
  }
}

export default async function PricingPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect("/billing")

  const cardTrial = cardTrialOn()
  const trialInfo = cardTrial
    ? `New customers choose Weekly or Monthly and add a card. After ${CARD_TRIAL_DAYS} days, your plan renews automatically at the price shown. Cancel in Billing before day ${CARD_TRIAL_DAYS + 1} to avoid the first charge. Checkout confirms eligibility and the first payment date.`
    : `Sign up without a card to try the app for ${FREE_TRIAL_DAYS} days with ${PLAN_ALLOWANCES.trial} credits. To keep scanning and drafting after the trial, choose a plan or use purchased credits.`

  return (
    <div className="min-h-screen bg-[#081328] bg-[radial-gradient(ellipse_60%_32rem_at_50%_0%,#123469,transparent)] text-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-5 py-5 sm:px-8">
        <Link href="/welcome" className="flex items-center gap-2 font-heading font-bold tracking-tight sm:text-lg">
          <span aria-hidden className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 text-white">O</span>
          Opportunity AI
        </Link>
        <nav className="flex items-center gap-5 text-sm font-medium">
          <a href="#comparison" className="hidden hover:underline sm:block">Compare plans</a>
          <Link href="/login" className="rounded-full border border-white/25 px-4 py-2 hover:bg-white/10">Sign in</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-4xl pt-5 pb-7 text-center sm:pt-10 sm:pb-9">
          <h1 className="font-heading text-4xl leading-[1.05] font-bold tracking-[-0.05em] text-balance sm:text-6xl">
            Find local work <span className="text-[#74f5cf]">on your terms.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-balance text-[#cfdbef] sm:text-lg">
            Preview requests in your area for free or try ongoing monitoring for {cardTrial ? CARD_TRIAL_DAYS : FREE_TRIAL_DAYS} days
            {cardTrial ? " with a card." : " without a card."} All prices in CAD.
          </p>
        </div>
        <section id="pricing" aria-label="Find your plan">
          <PlanOptions
            firstCard="scan"
            actions={{
              weekly: publicPlanAction("weekly", cardTrial),
              monthly: publicPlanAction("monthly", cardTrial),
            }}
            trialInfo={trialInfo}
            cancellationInfo="Cancel from Billing in the app, or use the management link in your Stripe email for older subscriptions. Paid access continues through the end of the current billing period."
          />
        </section>
      </main>
      <footer className="mx-auto mt-14 flex max-w-6xl flex-wrap justify-between gap-4 border-t border-white/15 px-5 py-8 text-sm text-[#bfcee6] sm:px-8">
        <span>Floozy Opportunity AI</span>
        <div className="flex gap-5">
          <Link href="/terms" className="hover:underline">Terms of Service</Link>
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
        </div>
      </footer>
    </div>
  )
}
