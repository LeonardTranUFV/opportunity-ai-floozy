-- ─────────────────────────────────────────────────────────────────────────
-- 0027: the admin hands leads out to clients by hand
--
-- Plan: docs/lead-distribution-plan.md. Needs 0021 and 0023. While Floozy's
-- own collection is not connected, the only real leads are in Opportunity
-- AI's own (owner/admin) account. /admin/distribute copies chosen ones into
-- trial clients' accounts as ordinary `opportunities` rows (source_kind
-- 'floozy', the kind the matcher writes), a few a day each.
--
--   lead_distributions  one row per "Confirm" press: who, when, filters and
--                       settings, and whether it was undone
--   lead_assignments    one row per lead per client: the source lead, the
--                       client, the copy in their account, which day it lands
--
-- 0026 is the waitlist branch's number, so this is 0027.
-- Operator data, like lead_matches: RLS on, no policies, service role only.
-- A client must never see which other businesses got the same lead.
--
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists lead_distributions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references auth.users(id) on delete set null,
  created_by_email text,
  created_at timestamptz not null default now(),
  -- The filters and settings as the admin set them, for the record.
  filters jsonb not null default '{}'::jsonb,
  per_client_per_day smallint not null check (per_client_per_day between 1 and 50),
  days smallint not null default 1 check (days between 1 and 14),
  max_clients_per_lead smallint not null default 3 check (max_clients_per_lead between 1 and 10),
  planned integer not null default 0,
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null,
  undo_note text
);

create table if not exists lead_assignments (
  id uuid primary key default gen_random_uuid(),
  distribution_id uuid not null references lead_distributions(id) on delete cascade,
  -- The owner's lead it was copied from. Kept when the owner deletes it, so
  -- the record survives; the client's copy does not depend on it.
  source_opportunity_id uuid references opportunities(id) on delete set null,
  source_post_id uuid references posts(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The copy in the client's account, once it has landed.
  opportunity_id uuid references opportunities(id) on delete set null,
  score integer,
  -- The day it lands (UTC date). Day 1 lands at once; later days are
  -- delivered by the hourly /api/cron/match-leads.
  deliver_on date not null default (now() at time zone 'utc')::date,
  delivered_at timestamptz,
  undone_at timestamptz,
  -- 'kept' when undo left it because the client had already worked on it.
  undo_result text check (undo_result in ('removed', 'cancelled', 'kept')),
  created_at timestamptz not null default now()
);

-- One lead never goes to the same client twice (while not undone).
create unique index if not exists lead_assignments_once
  on lead_assignments (source_opportunity_id, user_id)
  where undone_at is null and source_opportunity_id is not null;

create index if not exists lead_assignments_due_idx
  on lead_assignments (deliver_on)
  where delivered_at is null and undone_at is null;

create index if not exists lead_assignments_user_idx on lead_assignments (user_id, created_at desc);
create index if not exists lead_assignments_batch_idx on lead_assignments (distribution_id);

alter table lead_distributions enable row level security;
alter table lead_assignments enable row level security;
