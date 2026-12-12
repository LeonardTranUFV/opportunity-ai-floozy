"use client"

import { useState } from "react"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AuthShell } from "@/components/auth/auth-shell"
import { GoogleButton } from "@/components/auth/google-button"

import { SIGNUP_SMS_TEXT, signupDestination, signupPhone } from "@/lib/signup-details"

export function SignUpForm({ cardTrial, social, source }: { cardTrial: boolean; social: boolean; source: string }) {
  const supabase = createClient()
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [sms, setSms] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (social && !name.trim()) return setError("Please enter your name.")
    const mobile = signupPhone(phone)
    if (social && (phone.trim() || sms) && !mobile) {
      return setError("Enter a valid phone number, including the country code outside Canada or the US.")
    }
    setLoading(true)
    setError(null)
    const next = signupDestination(social, cardTrial, new URLSearchParams(window.location.search).get("next"))
    const metadata = social ? {
      full_name: name.trim(),
      oa_funnel: "start",
      oa_source: source,
      oa_phone: mobile || null,
      oa_sms_consent: sms,
      oa_sms_text: SIGNUP_SMS_TEXT,
      oa_sms_recorded_at: new Date().toISOString(),
    } : undefined

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: metadata,
        emailRedirectTo: social
          ? window.location.origin + "/auth/callback?next=" + encodeURIComponent(next)
          : window.location.origin + next,
      },
    })
    setLoading(false)
    if (error) setError(error.message)
    else if (data.session) window.location.assign(next)
    else setSent(true)
  }

  // A confirmation screen rather than a line of green text. The next thing
  // that has to happen is in their inbox, not on this page, and a screen that
  // says so stops people sitting here waiting for something to load.
  if (sent) {
    return (
      <AuthShell
        title="Check your email"
        subtitle={`We sent a confirmation link to ${email}.`}
        footer={
          <p>
            Wrong address?{" "}
            <button
              type="button"
              onClick={() => setSent(false)}
              className="font-medium text-foreground underline underline-offset-4"
            >
              Use a different one
            </button>
          </p>
        }
      >
        <div className="flex flex-col gap-4 text-sm text-muted-foreground">
          <p>
            Click the link in that email and you&apos;ll be signed straight in. It can take a
            minute to arrive.
          </p>
          <p>
            Nothing there? Check spam — confirmation mail from a new domain lands there more
            often than it should.
          </p>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="Start finding work"
      subtitle={
        cardTrial
          ? "7 days free. Add a card next. Cancel before day 8 to pay nothing."
          : "Free to look. No card until you decide to keep it."
      }
      footer={
        <p>
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-foreground underline underline-offset-4">
            Sign in
          </Link>
        </p>
      }
    >
      <div className="flex flex-col gap-6">
        {!social && <GoogleButton label="Continue with Google" next={cardTrial ? "/billing" : "/"} />}

        <form onSubmit={submit} className="flex flex-col gap-4">
          {social && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Name</Label>
              <Input id="name" autoComplete="name" maxLength={120} value={name}
                onChange={(e) => setName(e.target.value)} required />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@yourcompany.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <p className="text-xs text-muted-foreground">At least 8 characters.</p>
          </div>

          {social && (
            <div className="flex flex-col gap-3">
              <Label htmlFor="phone">Mobile number (optional)</Label>
              <Input id="phone" type="tel" autoComplete="tel" maxLength={30} value={phone}
                onChange={(e) => setPhone(e.target.value)} required={sms} />
              <label className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <input type="checkbox" className="mt-1 size-4 shrink-0" checked={sms}
                  onChange={(e) => setSms(e.target.checked)} />
                {SIGNUP_SMS_TEXT}
              </label>
            </div>
          )}

          {social && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              We save your contact details and signup source in GoHighLevel for account support.
              Your password and card details never go to GoHighLevel.
            </p>
          )}
          <Button type="submit" variant="brand" className="w-full" disabled={loading}>
            {loading ? "Creating your account…" : "Create account"}
          </Button>
        </form>

        {error ? (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <p className="text-xs text-muted-foreground">
          By creating an account you agree to our{" "}
          <Link href="/terms" className="underline underline-offset-4">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </AuthShell>
  )
}
