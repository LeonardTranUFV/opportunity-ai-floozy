"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CONSENT_EMAIL_TEXT, CONSENT_SMS_TEXT, WAITLIST_TRADES } from "@/lib/waitlist"
import { trackPixel } from "@/lib/pixel"

/**
 * The /start form. Name, trade, area, email, mobile, and two separate consent
 * boxes that start unticked (SMS rules: memory sms-cold-texting-rules).
 *
 * Where they came from: `?src=` / utm_* on this URL, or, if they wandered to
 * /terms and back without them, the first values this browser saw (kept in
 * localStorage only, sent only with the form).
 */
const SOURCE_KEY = "oa_start_source"
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const

interface Trail {
  src: string
  utm: Record<string, string>
  landing: string
  referrer: string
}

function readTrail(): Trail {
  const q = new URLSearchParams(window.location.search)
  const utm: Record<string, string> = {}
  for (const k of UTM_KEYS) {
    const v = q.get(k)
    if (v) utm[k] = v
  }
  const here: Trail = {
    src: q.get("src") || "",
    utm,
    landing: window.location.pathname + window.location.search,
    referrer: document.referrer || "",
  }
  if (here.src || Object.keys(utm).length) {
    try {
      localStorage.setItem(SOURCE_KEY, JSON.stringify(here))
    } catch {
      /* private mode: the URL still has it */
    }
    return here
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SOURCE_KEY) || "null") as Trail | null
    if (saved && (saved.src || Object.keys(saved.utm || {}).length)) return saved
  } catch {
    /* ignore */
  }
  return here
}

const field =
  "h-11 w-full rounded-xl border border-input bg-background px-3.5 text-base outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"

export function StartForm() {
  // Read on landing (so the source is remembered even if they wander off), used on submit.
  const trail = useRef<Trail | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ name: string } | null>(null)

  useEffect(() => {
    trail.current = readTrail()
  }, [])

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const t = trail.current ?? readTrail()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: f.get("name"),
          trade: f.get("trade"),
          area: f.get("area"),
          email: f.get("email"),
          phone: f.get("phone"),
          emailConsent: f.get("emailConsent") === "on",
          smsConsent: f.get("smsConsent") === "on",
          website: f.get("website"),
          src: t.src,
          utm: t.utm,
          landing: t.landing,
          referrer: t.referrer,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || "Something went wrong. Try again in a minute.")
        return
      }
      trackPixel("waitlistJoined", { trade: f.get("trade"), src: t.src || t.utm.utm_source || "direct" })
      setDone({ name: String(f.get("name") || "").trim().split(/\s+/)[0] || "" })
    } catch {
      setError("No connection. Check your signal and try again.")
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.35)] sm:p-8" role="status">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">You&apos;re on the list</p>
        <h2 className="mt-3 font-[family-name:var(--font-archivo)] text-3xl font-black tracking-tight">
          {done.name ? `Thanks, ${done.name}.` : "Thanks."} Your spot is saved.
        </h2>
        <ol className="mt-6 flex flex-col gap-4 text-[15px] leading-relaxed">
          <li>
            <span className="font-semibold">1. We&apos;ll message you within a day</span> to set up your trade and
            the area you work in.
          </li>
          <li>
            <span className="font-semibold">2. Your 7 free days start</span> once your account is set up, not
            before.
          </li>
          <li>
            <span className="font-semibold">3. You answer the jobs you want.</span> Every reply is yours to edit and
            send.
          </li>
        </ol>
        <p className="mt-6 text-sm text-muted-foreground">
          Nothing in your inbox tomorrow? Check spam for a message from Opportunity AI.
        </p>
      </div>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.35)] sm:p-7"
    >
      <div>
        <h2 className="font-[family-name:var(--font-archivo)] text-2xl font-bold tracking-tight">Grab your spot</h2>
        <p className="mt-1 text-sm text-muted-foreground">Takes 30 seconds. We&apos;ll reach out to set you up.</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="name" className="text-sm font-medium">Your name</label>
        <input id="name" name="name" autoComplete="name" required maxLength={120} className={field} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="trade" className="text-sm font-medium">Your trade</label>
          <select id="trade" name="trade" required defaultValue="" className={field}>
            <option value="" disabled>
              Pick one
            </option>
            {WAITLIST_TRADES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="area" className="text-sm font-medium">City or area</label>
          <input
            id="area"
            name="area"
            autoComplete="address-level2"
            placeholder="e.g. Burnaby"
            required
            maxLength={80}
            className={field}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-sm font-medium">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={200} className={field} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="phone" className="text-sm font-medium">Mobile</label>
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="(604) 555-0123"
          required
          maxLength={32}
          className={field}
        />
      </div>

      {/* Honeypot: hidden from people and screen readers. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      <fieldset className="mt-1 flex flex-col gap-3 rounded-xl bg-accent/50 p-3.5">
        <legend className="sr-only">Optional: how we may contact you</legend>
        <label className="flex cursor-pointer gap-3 text-sm leading-snug">
          <input type="checkbox" name="emailConsent" className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" />
          <span>{CONSENT_EMAIL_TEXT}</span>
        </label>
        <label className="flex cursor-pointer gap-3 text-sm leading-snug">
          <input type="checkbox" name="smsConsent" className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" />
          <span>{CONSENT_SMS_TEXT}</span>
        </label>
        <p className="text-xs text-muted-foreground">
          Both boxes are optional. Without them we only contact you about the spot you asked for.
        </p>
      </fieldset>

      <button
        type="submit"
        disabled={busy}
        className="mt-1 h-12 rounded-full bg-foreground px-6 text-base font-semibold text-background transition-opacity disabled:opacity-60"
      >
        {busy ? "Saving your spot…" : "Grab my spot"}
      </button>

      {error ? (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <p className="text-xs leading-relaxed text-muted-foreground">
        By sending this you agree to our{" "}
        <Link href="/terms" className="underline underline-offset-4">Terms</Link> and{" "}
        <Link href="/privacy" className="underline underline-offset-4">Privacy Policy</Link>.
      </p>
    </form>
  )
}
