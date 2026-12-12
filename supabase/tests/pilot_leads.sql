-- Run as postgres on a disposable migrated database.
begin;
insert into auth.users(id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000003');
insert into public.subscriptions(user_id, plan, status, current_period_end) values
 ('00000000-0000-4000-8000-000000000001','weekly','active',now()+interval '7 days'),
 ('00000000-0000-4000-8000-000000000002','monthly','trialing',now()+interval '7 days');
insert into public.user_credits(user_id,balance) values
 ('00000000-0000-4000-8000-000000000001',100),
 ('00000000-0000-4000-8000-000000000002',4);

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000003';
insert into public.opportunities(user_id, content) values (auth.uid(),'legacy');
do $$
begin
  assert public.pilot_lead_remaining(auth.uid()) = -1;
  begin
    perform public.pilot_lead_remaining('00000000-0000-4000-8000-000000000001');
    raise exception 'cross-account read';
  exception when insufficient_privilege then
    assert sqlerrm = 'pilot_lead_forbidden';
  end;
end $$;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
begin
  assert public.pilot_lead_remaining(auth.uid()) = 3;
  begin
    insert into public.opportunities(user_id, content) values (auth.uid(),'browser');
    raise exception 'direct charge';
  exception when insufficient_privilege then
    assert sqlerrm = 'pilot_lead_service_required';
  end;
end $$;

set local role service_role;
do $$
declare
  w uuid := '00000000-0000-4000-8000-000000000001';
  m uuid := '00000000-0000-4000-8000-000000000002';
begin
  assert public.pilot_lead_remaining(m) = 5;
  begin
    insert into public.opportunities(user_id,content) values(m,'low balance');
    raise exception 'overspent';
  exception when raise_exception then
    assert sqlerrm = 'insufficient_credits';
  end;
  assert public.pilot_lead_remaining(m) = 5;
  assert not exists(select from public.opportunities where user_id=m);
  insert into public.opportunities(user_id,content) values(w,'first lead');
  delete from public.opportunities where user_id=w;
  insert into public.opportunities(user_id,content) values(w,' First  LEAD '),(w,'second');
  assert public.pilot_lead_remaining(w) = 1;
  begin
    insert into public.opportunities(user_id,content) values(w,'third'),(w,'fourth');
    raise exception 'over daily cap';
  exception when raise_exception then
    assert sqlerrm = 'pilot_lead_limit';
  end;
  assert public.pilot_lead_remaining(w) = 1;
  assert (select balance from public.user_credits where user_id=w) = 90;
  assert (select count(*) from public.credit_transactions where user_id=w and amount=-5 and reason='pilot_lead') = 2;
end $$;
reset role;

-- Simulate earlier deliveries in this period with one remaining per tier.
insert into public.pilot_lead_ledger(user_id,content_hash,opportunity_id,delivery_day,period_end)
select user_id,sha256(convert_to(i::text,'UTF8')),gen_random_uuid(),current_date-2,current_period_end
from public.subscriptions cross join lateral generate_series(1,case plan when 'weekly' then 17 else 99 end) i
where user_id in ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');
update public.user_credits set balance=5 where user_id='00000000-0000-4000-8000-000000000002';
set local role service_role;
do $$
declare
  u uuid;
begin
  foreach u in array array['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002']::uuid[] loop
    assert public.pilot_lead_remaining(u) = 1;
    insert into public.opportunities(user_id,content) values(u,'last');
    assert public.pilot_lead_remaining(u) = 0;
    begin
      insert into public.opportunities(user_id,content) values(u,'extra');
      raise exception 'over period cap';
    exception when raise_exception then
      assert sqlerrm = 'pilot_lead_limit';
    end;
    update public.subscriptions set current_period_end=current_period_end+interval '1 month' where user_id=u;
    assert public.pilot_lead_remaining(u) = (case when u=auth.uid() then 0 else 4 end);
  end loop;
end $$;
rollback;
