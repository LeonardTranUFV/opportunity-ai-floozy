import { CARD_TRIAL_DAYS } from "./card-trial";

export function isFullTrial(sub: Record<string, unknown>, now = Date.now()) {
  const { trial_start: start, trial_end: end } = sub;
  return sub.status === "trialing" && !sub.cancel_at_period_end &&
    typeof start === "number" && typeof end === "number" &&
    end - start === CARD_TRIAL_DAYS * 86400 && end * 1000 > now &&
    now - start * 1000 < 86400000;
}
