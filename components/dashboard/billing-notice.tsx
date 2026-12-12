import Link from "next/link"
import { ArrowUpRight, WalletCards } from "lucide-react"
import { PLAN_ALLOWANCES } from "@/lib/credits"
import type { SubscriptionSummary } from "@/lib/entitlement"
import { formatDate } from "@/lib/format-date"
import { DismissibleNotice } from "./dismissible-notice"

interface Props {
  userId: string
  subscription: SubscriptionSummary
  credits: { balance: number; plan: string } | null
}

function trialMessage({ state, freeTrial, daysLeft, periodEnd }: SubscriptionSummary) {
  if (freeTrial?.cardRequired) return "Check your trial eligibility and add a card to start scanning."
  if (freeTrial?.ended) return "Your trial has ended. Choose a plan to resume scans and drafts."
  if (freeTrial) return `Your free trial ends ${formatDate(freeTrial.endsAt)}. Review plans to keep scanning.`
  if (state === "trialing" && periodEnd && daysLeft !== null && daysLeft > 0) {
    // Only Billing knows whether cancellation is scheduled.
    return `Your trial ends ${formatDate(periodEnd)}. Check your renewal or cancellation details.`
  }
  return null
}

export function BillingNotice({ userId, subscription, credits }: Props) {
  const { freeTrial, periodEnd, state } = subscription
  const trial = trialMessage(subscription)
  const allowance = credits && PLAN_ALLOWANCES[credits.plan]
  // A display threshold only. Never infer a zero balance from a missing row.
  const low = credits && allowance && Number.isFinite(credits.balance)
    && credits.balance <= allowance * 0.1 && !freeTrial?.ended
  if (!trial && !low) return null

  const balance = low && (credits.balance <= 0
    ? "You’re out of credits."
    : `${credits.balance} ${credits.balance === 1 ? "credit" : "credits"} left.`)
  const version = [
    state, freeTrial?.ended, (freeTrial?.endsAt ?? periodEnd)?.getTime(),
    (freeTrial?.daysLeft ?? subscription.daysLeft ?? Infinity) <= 1,
    low ? (credits.balance <= 0 ? "empty" : "low") : "",
  ].join("-")

  return (
    <DismissibleNotice storageKey={`dashboard:billing:${userId}`} version={version} label="billing reminder">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-blue-50 py-4 pr-12 pl-4 text-sm text-blue-950 ring-1 ring-blue-200 sm:pl-5 dark:bg-blue-950 dark:text-blue-50 dark:ring-blue-800">
        <WalletCards aria-hidden className="hidden size-5 text-blue-600 sm:block dark:text-blue-300" />
        <p className="min-w-[min(100%,16rem)] flex-1">
          {balance && <strong>{balance} </strong>}
          {trial ?? "Check your plan and credit options."}
        </p>
        <Link href="/billing" className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline dark:text-blue-200">
          Review billing <ArrowUpRight aria-hidden className="size-4" />
        </Link>
      </div>
    </DismissibleNotice>
  )
}
