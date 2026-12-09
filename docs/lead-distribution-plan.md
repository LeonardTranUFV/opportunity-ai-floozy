# Lead distribution: hand leads to trial clients from the admin account

Status: built in this branch (10 Dec 2026). Short plan, plain English. Code: `lib/lead-distribution.ts`,
`/admin/distribute`, migration `0027_lead_distribution.sql`.

## Leo's open decisions (defaults are already in the code; change any of them later)

| # | Question | Default we picked | Why |
|---|---|---|---|
| 1 | How many clients may get the same lead? | **3** (screen allows 1-5) | Today there are ~1-2 fresh owner leads a day. One-client-only would run dry in a day; 3 keeps it fair without every roofer in town calling the same homeowner. |
| 2 | Leads per client per day | **5** (screen allows 1-20) | Leo's "about 5 a day". Counts every lead the client got from us that day (hand-out + matcher). |
| 3 | Oldest lead we hand out | **14 days** (screen: 1-60) | Owner leads are few; a 2-week-old request is often still open. Pick 3-7 days once Apify runs. |
| 4 | Lowest score | **50** (not the matcher's 60) | The 9 Dec hand check found most real requests scored exactly 55 (scorer fallback). At 60 we would drop ~45% of real jobs. |
| 5 | Which leads may be handed out? | **Leads in Opportunity AI's own accounts** (the admin/owner accounts in `ADMIN_EMAILS` and the collector accounts). Never another client's own leads. | Another client's leads are theirs. The opt-in Shared Pool (Terms 8) could be added later; it is OFF here. |
| 6 | Lead with no known area (77% of owner leads say "Not specified") | We first fill the area from the **group/neighbourhood name** or the **owner agent's location**; still unknown = only handed out when the admin ticks "include unknown area" | Better a guess we label than a blank, but never send a Calgary roofer a lead we can't place. |
| 7 | Trial clients or paying clients first? | **Trial clients first**, then fewest leads this week | The 7-day trial is where they decide to pay. |
| 8 | Tell the client by email? | **No email from this screen.** Leads show in their app. The morning CSV email picks them up on its own once Gmail is switched on. | Rule: no messages to real clients until Leo switches email on. |

## What a "lead" is here

- **Owner leads (today's real supply):** `opportunities` rows in the admin/owner account (Leo's 25 Nextdoor/Facebook
  sources, ~1-2 fresh a day, ~600 pending). These are the leads this screen hands out.
- **Floozy/Apify leads (future):** posts collected in Floozy area groups. The hourly matcher (`lib/lead-matcher.ts`)
  already hands those out by itself (`lead_matches`); once `APIFY_TOKEN` is set, this screen is the top-up, not the
  main road. Both count toward the same per-client daily cap.
- **The Shared Pool (Terms 8):** other clients' opted-in leads. Not used here (decision 5).

A handed-out lead is a **copy** of the owner's row, written into the client's own account as an ordinary
`opportunities` row (`source_kind = 'floozy'`, the same kind the matcher writes), so it shows on the client's
Opportunities page, dashboard, CRM, reply drafts and morning email with no new client code. The client never gets read
access to the owner's row or post. The card says "Found by Opportunity AI in <group>" and why they got it
("Roofing in Burnaby, picked for you by the Opportunity AI team").

## Matching (plain rules, no AI, nothing paid)

1. **Trade:** the lead's trade = the owner agent's trade template, else the closest trade by the words in the lead
   (category, summary). A client gets a lead only if that trade is in their company profile. The admin can force a
   trade in the filter.
2. **Area:** the lead's city/area = the city the post names, else the group/neighbourhood name (e.g. "Burnaby
   Heights" -> Burnaby -> Metro Vancouver), else the owner agent's location. A client gets it if one of their service
   areas covers it (same rule as the matcher: whole area, or only the cities they ticked).
3. **Request type:** the client's "jobs to never send you" words block a lead; "jobs you want most" words put it first.
   The admin can also filter by a word ("leak", "furnace").
4. **Never twice:** the same lead never goes to the same client twice (unique key), and never to more than N clients
   in total (decision 1, counting the matcher too).

## Fairness

Round-robin: clients take turns, one lead per turn, best-scored lead that fits them and has the fewest holders.
Turn order: trial clients first, then whoever got the fewest leads in the last 7 days. It stops when every client hits
their cap or the fitting leads run out. The preview shows exactly who gets what before anything is written.

## Spread over N days

"Days: 3" makes 3 x the daily amount per client: day 1 lands at once, days 2-3 are written as scheduled assignments
and delivered by the existing hourly cron (`/api/cron/match-leads`, which now delivers due assignments first). No new
cron. Undo before a day lands cancels it.

## Undo

Every confirm is one **batch** with who/when/filters. "Undo batch" removes the copies from the clients' accounts and
cancels scheduled days. A copy the client already worked on (status changed, comment/DM sent, notes) is **kept** and
the screen says how many were kept, so we never pull a lead from someone mid-conversation.

## Screens

```
/admin  (top of the page)
+-- Clients -------------------------------------------------------------+
| 3 new in 24 h  ·  5 new in 7 d  ·  4 on trial  ·  1 paying             |
| 2 have no trade or area set  ·  7 leads handed out today               |
| NEW  bob@roofco.ca   Roofing · Metro Vancouver   trial day 1   0 today  |
| NEW  ann@hvac.ca     (no trade/area yet)          trial day 1   0 today  |
|      ...                                    [ Distribute leads -> ]    |
+------------------------------------------------------------------------+

/admin/distribute
+-- 1. Leads to hand out -------------------+-- 2. Clients --------------+
| Trade [Any v]  Area [Metro Vancouver v]   | [x] All matching (4)      |
| Word [leak   ]  Min score [50]  Age [14d] | [x] Bob Roofing  trial  0 |
| [ ] has post link  [ ] has phone          | [x] Ann HVAC     trial  1 |
| [ ] include unknown area                  | [ ] Cal Plumbing paid   5 |
| 37 leads match                            |                           |
+-------------------------------------------+---------------------------+
| 3. Per client per day [5]  Days [1]  Max clients per lead [3]         |
| [ Preview ]                                                           |
| Bob Roofing  <- 5 leads (Roofing, Burnaby 72 · Surrey 55 · ...)       |
| Ann HVAC     <- 2 leads (only 2 fit)                                  |
| [ Confirm and send 7 leads ]                                          |
+-----------------------------------------------------------------------+
| Recent batches: 10 Dec 14:02 by leo · 7 leads to 2 clients [Undo]     |
+-----------------------------------------------------------------------+
```

## Gaps fixed so it works

- Location: "Not specified" falls back to the group/neighbourhood name on the client card and in the handed-out copy,
  labelled "(from the group)".
- Clients with no trade or service area see a nudge on their dashboard and Opportunities page ("Set your trade and
  area so we can send you leads"), and the admin card counts them.
- The morning CSV no longer drops leads with no post link: the row stays, the "Post link" cell says where it was found
  (e.g. "No direct link - search the post in Nextdoor: Burnaby Heights"), and a new "Source" column names the group.

## Data

Migration `0027_lead_distribution.sql` (0026 is the waitlist branch's): `lead_distributions` (one row per batch:
who, when, filters, settings, undone) and `lead_assignments` (one row per lead per client: source lead, client,
the copy's id, deliver on which day, delivered/undone). Service role only, like `lead_matches`. Handed-out leads with a
source post also get a `lead_matches` row so the matcher's fairness and "max N clients" see them.

## Go-live order

1. Merge the PR. 2. Run `0027_lead_distribution.sql` in the Supabase SQL editor (Leo's OK). 3. Each trial client sets
trade + area (or the admin does it through the operator switch). 4. /admin -> Distribute leads -> preview -> confirm.
5. Check one client's app through the switcher. 6. Optional: Gmail env vars for the morning CSV.
