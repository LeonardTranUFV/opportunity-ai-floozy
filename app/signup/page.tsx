import { signupSource } from "@/lib/signup-details"
import { cardTrialOn } from "@/lib/card-trial"
import { SignUpForm } from "./signup-form"

// Resolve the checkout destination on the server.
export const dynamic = "force-dynamic"

export const metadata = {
  title: "Create your account",
  description: "Eligible new accounts get 7 days free with a card. Then $49/week or $149/month USD, billed automatically. Cancel anytime.",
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
