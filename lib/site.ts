/**
 * Public-site facts in one place: the brand name, who runs it, how to reach
 * them, and the switches for claims that need proof before they go live.
 *
 * The company behind the product is being renamed, so the brand a visitor or
 * a client sees is "Opportunity AI" and nothing else. Nothing public names the
 * old company. When the new name is chosen it goes in LEGAL_ENTITY below.
 */

export const BRAND = "Opportunity AI"

// TODO(Leo): replace the email placeholder before the site takes paid traffic.
// It shows on /terms and /privacy (Contact) exactly as written here, so an
// unfilled one is visible on the page rather than silently missing.
//   CONTACT_EMAIL  a support inbox someone reads, e.g. support@<domain>
//   LEGAL_ENTITY   the registered company that operates the service (BC
//                  registry name, confirmed by Leo 10 Dec 2026)
export const CONTACT_EMAIL = "{{CONTACT_EMAIL}}"
export const LEGAL_ENTITY = "1597037 B.C. LTD."

/** True until both placeholders above are filled in. */
export function contactPlaceholdersLeft(): boolean {
  return CONTACT_EMAIL.includes("{{") || LEGAL_ENTITY.includes("{{")
}

/**
 * The lead-rate claim, OFF.
 *
 * The home page used to say "about five a day" from twelve days of one niche
 * on one owner account. New clients get their leads from area collection,
 * which has no measured rate yet, so the number is not something we can
 * promise a stranger. Turn this on only after 14 days of real deliveries in
 * the area named below, and update `perDay` and `basis` to what was measured.
 */
export const LEAD_RATE = {
  show: false,
  perDay: 5,
  area: "the Vancouver area",
  basis:
    "Measured on live accounts over 14 days in the contractor niche. Your number depends on your trade and area.",
}

/** At most this many contractors get the same lead from our area groups (lib/lead-matcher.ts default). */
export const MAX_SHARED_WITH = 5
