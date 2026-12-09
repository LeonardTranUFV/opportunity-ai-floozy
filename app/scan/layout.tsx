import { pageMeta } from "@/lib/page-meta"
// Server layout so this client page gets its own title and description.
export const metadata = pageMeta({
  title: "Free lead scan",
  shareTitle: "Free lead scan: who near you is asking for your trade?",
  description: "Type your trade and your city and see recent public requests for it near you. Free, no card, no account.",
  path: "/scan",
})

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
