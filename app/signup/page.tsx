import { pageMeta } from "@/lib/page-meta"
import { cardTrialOn } from "@/lib/card-trial"
import { SignUpForm } from "./signup-form"

/**
 * Server wrapper so the promise under the heading matches the deployment:
 * with the card trial switched on (lib/card-trial.ts), "no card until you
 * decide" would no longer be true.
 */
export const dynamic = "force-dynamic"

export const metadata = pageMeta({
  title: "Create your account",
  description: "Create your Opportunity AI account, start the 7-day free trial and see local job leads for your trade.",
  path: "/signup",
})

export default function SignUpPage() {
  return <SignUpForm cardTrial={cardTrialOn()} />
}
