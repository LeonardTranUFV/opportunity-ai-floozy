"use client"

import { useEffect, useId, useState } from "react"
import { ArrowRight, Check, Copy, Loader2, LockKeyhole } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PACK_SIZES, formatCad, type PackSize } from "@/lib/credit-packs"
import { CONNECTION_ERROR } from "@/lib/format-error"
import { cn } from "@/lib/utils"

const checkoutError = "Couldn't open Stripe Checkout. Try again in a minute."

function PackRequest({ credits, planLabel }: { credits: string; planLabel: string }) {
  const [result, setResult] = useState<"copied" | "manual" | null>(null)
  const request = `Hi Floozy, I'm on the ${planLabel} plan in Opportunity AI. Could you help me buy ${credits} extra credits as a one-time purchase?`

  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(request)
      setResult("copied")
    } catch {
      setResult("manual")
    }
  }

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        Online top-ups are unavailable. Send this request to your Floozy contact for help with a pack, or{" "}
        <a className="font-medium underline underline-offset-4" href="/pricing">compare plans</a>.
      </p>
      <div className="flex flex-col gap-3 rounded-xl border bg-muted/40 p-4 sm:flex-row sm:items-center">
        <p className="flex-1 select-all">{request}</p>
        <Button type="button" variant="outline" onClick={copyRequest} className="h-11 motion-reduce:transition-none">
          {result === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          {result === "copied" ? "Copied" : "Copy request"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {result === "manual" ? "Select the message above and copy it manually." :
          result === "copied" ? "Paste the message into your email or chat. Nothing has been sent." :
          "Copying this message won’t send it or place an order."}
      </p>
    </div>
  )
}

export function BuyCredits({
  centsPerCredit,
  planLabel,
  enabled,
}: {
  centsPerCredit: number
  planLabel: string
  enabled: boolean
}) {
  const group = useId()
  const [size, setSize] = useState<PackSize>(500)
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const total = size * centsPerCredit
  const credits = size.toLocaleString("en-CA")
  const canBuy = enabled && !unavailable

  // A browser Back from Stripe may restore the page with checkout still busy.
  useEffect(() => {
    const restore = () => setBusy(false)
    window.addEventListener("pageshow", restore)
    return () => window.removeEventListener("pageshow", restore)
  }, [])

  async function buy() {
    if (!canBuy || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/credits/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits: size, expectedTotalCents: total }),
        signal: AbortSignal.timeout(20_000),
      })
      const data = await res.json().catch(() => null)
      if (res.status === 503) {
        setUnavailable(true)
      } else if (!res.ok) {
        setError(typeof data?.error === "string" && res.status < 500 ? data.error : checkoutError)
      } else if (typeof data?.url === "string" && data.url.startsWith("https://checkout.stripe.com/")) {
        window.location.assign(data.url)
        return
      } else {
        setError(checkoutError)
      }
    } catch {
      setError(CONNECTION_ERROR)
    }
    setBusy(false)
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <fieldset disabled={busy} className="min-w-0">
        <legend className="mb-2 text-sm font-medium">
          {canBuy ? "Choose a credit pack" : "Preview a credit pack"}
        </legend>
        <div className="grid grid-cols-6 gap-2 sm:grid-cols-5">
          {PACK_SIZES.map((n, i) => (
            <label key={n} className={cn("relative sm:col-span-1", i < 3 ? "col-span-2" : "col-span-3")}>
              <input
                type="radio"
                name={group}
                value={n}
                checked={size === n}
                onChange={() => { setSize(n); setError(null) }}
                className="peer sr-only"
              />
              <span className={cn(
                "flex min-h-20 cursor-pointer flex-col items-center justify-center rounded-xl border py-3",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand",
                "peer-disabled:cursor-wait motion-safe:transition-colors",
                size === n
                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                  : "bg-card hover:border-brand hover:bg-brand/5"
              )}>
                <span className="font-heading text-xl font-semibold tracking-tight tabular-nums">
                  {n.toLocaleString("en-CA")}<span className="sr-only"> credits</span>
                </span>
                <span className={cn("text-xs tabular-nums", size !== n && "text-muted-foreground")}>
                  {formatCad(n * centsPerCredit)}<span className="sr-only"> CAD</span>
                </span>
              </span>
              {size === n && <Check aria-hidden className="absolute top-1 right-1 size-3 text-emerald-200 sm:top-2 sm:right-2" />}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-4 rounded-xl bg-[#091832] p-4 text-white sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div aria-live="polite" aria-atomic="true">
          <p className="text-sm font-medium text-emerald-200">
            {credits} credits · {canBuy ? "One-time payment" : "Estimated total"}
          </p>
          <p key={total} className="my-1 font-heading text-3xl font-semibold tracking-tight tabular-nums motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
            {formatCad(total)} <span className="text-sm tracking-normal">CAD</span>
          </p>
          <p className="text-xs text-slate-300">Pack credits never expire. Your plan stays the same.</p>
        </div>
        {canBuy && (
          <Button
            type="button"
            variant="brand"
            onClick={buy}
            disabled={busy}
            className="group h-12 bg-blue-600 px-5 text-white hover:bg-blue-700 focus-visible:ring-emerald-200 motion-reduce:transition-none"
          >
            {busy ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <LockKeyhole aria-hidden />}
            {busy ? "Opening checkout…" : "Continue to Stripe"}
            {!busy && <ArrowRight aria-hidden className="motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />}
          </Button>
        )}
      </div>

      {!canBuy && <PackRequest key={size} credits={credits} planLabel={planLabel} />}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>
  )
}
