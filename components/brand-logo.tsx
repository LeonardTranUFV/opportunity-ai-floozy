import Link from "next/link"
import { BRAND } from "@/lib/site"

/**
 * The one logo: the blue "O" tile and the product name. Every public header,
 * the auth screens and the app sidebar use this, so the brand cannot drift
 * page by page again (it said "Floozy Opportunity AI" on six of them).
 */
export function BrandMark({ className = "size-8" }: { className?: string }) {
  return (
    <div
      className={`flex aspect-square shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 shadow-sm shadow-blue-600/30 ${className}`}
      aria-hidden
    >
      <span className="font-bold text-white">O</span>
    </div>
  )
}

/** Logo + name, linking home. The link is at least 44px tall for a thumb. */
export function BrandLogo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="-my-1.5 flex min-h-11 w-fit items-center gap-2 py-1.5" aria-label={`${BRAND} home`}>
      <BrandMark />
      <span className="font-[family-name:var(--font-archivo)] text-lg font-bold tracking-tight">{BRAND}</span>
    </Link>
  )
}
