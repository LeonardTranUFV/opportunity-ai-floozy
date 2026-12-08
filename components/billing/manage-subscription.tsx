"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"

/**
 * Cancel, undo, and update the card — on the Billing page, as easy as signing up.
 *
 * Cancelling asks once ("are you sure") and then says exactly what happens:
 * the date access ends, and that nothing more will be charged.
 */
export function ManageSubscription({
  trialing,
  cancelScheduled,
  endsAtLabel,
  hasCustomer,
}: {
  trialing: boolean
  cancelScheduled: boolean
  /** "Dec 16" — the trial's last day, or the end of the paid period. */
  endsAtLabel: string | null
  hasCustomer: boolean
}) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const send = async (action: "cancel" | "resume" | "portal") => {
    setBusy(action)
    setError(null)
    try {
      const res = await fetch("/api/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
      if (!res.ok) {
        setError(json.error ?? "Something went wrong. Try again in a minute.")
        return
      }
      if (action === "portal" && json.url) {
        window.location.href = json.url
        return
      }
      setConfirming(false)
      router.refresh()
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      setBusy(null)
    }
  }

  const until = endsAtLabel ? ` on ${endsAtLabel}` : " at the end of this period"

  return (
    <div className="flex flex-col gap-3">
      {cancelScheduled ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          {trialing
            ? `Cancelled. Your trial runs until${until.replace(/^ on /, " ")} and your card won't be charged.`
            : `Cancelled. You keep access until${until.replace(/^ on /, " ")} and won't be charged again.`}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {cancelScheduled ? (
          <Button variant="brand" size="sm" disabled={!!busy} onClick={() => send("resume")}>
            {busy === "resume" ? "Saving…" : "Keep my plan"}
          </Button>
        ) : confirming ? (
          <>
            <Button variant="destructive" size="sm" disabled={!!busy} onClick={() => send("cancel")}>
              {busy === "cancel" ? "Cancelling…" : trialing ? "Yes, cancel my trial" : "Yes, cancel my plan"}
            </Button>
            <Button variant="outline" size="sm" disabled={!!busy} onClick={() => setConfirming(false)}>
              Never mind
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => setConfirming(true)}>
            {trialing ? "Cancel trial" : "Cancel plan"}
          </Button>
        )}
        {hasCustomer && (
          <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => send("portal")}>
            {busy === "portal" ? "Opening…" : "Update card or see invoices"}
          </Button>
        )}
      </div>

      {confirming && !cancelScheduled && (
        <p className="text-xs text-muted-foreground">
          {trialing
            ? `Your trial stops${until} and your card is never charged.`
            : `You keep your plan until${until.replace(/^ on /, " ")}, then it stops and you aren't charged again.`}
        </p>
      )}

      {error && (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
