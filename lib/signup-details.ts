import { toE164 } from "./ghl"

export const SIGNUP_SMS_TEXT =
  "I agree to receive recurring automated texts from Opportunity AI about my account and offers. Consent is optional and isn’t required to buy. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help."

export function signupSource(value: unknown) {
  return value === "instagram" || value === "facebook" ? value : "direct"
}

export function signupPhone(value: unknown) {
  if (typeof value !== "string" || !/^\+?[\d ().-]{9,30}$/.test(value.trim())) return ""
  return toE164(value)
}

export function signupDestination(social: boolean, cardTrial: boolean, next: string | null) {
  if (social) return "/billing?trial=start"
  if (next?.startsWith("/") && !next.startsWith("//") && !/[\\\s]/.test(next)) return next
  return cardTrial ? "/billing" : "/"
}
