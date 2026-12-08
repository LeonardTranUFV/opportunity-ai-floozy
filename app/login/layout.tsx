// Server layout so this client page gets its own title and description.
export const metadata = {
  title: "Sign in",
  description: "Sign in to see the local job leads found for your trade.",
  alternates: { canonical: "/login" },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
