"use client"

import { useState, useSyncExternalStore, type ReactNode } from "react"
import { X } from "lucide-react"

// Session storage is tab-local. A changed lead, a new billing period or a
// more urgent balance should be visible even within the same session.
const subscribe = () => () => {}
const serverSnapshot = () => false

export function DismissibleNotice({
  storageKey, version, label, children,
}: {
  storageKey: string
  version: string
  label: string
  children: ReactNode
}) {
  const [hidden, setHidden] = useState<string>()
  const persisted = useSyncExternalStore(subscribe, () => {
    try {
      return sessionStorage.getItem(storageKey) === version
    } catch {
      return false
    }
  }, serverSnapshot)

  const id = storageKey + version
  if (persisted || hidden === id) return null

  return (
    <aside aria-label={label} className="relative">
      {children}
      <button
        type="button"
        aria-label={`Dismiss ${label}`}
        className="absolute top-2 right-2 grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
        onClick={() => {
          setHidden(id)
          try {
            sessionStorage.setItem(storageKey, version)
          } catch {
            // Dismissal still works for this render if storage is disabled.
          }
        }}
      >
        <X className="size-4" aria-hidden />
      </button>
    </aside>
  )
}
