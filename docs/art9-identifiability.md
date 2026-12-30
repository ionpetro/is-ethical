# Art. 9 identifiability decision — are votes linkable to a person?

Status: **proposal — decision needed** · Date: 2026-12-23 · Author: Nikolas (drafted by agent, evidence-checked against `origin/main` @ be13c72)
Not legal advice. One-hour review by a Greek data-protection lawyer before launch is cheap insurance.

## 1. Why this exists (first-principles chain)

Votes on "Is it ethical…?" questions reveal **political/ethical opinions**. Under GDPR Art. 9(1), special-category data (political opinions included, **inferred opinions count**) may not be processed at all unless an exception applies. The exception is avoided entirely if votes cannot be linked to a person — so the first question is not "how do we get consent?" but "**can a vote be linked to a person today?**" If yes, we carry the heaviest compliance burden in the Regulation for a feature that does not need it.

## 2. Facts — what the code does today (origin/main @ be13c72)

| # | Fact | Evidence |
|---|---|---|
| 1 | Every browser gets a random UUID once, kept in localStorage under `ie-voter`, sent on **every** request as `X-Voter-Key` | `public/app.js:10-13`, `public/app.js:49` |
| 2 | Server maps that key to **one stable pseudonym** used across ALL questions: `hashKey(VOTER_SALT, "k:"+key)` (falls back to `hashKey(salt, "ip:"+ip+"|"+ua)` when no key) | `lib/service.js:28-33`, `lib/http.js:164-165` |
| 3 | The salt (`VOTER_SALT`) is a **persistent secret held by the operator** | `lib/http.js:164` |
| 4 | A salted hash of the raw IP (`ip_hash`) is written on **every vote, comment, question, comment-vote and report row, and kept indefinitely** (used live only for 1-hour rate limits) | `lib/service.js:28-33, 96-106, 122-133`; no purge job anywhere in `lib/` |
| 5 | The voter's country (from Vercel's IP-derived header) is stored on each vote row | `lib/http.js:168`, `lib/service.js:99` |
| 6 | The store can answer "what did pseudonym X vote on question Y" for any pair, and the DB schema keeps votes forever per pseudonym | `lib/store-pg.js:34-36` (`votesBy`), `votes` table PK `(question_id, voter)` |
| 7 | **PR #6 (open)** adds `GET /api/me`: the full per-key vote history, retrieved with the browser's own key | PR #6 head `pr/personal-compass` |
| 8 | PostHog runs client-side with default cookie + localStorage persistence (its own persistent id) and server-side with the hashed voter id as `distinct_id` | `lib/analytics.js`, live `/analytics.js` (checked 2026-12-23) |

## 3. Conclusion: votes ARE linkable to a person today

- A salted hash is **pseudonymisation, not anonymisation** (GDPR Recital 26). The operator holds the salt, so it can always re-link. An identifier that follows one browser across every question for its lifetime is a persistent identifier.
- A vote on an ethical/political question = a political/ethical opinion = **Art. 9(1) special-category data**.
- Therefore today the app processes special-category data linked to an identifiable (pseudonymous) person → **Art. 9 applies, and processing is prohibited unless an exception applies.** No exception currently covers us: not Art. 9(2)(a) (no explicit consent is asked), not 9(2)(e)/(f).

## 4. Recommendation — anonymous-by-design (preferred)

Make votes unlinkable **by construction**; then Art. 9 falls away and the compliance burden collapses to "ordinary low-risk app":

1. **Question-scoped voter hash.** Derive the vote pseudonym per question: `hashKey(salt, key + "|" + question_id)`. One browser still gets exactly one vote per question and can change it; the same person's votes on different questions are **unlinkable to each other and to a person** → tallying is aggregate-only.
   - Keeps: one-vote-per-question, vote changing, blind voting, "your vote on this question", all charts.
   - Loses: any cross-question per-person view — see the fallback.
2. **No IP retention.** Stop writing `ip_hash` onto permanent rows. Rate limiting (the only use) runs on a short-lived store (in-memory window or a table purged after the 1-hour window). Existing `ip_hash` columns are dropped or nulled for old rows in a one-off migration.
3. **Country kept, disclosed.** Country on an unlinkable tally row is aggregate-grade; it powers the "who's voting" view. Disclose in the privacy policy.
4. **What is *not* in this note but needed alongside it:** cookieless analytics (separate PR — planned), privacy policy, ROPA.

### Fallback — if per-user vote history is productively necessary (PR #6 compass)

Per-user history across questions is the one feature that **re-creates** the link. If Ion decides the compass is worth it, then votes ARE special-category data and need **explicit consent under Art. 9(2)(a)**:

- A separate, unbundled checkbox **at the vote point** (e.g. "Keep my votes so I can see my compass"), with its own purpose text — **never** inside a cookie/analytics popup, never pre-ticked.
- Withdrawable any time (Art. 7(3)) from the same UI; withdrawal stops history collection (past aggregate stats are already anonymous-graded).
- History storage keyed to consent state; no history rows without it.
- PostHog analytics stays fully separate from this consent (own basis, own disclosure).

## 5. Decision requested (Ion)

- [ ] **Option A — anonymous-by-design** (recommended): question-scoped hashes, no IP retention, no per-person history. PR #6 `/api/me` is then **dropped or reduced** to aggregate-only sharing (its share payload already is aggregate-only).
- [ ] **Option B — keep per-user history**: Art. 9(2)(a) explicit consent at the vote point as specified above, plus a DPIA-lite before launch.

## 6. What we measure

- If A: a DB query proving no column/table links one browser's rows across questions (schema review + the migration's own test); consent surface = none.
- If B: consent rate at the vote point, and zero history rows written for non-consenting keys (test with negative control: vote with consent off → no `/api/me` history).
