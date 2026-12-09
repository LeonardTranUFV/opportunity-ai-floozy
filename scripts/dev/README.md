# Local fake Supabase (dev only)

An in-memory stand-in for Supabase (GoTrue + PostgREST) so the real app can run
with `next dev` and be clicked through with no database. **Local only. Never point
it at production, never put real data or real keys in it.**

```
node scripts/dev/fake-supabase.mjs --state <tmp>/fake.json   # port 54321 (or --port N)
node scripts/dev/seed-distribution-demo.mjs [--reset]         # demo data + prints env lines
node scripts/dev/fake-supabase.selftest.mjs                   # self-test (own in-process server)
```

The start command prints the URL, anon key and service-role key (fixed, so they
survive restarts). Put these in `.env.local` (the seed prints them too):

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<printed>
SUPABASE_SERVICE_ROLE_KEY=<printed>
ADMIN_EMAILS=owner@oa.test
```

Logins: `owner@oa.test` / `owner-dev-pass-1`; clients `roof-van@`, `plumb-van@`,
`roof-cgy@`, `new-nosetup@oa.test` / `client-dev-pass-1`.

Tables, primary keys, unique constraints (incl. simple partial unique indexes),
defaults and foreign keys are parsed from `supabase/migrations/*.sql` at start,
so a new migration is picked up on restart. `--lenient` stops unknown columns
being rejected; `--state` keeps data across restarts.

Supported: password sign-in, refresh, getUser, signOut, signUp, admin users
(list/create/get/update/delete), generateLink + verifyOtp (account switch), OTP
code printed to the console; PostgREST filters, or/and, order, range, count/head,
single/maybeSingle, upsert, embeds (alias:fk, `!inner`, nested, filters on embeds),
RLS-ish rules (user JWT sees own `user_id` rows; operator-only tables empty for
users), RPC `adjust_credits` and `bump_rate_limit`.

Not supported: views (`pooled_opportunities` is empty), other RPCs, check
constraints, triggers, real RLS policies, OAuth/PKCE code exchange, email
delivery, `GET /verify` redirect links, realtime, storage, JWKS keys (tokens are
HS256, so `getUser` works; `getClaims` falls back to it).
