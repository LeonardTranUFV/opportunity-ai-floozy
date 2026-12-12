import type { Metadata } from "next"
import Link from "next/link"
import { ArrowDown, ArrowRight, Crosshair, MapPin, MessageSquareText, Radar } from "lucide-react"
import { CARD_TRIAL_DAYS, PLAN_PRICES, cardTrialOn } from "@/lib/card-trial"
import { FREE_TRIAL_DAYS } from "@/lib/free-trial"
import { slug } from "@/lib/ghl"
import styles from "./start.module.css"

const title = "Find local jobs for your trade"
const description =
  "Find homeowners asking for your trade in local community groups, see which requests fit your work, and get a reply you can edit. Try Opportunity AI free for 7 days."

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/start" },
  openGraph: { title, description, url: "/start" },
  twitter: { card: "summary_large_image", title, description },
}

const demos = [
  {
    file: "find",
    title: "Find a job worth quoting.",
    description: "See how Opportunity AI surfaces requests from community groups and shows how well they fit your trade and service area.",
    label: "Find a local job request",
    Icon: Crosshair,
  },
  {
    file: "reply",
    title: "Get a head start on your reply.",
    description: "Open a request and start with a draft that uses details from the post. Edit it, then send it yourself.",
    label: "Draft and edit a reply",
    Icon: MessageSquareText,
  },
]

export default async function StartPage({
  searchParams,
}: {
  searchParams: Promise<{ src?: string | string[]; utm_source?: string | string[] }>
}) {
  const { src, utm_source } = await searchParams
  const source = slug(Array.isArray(src) ? src[0] : src)
    || slug(Array.isArray(utm_source) ? utm_source[0] : utm_source)
    || "social"
  const signup = `/signup?${new URLSearchParams({ src: source, funnel: "start" })}`
  const requiresCard = cardTrialOn()
  const days = requiresCard ? CARD_TRIAL_DAYS : FREE_TRIAL_DAYS
  const prices = `${PLAN_PRICES.weekly.short} or ${PLAN_PRICES.monthly.short} CAD`
  const offer = requiresCard
    ? `Create your account, then add a card at checkout. After ${days} free days, your chosen plan renews automatically at ${prices} until you cancel. Cancel in Billing before day ${days + 1} to avoid a charge.`
    : `Create an account and try it for ${days} days without a card. Paid plans are ${prices} if you decide to subscribe.`

  return (
    <div className={styles.page}>
      <header className={`${styles.shell} ${styles.header}`}>
        <Link href="/" className={styles.brand}>
          <span className={styles.brandMark}><Radar size={18} aria-hidden="true" /></span>
          Opportunity AI
        </Link>
        <nav className={styles.headerLinks} aria-label="Main navigation">
          <a className={styles.navDemo} href="#demos">Demos</a>
          <Link href="/login" className={styles.signIn}>Sign in <ArrowRight size={14} aria-hidden="true" /></Link>
        </nav>
      </header>

      <main>
        <section className={`${styles.shell} ${styles.hero}`} aria-labelledby="start-title">
          <div className={styles.heroCopy}>
            <h1 id="start-title">Find local jobs.<br /> <span>Reply while<br className={styles.desktopBreak} /> they’re fresh.</span></h1>
            <p className={styles.intro}>
              See who’s asking for a contractor in your area, with a reply ready to make your own.
            </p>
            <Link href={signup} className={styles.primary} aria-describedby="start-offer">
              Start my {days}-day free trial <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <p id="start-offer" className={styles.offer}>{offer}</p>
            <a href="#demos" className={styles.demoLink}>See how it works <ArrowDown size={15} aria-hidden="true" /></a>
          </div>

          <figure className={styles.stage}>
            <figcaption className={styles.stageCaption}>
              <Radar size={17} aria-hidden="true" /> Sample walkthrough
            </figcaption>
            <div className={styles.request}>
              <div className={styles.cardTop}>
                <span className={styles.cardLabel}><span className={styles.liveDot} /> Job request</span>
                <span className={styles.match}>96 / 100 match</span>
              </div>
              <p className={styles.jobTitle}>Roof leak after last night’s rain</p>
              <p className={styles.location}><MapPin size={14} aria-hidden="true" /> Surrey, BC <span aria-hidden="true">·</span> Roofing</p>
              <p className={styles.jobText}>
                “Water’s coming in above our upstairs window. Anyone know a roofer who can take a look this week?”
              </p>
            </div>
            <div className={styles.draft}>
              <div className={styles.cardTop}>
                <span className={styles.cardLabel}><MessageSquareText size={16} aria-hidden="true" /> Drafted reply</span>
                <span className={styles.editLabel}>Ready to edit</span>
              </div>
              <p className={styles.draftText}>
                Hi! I’m a roofer in Surrey. Could you send a photo of the leak and let me know what part of Surrey you’re in? I can check when I’m free to take a look.
              </p>
            </div>
            <p className={styles.stageNote}>You review and send every reply.</p>
          </figure>
        </section>

        <section id="demos" className={styles.demoSection} aria-labelledby="demo-title">
          <div className={styles.shell}>
            <div className={styles.demoHeading}>
              <h2 id="demo-title">From local post to first reply.</h2>
              <p>See both steps in the app with sample requests.</p>
            </div>
            <div className={styles.demoGrid}>
              {demos.map(({ file, title, description, label, Icon }) => (
                <article key={file} className={styles.demoCard}>
                  <div className={styles.demoCopy}>
                    <span className={styles.demoIcon}><Icon size={20} aria-hidden="true" /></span>
                    <div>
                      <h3>{title}</h3>
                      <p>{description}</p>
                    </div>
                  </div>
                  <video
                    className={styles.video}
                    controls
                    muted
                    playsInline
                    preload="none"
                    width={1280}
                    height={720}
                    poster={`/demos/${file}.jpg`}
                    aria-label={label}
                  >
                    <source src={`/demos/${file}.mp4`} type="video/mp4" />
                    <a href={`/demos/${file}.mp4`}>{label} (MP4)</a>
                  </video>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={`${styles.shell} ${styles.close}`} aria-labelledby="trial-title">
          <h2 id="trial-title">Try it in your service area.</h2>
          <Link href={signup} className={styles.primary} aria-describedby="close-offer">
            Start my {days}-day free trial <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <p id="close-offer" className={styles.offer}>{offer}</p>
        </section>
      </main>

      <footer className={`${styles.shell} ${styles.footer}`}>
        <span>© {new Date().getFullYear()} Opportunity AI</span>
        <nav aria-label="Footer">
          <Link href="/pricing">Pricing</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
        </nav>
      </footer>
    </div>
  )
}
