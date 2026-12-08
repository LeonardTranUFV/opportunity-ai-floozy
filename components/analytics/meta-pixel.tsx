"use client"

import Link from "next/link"
import Script from "next/script"
import { usePathname, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useRef, useSyncExternalStore } from "react"
import { trackPixelPageView } from "@/lib/pixel"

/**
 * The Meta Pixel, mounted once in the root layout — and only after the visitor
 * says yes.
 *
 * Renders nothing at all unless NEXT_PUBLIC_META_PIXEL_ID is set, so local
 * development and any deployment without an ad account stay clean. With it
 * set, a small banner asks first, and the script is not added to the page
 * until "Allow" is clicked: Quebec's Law 25 and the GDPR treat an ad pixel as
 * non-essential tracking that needs opt-in, and loading it first and asking
 * second is the thing they prohibit. "No thanks" is as big as "Allow" and is
 * remembered just as long.
 *
 * Every trackPixel() call in lib/pixel.ts is already a no-op while `fbq` is
 * missing, so nothing else changes when someone declines.
 *
 * If events stop arriving after "Allow", check the CSP in next.config.ts
 * first. A pixel blocked by CSP fails silently.
 */

const CHOICE_KEY = "ad-measurement-consent"
type Choice = "granted" | "denied" | null

function readChoice(): Choice {
  try {
    const v = window.localStorage.getItem(CHOICE_KEY)
    return v === "granted" || v === "denied" ? v : null
  } catch {
    return null
  }
}

function PixelPageViews() {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  // The base snippet already fires PageView on load, so firing again on the
  // first render would double-count every landing. Report only navigations
  // after it.
  const seenFirst = useRef(false)

  useEffect(() => {
    if (!seenFirst.current) {
      seenFirst.current = true
      return
    }
    trackPixelPageView()
  }, [pathname, searchParams])

  return null
}

const listeners = new Set<() => void>()
let sessionChoice: Choice = null

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener("storage", onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function MetaPixel() {
  const pixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID
  // "server" during server render and hydration: the server can't see
  // localStorage, so the banner is never in the HTML and never flashes for
  // someone who already chose.
  const choice = useSyncExternalStore<Choice | "server">(
    subscribe,
    () => readChoice() ?? sessionChoice,
    () => "server"
  )

  if (!pixelId || choice === "server") return null

  const decide = (value: "granted" | "denied") => {
    sessionChoice = value
    try {
      window.localStorage.setItem(CHOICE_KEY, value)
    } catch {
      // Private mode: the choice holds for this visit only (sessionChoice).
    }
    listeners.forEach((l) => l())
  }

  if (choice === null) {
    return (
      <div
        role="region"
        aria-label="Ad measurement choice"
        className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex max-w-xl flex-col gap-3 rounded-xl border bg-background/95 p-4 text-sm shadow-lg backdrop-blur sm:flex-row sm:items-center"
      >
        <p className="flex-1 text-muted-foreground">
          May we use Meta&apos;s pixel to see which ads bring people here? It&apos;s off unless you allow it.{" "}
          <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
            Privacy
          </Link>
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={() => decide("denied")}
            className="h-9 flex-1 rounded-md border px-4 font-medium hover:bg-muted sm:flex-none"
          >
            No thanks
          </button>
          <button
            type="button"
            onClick={() => decide("granted")}
            className="h-9 flex-1 rounded-md border px-4 font-medium hover:bg-muted sm:flex-none"
          >
            Allow
          </button>
        </div>
      </div>
    )
  }

  if (choice !== "granted") return null

  return (
    <>
      <Script id="meta-pixel" strategy="afterInteractive">
        {`!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window,document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${pixelId}');
fbq('track', 'PageView');`}
      </Script>

      {/* useSearchParams needs a Suspense boundary or it opts the whole
          route out of static rendering. */}
      <Suspense fallback={null}>
        <PixelPageViews />
      </Suspense>
    </>
  )
}
