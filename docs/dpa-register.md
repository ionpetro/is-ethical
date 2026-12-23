# DPA register — processors and transfer terms

Version 1, 2026-12-23 · Applies to `origin/main` @ be13c72 + the privacy PR set
Not legal advice; part of the privacy documentation set (see also `docs/privacy-policy.md`, `docs/ropa.md`, `docs/lia-analytics.md`, `docs/art9-identifiability.md`).

## 1. Why this exists (first-principles chain)

Personal data leaves us before it reaches our own database: the host (Vercel) derives the visitor's country from the network address and serves every request; PostHog receives usage events; the database provider stores the board's content and hashed identifiers. GDPR **Art. 28(1)** allows a controller to use a processor only "by means of a written contract" with the Art. 28(3) content — so without that contract, **the very first transfer is already unlawful**, and no privacy policy, banner or ROPA can repair it afterwards. Separately, **Chapter V** requires a transfer mechanism for data going to the US: the **EU–US Data Privacy Framework** (adequacy Decision of 10 July 2023) where the specific entity is certified, otherwise **Standard Contractual Clauses** (Decision 2021/914). "Written" does not mean paper: electronic acceptance (click-through) creates a binding contract — what Art. 28(3) demands is the *content* (subject matter, duration, nature, purpose, data types, obligations and rights), which is exactly what this register verifies per provider. This page is the evidence layer behind the policy's "Who else gets data" section and the ROPA's "Recipients / processors" column.

## 2. The register

| Provider | Role | What we send | How the DPA is concluded (click-through) | Transfer mechanism | Verified |
|---|---|---|---|---|---|
| Vercel Inc. | Hosting (processor) | Network addresses, technical request data; derives the country header | DPA at [vercel.com/legal/dpa](https://vercel.com/legal/dpa), incorporated into the account terms accepted when the Vercel account was created ("click-through") | DPF (EU-U.S., UK extension, Swiss-U.S. — Vercel Inc. is certified; see also [vercel.com/docs/security/compliance](https://vercel.com/docs/security/compliance)); SCCs (2021/914, Module Two) in the DPA as the fallback | 2026-12-23, commands in §4 |
| PostHog Inc. | Cookie-less analytics (processor) | Page paths, named events, daily-rotating IP-derived hash (no device storage) | DPA at [posthog.com/dpa](https://posthog.com/dpa), signable in the PostHog app and countersigned by PostHog on signature | DPF commitment in the DPA (self-certification maintained, notice on termination); SCCs (Module Two) in the DPA as the fallback | 2026-12-23, commands in §4 |
| Database provider — Supabase | Database hosting (processor) | Board content, salted voter hashes, salted IP hashes, country codes | DPA at [supabase.com/legal/dpa](https://supabase.com/legal/dpa), incorporated into the terms accepted when the account was created | DPF where Supabase Inc. is certified; SCCs (2021/914, Module Two) in the DPA; Supabase also publishes a transfer-impact assessment | 2026-12-23, commands in §4 |
| Database provider — Neon | Database hosting (processor) — **only if** production `DATABASE_URL` points at Neon | Same as Supabase row | DPA at [neon.com/pdf/DPA.pdf](https://neon.com/pdf/DPA.pdf), effective per the account terms | DPF (EU-U.S., Swiss-U.S., UK extension) named in the DPA; SCCs in the DPA as the fallback | 2026-12-23, commands in §4 |

**One open item before launch:** confirm which provider the production `DATABASE_URL` actually points at, and strike the other row. The code supports any Postgres (`lib/store-pg.js`, `postgres` npm package); the ROPA and policy therefore say "Supabase/Neon or equivalent", and this register keeps both rows until the deployment is checked.

## 3. Why we record URLs and dates instead of hoarding PDF copies

The gap list says "keep copies". Copies of click-through DPAs drift (providers update SCC modules and sub-processor lists), and a stale copy is worse than none — it is a record of terms that no longer govern. What Art. 28 and an HDPA first letter actually need is: (a) proof a contract with the Art. 28(3) content exists and when it was concluded, (b) the current text. This register keeps (a); the live URLs in §2 are (b), and §4's commands re-fetch them on demand. **Exception:** PostHog's DPA can be signed in-app and is countersigned — after signing, download and file the countersigned PDF in `docs/` (it is then *our* contract, not a drifting public page). Action item, owner: operator, before launch.

## 4. Verification (commands + results, 2026-12-23)

```text
# Each DPA names the SCCs (2021/914) — and Module Two (processor->processor).
# Counts are occurrences on the day; they drift a little as pages are updated —
# the check is "term present", the count is corroboration.
$ curl -sL https://vercel.com/legal/dpa | grep -io "standard contractual clauses" | wc -l
36      # plus "Module Two" present on the same page
$ curl -sL https://posthog.com/dpa | grep -io "standard contractual clauses" | wc -l
25      # "data privacy framework" x3 on the same page
$ curl -sL https://supabase.com/legal/dpa | grep -io "standard contractual clauses" | wc -l
17      # plus "Module Two" present on the same page
$ curl -sL https://neon.com/pdf/DPA.pdf -o /tmp/neon-dpa.pdf \
  && pdftotext /tmp/neon-dpa.pdf - | grep -io "standard contractual clauses" | wc -l
99      # "data privacy framework" x11 in the same PDF

# Vercel's DPF certification (their compliance page names the frameworks):
$ curl -sL https://vercel.com/docs/security/compliance | grep -io "data privacy framework" | wc -l
10

# PostHog's in-app signing model (sign / countersign language on the DPA page):
$ curl -sL https://posthog.com/dpa | grep -io "countersign" | wc -l
5

# Re-check DPF list entries (participant search, entity names exactly as in the DPA):
# https://www.dataprivacyframework.gov/s/participant-search — search "Vercel", "PostHog",
# "Supabase", "Neon" — before launch and whenever a transfer row is edited.
```

Results on 2026-12-23: all four pages live and name the SCCs; Vercel names the DPF on its compliance page; PostHog's DPA carries a DPF self-certification commitment and an in-app countersigned signing flow; Neon's DPA names the DPF directly.

## 5. When this is re-checked

- Before launch: the `DATABASE_URL` provider is confirmed and one database row is struck; PostHog's countersigned DPA is filed under `docs/`; DPF list entries re-checked per §4.
- Whenever a provider is added or swapped, or a ROPA/policy "recipients" row changes: update this register in the same PR — the ROPA's recipient column and the policy's "Who else gets data" section must not name a provider this register has not verified.
