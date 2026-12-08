// Server layout so this client page gets its own title and description.
export const metadata = {
  title: "Free lead scan",
  description:
    "See who near you has asked for your trade in the last 90 days. Free, no card, results in about a minute.",
  alternates: { canonical: "/scan" },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
