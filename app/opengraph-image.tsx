import { ImageResponse } from "next/og"

/**
 * The share card every page uses unless it has its own: what a link shows in
 * Messenger, iMessage, Facebook or LinkedIn. Without one a shared link is a
 * bare URL, which is most of how a trade hears about a tool from another.
 * Built at deploy time, no image file to keep in step.
 */
export const alt = "Opportunity AI: local job leads for your trade"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "#0b1220",
          color: "#f8fafc",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              background: "#2563eb",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 40,
              fontWeight: 700,
            }}
          >
            O
          </div>
          <div style={{ fontSize: 36, fontWeight: 600 }}>Opportunity AI</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.05, maxWidth: 980 }}>
            See the leads before your competitors even look.
          </div>
          <div style={{ fontSize: 32, color: "#cbd5e1", maxWidth: 980 }}>
            People near you asking for your trade, scored, with your reply drafted.
          </div>
        </div>
        <div style={{ fontSize: 28, color: "#93c5fd" }}>Free lead scan · 7 days free · $149 CAD a month</div>
      </div>
    ),
    size
  )
}
