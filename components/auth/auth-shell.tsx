import Link from "next/link"
import { ProofPanel, ProofStrip } from "@/components/auth/proof-panel"
import { BrandLogo } from "@/components/brand-logo"

/**
 * The frame every auth screen sits in: proof on the left, the form on the right.
 *
 * Sign-in used to be a lone card floating on a gradient blur — the screen a
 * thousand vibe-coded apps ship, saying nothing about what the product does.
 * That matters more here than on most sign-in pages, because paid ads mean a
 * large share of the people who reach it have never seen the product and are
 * deciding, right there, whether it is real.
 *
 * The left half is hidden below `lg`. On a phone, where roughly three-quarters
 * of paid traffic lands, the form is the whole screen and gets to the point.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string
  subtitle: string
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProofPanel />

      <div className="flex flex-col px-6 py-10 sm:px-10">
        <BrandLogo />

        {/* Centred only from `lg`. On a phone the column is taller than its
            content, so centring buried the heading under a screen of empty
            space and pushed the form toward the fold. */}
        <div className="flex flex-1 lg:items-center">
          <div className="w-full max-w-sm py-8 lg:py-12">
            <div className="mb-8">
              <ProofStrip />
            </div>
            <h1 className="font-[family-name:var(--font-archivo)] text-3xl font-bold tracking-tight">
              {title}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
            <div className="mt-8">{children}</div>
          </div>
        </div>

        {footer ? (
          <div className="max-w-sm text-sm text-muted-foreground">{footer}</div>
        ) : null}
        <p className="-mx-2 mt-4 flex flex-wrap text-xs text-muted-foreground">
          <Link href="/terms" className="inline-flex min-h-11 items-center px-2 underline decoration-dotted underline-offset-4 hover:text-foreground">
            Terms
          </Link>
          <Link href="/privacy" className="inline-flex min-h-11 items-center px-2 underline decoration-dotted underline-offset-4 hover:text-foreground">
            Privacy
          </Link>
          <Link href="/terms#contact" className="inline-flex min-h-11 items-center px-2 underline decoration-dotted underline-offset-4 hover:text-foreground">
            Contact
          </Link>
        </p>
      </div>
    </div>
  )
}
