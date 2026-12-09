import Link from "next/link"
import { BrandLogo } from "@/components/brand-logo"
import { BRAND } from "@/lib/site"

/**
 * Header and footer for the signed-out pages (home, pricing, terms, privacy).
 * One component so the brand, the links and the tap sizes match everywhere.
 * Every link is at least 44px tall: the audit measured 15-28px targets.
 */

const NAV_LINK = "inline-flex min-h-11 items-center px-2 text-muted-foreground hover:text-foreground"

export function SiteHeader({ width = "max-w-6xl", showPricing = true }: { width?: string; showPricing?: boolean }) {
  return (
    <header className={`relative z-10 mx-auto flex ${width} items-center justify-between gap-4 px-6 py-4 sm:py-6`}>
      <BrandLogo />
      <nav className="flex items-center gap-1 text-sm sm:gap-3">
        {showPricing && (
          <Link href="/pricing" className={NAV_LINK}>
            Pricing
          </Link>
        )}
        <Link
          href="/login"
          className="mk-lift inline-flex min-h-11 items-center rounded-full bg-foreground px-5 font-medium text-background"
        >
          Sign in
        </Link>
      </nav>
    </header>
  )
}

export function SiteFooter({ width = "max-w-6xl" }: { width?: string }) {
  return (
    <footer className="border-t border-border">
      <div
        className={`mx-auto flex ${width} flex-col gap-2 px-6 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between`}
      >
        <span>
          © {new Date().getFullYear()} {BRAND}
        </span>
        <nav className="-mx-2 flex flex-wrap">
          <Link href="/pricing" className={NAV_LINK}>
            Pricing
          </Link>
          <Link href="/terms" className={NAV_LINK}>
            Terms
          </Link>
          <Link href="/privacy" className={NAV_LINK}>
            Privacy
          </Link>
          <Link href="/terms#contact" className={NAV_LINK}>
            Contact
          </Link>
          <Link href="/login" className={NAV_LINK}>
            Sign in
          </Link>
        </nav>
      </div>
    </footer>
  )
}
