import { pageMeta } from "@/lib/page-meta"
// Server layout so this client page gets its own title and description.
export const metadata = pageMeta({
  title: "Sign in",
  description: "Sign in to Opportunity AI to see the local job leads found for your trade.",
  path: "/login",
})

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
