import Link from "next/link"
import { SiteFooter, SiteHeader } from "@/components/site-chrome"
import { pageMeta } from "@/lib/page-meta"
import { BRAND, CONTACT_EMAIL, LEGAL_ENTITY } from "@/lib/site"

// Title carries no product suffix — the root layout's template appends it.
export const metadata = pageMeta({
  title: "Privacy Policy",
  description:
    "What Opportunity AI stores, where the posts it reads come from, who processes data for us, and how to reach us.",
  path: "/privacy",
})

const LAST_UPDATED = "December 10, 2026"

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader width="max-w-3xl" />

      <main className="mx-auto max-w-3xl px-6 pb-24 text-sm leading-relaxed text-muted-foreground">
        <h1 className="mb-1 text-3xl font-semibold tracking-tight text-foreground">Privacy Policy</h1>
        <p className="mb-10 text-xs">Last updated: {LAST_UPDATED}</p>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">1. What This Policy Covers</h2>
          <p>
            This Privacy Policy explains what information {BRAND}, operated by {LEGAL_ENTITY}
            (&quot;we,&quot; &quot;us&quot;), collects, how we use it, and who we share it with. It applies
            to the {BRAND} website, the free scan and the web application.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">2. Information We Collect</h2>
          <ul className="ml-5 list-disc space-y-2">
            <li>
              <strong className="text-foreground">Account information</strong> — your email address and
              authentication details, managed via our authentication provider (Supabase).
            </li>
            <li>
              <strong className="text-foreground">Business profile</strong> — your business name, pitch,
              and contact details you choose to provide, used to personalize AI-generated outreach.
            </li>
            <li>
              <strong className="text-foreground">Connected platform sessions</strong> — when you connect
              Facebook, LinkedIn, Nextdoor, or another platform, you log in directly on that platform.
              Your login session for that platform is stored locally, tied to your account, and used only
              to monitor the community groups you&apos;ve chosen. We do not receive or store your password
              for that platform.
            </li>
            <li>
              <strong className="text-foreground">Collected post content</strong> — text, author name,
              and public profile links from posts that ask for local services. It comes from three places:
              (a) local community groups we read ourselves, with our own accounts and through a third-party
              data service (Apify), limited to public groups and groups we have joined; (b) the community
              groups you choose to monitor with an account you connect, limited to what that platform
              already shows to your own logged-in account; and (c) public web search results, which the free
              scan uses. We never collect anything behind a wall the reading account cannot already see.
            </li>
            <li>
              <strong className="text-foreground">Free scan details</strong> — the trade and city you type
              into the free scan and, if you give it, the email address to send results to.
            </li>
            <li>
              <strong className="text-foreground">Payment information</strong> — subscription payments are
              processed by Stripe. We do not receive or store your full card number.
            </li>
            <li>
              <strong className="text-foreground">Usage data</strong> — actions you take in the app (scans
              run, drafts generated, credits used), used for billing, product improvement, and support.
            </li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">3. How We Use Information</h2>
          <ul className="ml-5 list-disc space-y-1">
            <li>To operate the Service — monitoring groups, scoring posts, generating outreach drafts.</li>
            <li>To process payments and manage your subscription and usage credits.</li>
            <li>To provide customer support and respond to your requests.</li>
            <li>To improve the Service, including diagnosing bugs and reliability issues.</li>
            <li>To comply with legal obligations.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">4. Third Parties We Share Data With</h2>
          <p className="mb-2">We use the following third-party services to operate the Service. Each processes data on our behalf, under their own terms:</p>
          <ul className="ml-5 list-disc space-y-1">
            <li><strong className="text-foreground">Google Gemini API</strong> — evaluates collected post text and generates outreach drafts.</li>
            <li><strong className="text-foreground">Supabase</strong> — hosts our database and handles authentication.</li>
            <li><strong className="text-foreground">Vercel</strong> — hosts the application.</li>
            <li><strong className="text-foreground">Anthropic Claude API</strong> — evaluates collected post text and generates outreach drafts, alongside Gemini.</li>
            <li><strong className="text-foreground">Stripe</strong> — processes subscription payments. To start the 7-day free trial you add a card in Stripe&apos;s checkout; Stripe stores it and charges it when the trial ends unless you cancel first. We never see the full card number.</li>
            <li><strong className="text-foreground">Apify</strong> — reads public posts in local community groups for us.</li>
            <li><strong className="text-foreground">Serper</strong> — returns public web search results for the free scan.</li>
            <li><strong className="text-foreground">Browserbase</strong> — runs the secure browser session in which you sign in to a platform you choose to connect.</li>
            <li><strong className="text-foreground">GoHighLevel</strong> — our customer messaging system: when you sign up or ask for scan results, your name, email and trade are stored there so we can send you account and trial messages (and, only with your consent, marketing messages).</li>
            <li><strong className="text-foreground">Meta (only if you allow it)</strong> — the Meta pixel measures which ads bring visitors to the site. See section 9.</li>
            <li><strong className="text-foreground">Your own GoHighLevel account (optional)</strong> — if you enable CRM dispatch in Settings, qualified lead details are sent to your connected GoHighLevel account.</li>
          </ul>
          <p className="mt-2">We do not sell your personal information to anyone.</p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">5. Data Retention</h2>
          <p>
            We retain your account and business data for as long as your account is active. Collected post
            data and opportunities are retained until you delete them or they are removed by an automated
            cleanup you configure. You can request deletion of your account and associated data at any
            time.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">6. Data Security</h2>
          <p>
            Your data is isolated at the database level — every table enforces row-level security scoped
            to your account, so no other customer can read it through the application. Data is encrypted
            in transit. Sensitive credentials (API keys, service tokens) are never exposed to the browser.
          </p>
          <p className="mt-3">
            Two exceptions, stated plainly. First, our own staff can access account data where it is
            necessary to operate the service — for support, billing, debugging, or to meet a legal
            obligation. Second, if you have turned on the Shared Opportunity Pool, the opportunities your
            agents find are readable by us and by the limited number of accounts we have authorised. See
            section 7.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            7. The Shared Opportunity Pool (optional)
          </h2>
          <p>
            The Shared Opportunity Pool is <strong>off unless you switch it on</strong>, and you can switch
            it off at any time in Settings. Nothing here applies to you while it is off.
          </p>
          <p className="mt-3">
            While it is on, the opportunities your agents find are added to a shared pool that we, and a
            small number of accounts we have specifically authorised, can read. Those accounts may include
            businesses we work with directly, and they may contact the people in those opportunities. In
            practice this means <strong>a business other than yours may act on an opportunity your agent
            found, including a business that competes with you</strong>. That is the trade: a larger pool
            covers more communities than your own account can reach on its own.
          </p>
          <p className="mt-3">
            Turning the pool off stops your future opportunities being shared immediately. It does not
            retract opportunities already viewed or acted on, because we cannot recall a message someone
            has already sent. If you want previously pooled opportunities deleted, contact us and we will
            remove them.
          </p>
          <p className="mt-3">
            Every read of pooled data is logged with the account that performed it and the time. We do not
            sell pooled data.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">8. Your Rights</h2>
          <p>
            You may access, correct, or request deletion of your personal information at any time by
            contacting us. If you are located in a jurisdiction with additional statutory privacy rights
            (such as the EU/UK GDPR or Canada&apos;s PIPEDA), those rights apply to you in addition to
            what&apos;s described here.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">9. Cookies</h2>
          <p>
            We use essential cookies to keep you signed in. We also use Meta&apos;s pixel to measure which
            ads bring people to the site, but only if you allow it: it stays off, and no Meta script is
            loaded, until you click &quot;Allow&quot; on the banner. If you click &quot;No thanks&quot;, it
            stays off. To change your answer, clear this site&apos;s data in your browser and choose again.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">10. Children&apos;s Privacy</h2>
          <p>The Service is intended for business use by adults and is not directed at children under 18.</p>
        </section>

        <section className="mb-8">
          <h2 className="mb-2 text-lg font-semibold text-foreground">11. Changes to This Policy</h2>
          <p>
            We may update this Privacy Policy from time to time. Material changes will be communicated to
            active subscribers before they take effect.
          </p>
        </section>

        <section id="contact" className="scroll-mt-6 rounded-lg border border-border bg-card p-4">
          <h2 className="mb-2 text-lg font-semibold text-foreground">12. Contact</h2>
          <p>
            Questions about this Privacy Policy, or requests to access or delete your data:{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium text-foreground underline underline-offset-4">
              {CONTACT_EMAIL}
            </a>{" "}
            ({LEGAL_ENTITY}, British Columbia, Canada). See also our{" "}
            <Link href="/terms" className="text-brand underline decoration-dotted underline-offset-4 hover:text-brand/80">
              Terms of Service
            </Link>
            .
          </p>
        </section>
      </main>
      <SiteFooter width="max-w-3xl" />
    </div>
  )
}
