import Link from "next/link"
import { Radar } from "lucide-react"
import { redirect } from "next/navigation"
import { OfferStrip, PlanDetails, PlanOptions, publicPlanAction } from "@/components/plans/plan-options"
import { createClient } from "@/lib/supabase/server"

export const metadata = {
  title: "Pricing",
  description: "Try Opportunity AI free for 7 days with a card. Then $49 per week or $149 per month in USD. Cancel anytime.",
}

export default async function PricingPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect("/billing")
  const trialInfo = "Eligible new customers get 7 days free after adding a card. Your plan renews automatically at the displayed USD price unless you cancel before the trial ends."
  const actions = {weekly: publicPlanAction("weekly"), monthly: publicPlanAction("monthly")}
  return (
    <div className="min-h-screen bg-[#0c0e13] text-white">
      <OfferStrip action={actions.monthly} />
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-5 py-5 sm:px-8">
        <Link href="/welcome" className="flex items-center gap-2 font-heading font-bold tracking-tight sm:text-lg">
          <Radar aria-hidden className="text-[#dcff48]"/>
          Opportunity AI
        </Link>
        <nav className="flex items-center gap-5 text-sm font-medium">
          <a href="#comparison" className="hidden hover:underline sm:block">Compare plans</a>
          <Link href="/login" className="rounded-full border border-white/25 px-4 py-2 hover:bg-white/10">Sign in</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl">
        <PlanOptions actions={actions} eligible trialInfo={trialInfo} />
        <div className="mx-auto mt-10 max-w-[1050px] px-5 sm:px-7">
          <PlanDetails trialInfo={trialInfo} cancellationInfo="Cancel anytime under Plan & Credits. Cancel before day 8 to avoid the first charge. Paid access continues through the end of the billing period." />
        </div>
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
