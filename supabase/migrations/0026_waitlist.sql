-- ─────────────────────────────────────────────────────────────────────────
-- 0026: the "grab your spot" waitlist (/start)
--
-- The ads end with "Your first 7 days are free. Comment <KEYWORD> and we'll
-- send you the link to grab your spot." The link is /start, and each person
-- who fills it in lands here AND in GoHighLevel (lib/ghl.ts), where Leo and
-- Mark answer them by hand first.
--
-- Decisions written down so they survive the next change:
--
--   1. **One row per email.** The form is filled again when someone sees a
--      second video; that updates the row (latest answers, latest source)
--      rather than adding a person twice. The email is stored lowercased so a
--      plain unique index works with an upsert (0014 learned the expression-
--      index lesson the hard way).
--
--   2. **Consent is stored per channel, with the exact wording and its date.**
--      Email and SMS are separate boxes, unticked by default. A null
--      *_consent_at means "no": never email offers / never text them. The row
--      reflects the latest submission, so un-ticking on a re-fill withdraws.
--
--   3. **GHL sync state lives on the row.** If GoHighLevel is down or not
--      configured, the person is still saved; ghl_synced_at stays null and
--      scripts/ghl-backfill.ts --waitlist sends them later.
--
--   4. **No policies.** A prospect list: readable only by the service role.
--
-- NOT applied to production by the PR that adds it. Leo runs it in the
-- Supabase SQL editor, then `npm run check:migrations`.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists waitlist_signups (
  id uuid primary key default gen_random_uuid(),

  email text not null check (email = lower(email)),
  phone text not null,
  name text not null,
  trade text not null,
  area text not null,

  -- Which link they came from: ?src= (e.g. tiktok-john-roofer), else
  -- utm_source, else 'direct'. The GHL tag is src-<source>.
  source text not null default 'direct',
  utm jsonb not null default '{}'::jsonb,
  landing_page text,
  referrer text,

  email_consent_at timestamptz,
  email_consent_text text,
  sms_consent_at timestamptz,
  sms_consent_text text,
  consent_version text not null,

  is_test boolean not null default false,

  ghl_contact_id text,
  ghl_synced_at timestamptz,
  ghl_error text,

  -- Set if they later create an account.
  user_id uuid references auth.users(id) on delete set null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists waitlist_signups_email_idx on waitlist_signups (email);
create index if not exists waitlist_signups_created_idx on waitlist_signups (created_at desc);
create index if not exists waitlist_signups_unsynced_idx on waitlist_signups (created_at) where ghl_synced_at is null;

alter table waitlist_signups enable row level security;
-- Deliberately no policies. See note 4.

comment on table waitlist_signups is
  'The /start waitlist (first 7 days free). Personal data; consent per channel with wording and date; GHL sync state. See migration 0026.';
