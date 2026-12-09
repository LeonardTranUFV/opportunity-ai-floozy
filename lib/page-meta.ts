import type { Metadata } from "next"

/**
 * Title, description, canonical and share card for one public page.
 *
 * Next merges metadata shallowly: a page that sets only `title` and
 * `description` still inherits the root layout's whole `openGraph` and
 * `twitter` objects, so every shared link showed the home page's title, text
 * and URL. This builds all three from the same words so each page's share card
 * is its own. The image is the root opengraph-image (one per site), named here
 * because a page-level `openGraph` replaces the file-based image instead of
 * inheriting it (found on the 10 Dec check: no og:image on five pages).
 */
const SHARE_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: "Opportunity AI: local job leads for your trade",
}

export function pageMeta({
  title,
  description,
  path,
  shareTitle,
}: {
  /** The <title>; the root template appends " · Opportunity AI". */
  title: string
  description: string
  path: string
  /** What the share card says, when the tab title is too terse for it. */
  shareTitle?: string
}): Metadata {
  const card = shareTitle ?? `${title} · Opportunity AI`
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: "Opportunity AI",
      url: path,
      title: card,
      description,
      images: [SHARE_IMAGE],
    },
    twitter: { card: "summary_large_image", title: card, description, images: [SHARE_IMAGE.url] },
  }
}
