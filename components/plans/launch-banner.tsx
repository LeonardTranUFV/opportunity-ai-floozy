"use client"

import { useRef, useState } from "react"
import { ArrowRight, BadgePercent, X } from "lucide-react"
import styles from "./launch.module.css"

type Props = { saving: number; weeklyTotal: number; monthly: number; weeklyCredits: number; monthlyCredits: number; href?: string; label?: string; terms?: string }

export function LaunchBanner({ saving, weeklyTotal, monthly, weeklyCredits, monthlyCredits, href, label, terms }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <aside className={styles.bar} aria-label="Monthly savings">
      <button type="button" className={styles.deal} onClick={() => dialog.current?.showModal()}>
        <span><BadgePercent size={16} aria-hidden /> SAVE ${saving}</span>
        <strong>Monthly costs ${saving} less than four weekly payments.</strong>
        <b>See the offer <ArrowRight size={16} aria-hidden /></b>
      </button>
      <button type="button" className={styles.close} aria-label="Dismiss offer" onClick={() => setHidden(true)}><X size={18} /></button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="offer-title">
        <form method="dialog"><button className={styles.close} aria-label="Close offer"><X /></button></form>
        <h2 id="offer-title">Save <em>${saving}</em> with Monthly</h2>
        <p>One month costs ${monthly} USD for {monthlyCredits.toLocaleString("en-US")} credits. Four weeks on Weekly cost ${weeklyTotal} USD for {weeklyCredits.toLocaleString("en-US")} credits.</p>
        <p>Monthly monitors up to 30 groups at once. Weekly covers 10.</p>
        {terms && <p>{terms}</p>}
        <a className={styles.cta} href={href || "#pricing"} onClick={() => dialog.current?.close()}>{label || "Compare plans"} <ArrowRight size={18} /></a>
      </dialog>
    </aside>
  )
}
