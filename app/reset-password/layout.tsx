// Server layout so this client page gets its own title and description.
export const metadata = {
  title: "Reset your password",
  description: "Get a link to set a new password for your account.",
  alternates: { canonical: "/reset-password" },
  robots: { index: false },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
