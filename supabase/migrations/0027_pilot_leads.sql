-- Paid Pilot delivery. Run as one migration. Manual paid scans must use
-- a service client for the final INSERT, after checking ownership server-side.
-- Browser inserts still work for legacy accounts without a paid plan.
create table if not exists public.pilot_lead_ledger (
  user_id uuid not null references auth.users(id) on delete cascade,
  content_hash bytea not null,
  source_post_id uuid,
  -- No opportunity/post FK. Deleting either must never restore allowance.
  opportunity_id uuid not null,
  delivery_day date,
  period_end timestamptz,
  primary key (user_id, content_hash)
);
alter table public.pilot_lead_ledger enable row level security;
revoke all on public.pilot_lead_ledger from public, anon, authenticated, service_role;
create index if not exists pilot_lead_source on public.pilot_lead_ledger(user_id, source_post_id);
create index if not exists pilot_lead_day on public.pilot_lead_ledger(user_id, delivery_day);
create index if not exists pilot_lead_period on public.pilot_lead_ledger(user_id, period_end);

-- As in 0017, equivalent post text across agents/collectors is one lead.
-- Remember prior leads without spending credits or counting them toward caps.
insert into public.pilot_lead_ledger(user_id, content_hash, source_post_id, opportunity_id)
select user_id, sha256(convert_to(lower(trim(regexp_replace(content, '\s+', ' ', 'g'))), 'UTF8')),
       source_post_id, id
from public.opportunities
on conflict do nothing;

-- Remaining slots, independent of credit balance. Use the same Stripe period
-- identity as ensurePlanCredits, including an initial bucket before the end
-- timestamp arrives. A renewal never resets the UTC daily cap.
create or replace function public.pilot_lead_remaining(p_user_id uuid)
returns integer language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  tier text;
  period_key timestamptz;
  today date := (statement_timestamp() at time zone 'UTC')::date;
  used_today integer;
  used_period integer;
begin
  if current_setting('role') <> 'service_role'
     and (auth.uid() is null or auth.uid() <> p_user_id) then
    raise exception 'pilot_lead_forbidden' using errcode = '42501';
  end if;

  select plan, coalesce(current_period_end, 'infinity'::timestamptz)
    into tier, period_key from public.subscriptions
    where user_id = p_user_id and status in ('active', 'trialing', 'past_due')
      and plan in ('weekly', 'monthly');
  if not found then return -1; end if;

  select count(*) into used_today from public.pilot_lead_ledger
    where user_id = p_user_id and delivery_day = today;
  select count(*) into used_period from public.pilot_lead_ledger
    where user_id = p_user_id and period_end = period_key;
  return greatest(0, least(
    (case tier when 'monthly' then 5 else 3 end) - used_today,
    (case tier when 'monthly' then 100 else 20 end) - used_period
  ));
end;
$$;
revoke all on function public.pilot_lead_remaining(uuid) from public, anon;
grant execute on function public.pilot_lead_remaining(uuid) to authenticated, service_role;

create or replace function public.meter_pilot_lead()
returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  period_key timestamptz;
  fingerprint bytea;
begin
  -- Serialize all paid deliveries for one subscriber, including renewals.
  -- Under READ COMMITTED the subsequent volatile queries see the last
  -- holder's committed ledger entries. adjust_credits also locks the balance.
  select coalesce(current_period_end, 'infinity'::timestamptz) into period_key
    from public.subscriptions
    where user_id = new.user_id and status in ('active', 'trialing', 'past_due')
      and plan in ('weekly', 'monthly')
    for no key update;
  if not found then return new; end if;
  if current_setting('role') <> 'service_role' then
    raise exception 'pilot_lead_service_required' using errcode = '42501';
  end if;

  fingerprint := sha256(convert_to(lower(trim(regexp_replace(new.content, '\s+', ' ', 'g'))), 'UTF8'));
  if exists (
    select 1 from public.pilot_lead_ledger
    where user_id = new.user_id
      and (content_hash = fingerprint or source_post_id = new.source_post_id)
  ) then
    -- Keep separate agent cards, without charging for a repeat.
    return new;
  end if;

  if public.pilot_lead_remaining(new.user_id) = 0 then
    raise exception 'pilot_lead_limit' using errcode = 'P0001';
  end if;
  insert into public.pilot_lead_ledger
    (user_id, content_hash, source_post_id, opportunity_id, delivery_day, period_end)
  values
    (new.user_id, fingerprint, new.source_post_id, new.id,
     (statement_timestamp() at time zone 'UTC')::date, period_key);
  perform public.adjust_credits(new.user_id, -5, 'pilot_lead',
    jsonb_build_object('opportunity_id', new.id, 'source_post_id', new.source_post_id));
  return new;
end;
$$;
revoke all on function public.meter_pilot_lead() from public, anon, authenticated, service_role;

-- AFTER avoids billing skipped ON CONFLICT rows. Any exception rolls back
-- the opportunity, ledger and transaction together, including batch inserts.
drop trigger if exists meter_pilot_lead on public.opportunities;
create trigger meter_pilot_lead after insert on public.opportunities
  for each row execute function public.meter_pilot_lead();
