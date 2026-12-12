import { signupSource } from "@/lib/signup-details"
import { cardTrialOn } from "@/lib/card-trial"
import { SignUpForm } from "./signup-form"

/**
 * Server wrapper so the promise under the heading matches the deployment:
 * with the card trial switched on (lib/card-trial.ts), "no card until you
 * decide" would no longer be true.
 */
export const dynamic = "force-dynamic"

export const metadata = {
  title: "Create your account",
  description: "Start a 7-day free trial and see local job leads for your trade.",
  alternates: { canonical: "/signup" },
}

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ funnel?: string | string[]; src?: string | string[] }>
}) {
  const { funnel, src } = await searchParams
  return <SignUpForm cardTrial={cardTrialOn()} social={funnel === "start"} source={signupSource(src)} />
}
