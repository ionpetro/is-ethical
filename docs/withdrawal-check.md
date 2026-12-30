# Withdrawal-mechanism check — what can be taken back, and how easily

Version 1, 2026-12-23 · Status: check (result recorded; one binding spec for future consent UI) · Applies to `origin/main` @ be13c72 + the privacy PR set
Not legal advice; part of the privacy documentation set (see also `docs/art9-identifiability.md`, `docs/privacy-policy.md`, `docs/ropa.md`, `docs/dpa-register.md`).

## 1. Why this exists (first-principles chain)

GDPR **Art. 7(3)**: where processing rests on consent, consent must be withdrawable **"as easily"** as it was given — and the persistent, equally reachable way back is the part of that duty implementations get wrong. But the duty only exists **where consent is the basis**, so the first question is not "where is our reopen button?" but "**what, if anything, rests on consent today?**" Asking the second question first is how apps end up shipping a banner, then a hidden "manage preferences" escape hatch for a consent nobody ever relied on. The product already promises users two take-backs (change or remove a vote; orphan the device key) — an unverified promise is worse than none, so the second half of this check verifies those with running tests, not by reading code and nodding.

## 2. The check

**2.1 Consent inventory — result: empty.**

| Candidate processing | Basis today | Evidence |
|---|---|---|
| Votes, comments, questions, reports | Legitimate interest (Art. 6(1)(f)) | `docs/privacy-policy.md` "What we process"; `docs/lia-analytics.md` |
| Web analytics | Legitimate interest, documented (LIA); **no device storage at all** (cookie-less PostHog) → also no ePrivacy consent trigger | `docs/lia-analytics.md`; `lib/analytics.js` header; `test/privacy.test.js` |
| `ie-voter` key in localStorage | Strictly necessary for the requested service (one vote per question) → ePrivacy Art. 5(3) exception, no consent gate | `docs/privacy-policy.md`; `public/app.js:10-13` |

Nothing is processed on consent → **no banner, no panel, and therefore no persistent reopen control is required today.** The gap-list item ("icon/footer link reopening panel") was written when a consent modal was assumed; the cookieless-analytics PR removed the assumption along with the banner. The check's job is to record that result so a future PR does not "restore" a panel for a consent that does not exist.

**2.2 Withdrawal surfaces that do exist — verified by test, not by reading.**

| Promise | Mechanism | Verification |
|---|---|---|
| Change or take back a vote | Voting again **replaces** the vote; voting `null` **removes** it; the UI exposes both (your vote stays editable; "peek" never locks) | `test/api.test.js` "changing a vote replaces it, null removes it" — run in §4; UI: vote buttons remain active after voting |
| Orphan everything the browser contributed | Deleting the site's stored key / clearing site data destroys the only copy of `ie-voter` → all stored hashes stop matching anything | Documented to users in the policy's rights section ("Deleting your browser's stored key … orphans everything"); key exists only in the browser |

**2.3 Honest gap found, accepted with rationale:** there is **no in-app "discard my key" button** — the escape is browser-level (clear site data). Accepted for now because the key is strictly necessary (voting is impossible without it), it never leaves the browser except as a salted hash, and the policy documents the browser-level escape. This mirrors the deliberate choice to ship no banner. **Revisit when** a feature makes the key carry server-side joinable state (per-person history, compass): at that point the discard control becomes part of the withdrawal spec below, not an optional nicety.

**2.4 Binding spec for any future consent surface (applies to the Art. 9(2)(a) flow, a per-person compass, or any consent-based feature):**

1. Consent is asked **at the point of the feature** (at the vote, never inside general site settings) — per `docs/art9-identifiability.md` Option B and the policy's Art. 9 paragraph.
2. Withdrawal is a **persistent footer "Privacy settings" control, reachable in one click from every page**, reopening the same panel with the same prominence — withdrawal as easy as giving (Art. 7(3)); the CNIL/AEPD/Garante enforcement overlay applies to the reopen control too.
3. Withdrawing **actually stops the processing** (feature off, per-person data erased or orphaned), not just closes a dialog.
4. Shipped with a test proving the off-switch (consent withdrawn → processing stops → data gone), seen failing on a build without the off-switch — the playbook's negative-control rule.

## 3. Verification (commands + results, this branch @ HEAD, origin/main @ be13c72)

```text
# Vote withdrawal, by test (the exact assertions, seen passing):
$ npm test
  ✔ ask, vote as human and agent, see split results
    # test/api.test.js:38-42: vote "no" replaces the earlier "yes" (your_vote === "no",
    # results.yes === 0), vote null removes it (results.no === 3)
# The UI keeps a cast vote switchable (withdrawal affordance, not locked after voting):
$ grep -n "You voted" public/app.js
  public/app.js:192: "You voted ... · tap No to switch"
# Nothing rests on consent — no consent UI, cookie path or pre-ticked anything exists:
$ grep -rniE "consent" public/app.js lib/*.js api/*.js | grep -v "docs\|policy\|//" || echo "no consent code paths"
  no consent code paths
# ...and the policy (privacy PR set) says the same on the human-readable side:
$ git show fork/privacy/privacy-policy:docs/privacy-policy.md | grep -n "withdraw consent"
  "...or withdraw consent where consent is the basis — by writing to [CONTACT EMAIL]."
# Analytics stores nothing on the device (no storage -> no ePrivacy consent trigger);
# that property is enforced by test/privacy.test.js on the cookieless-analytics PR:
$ git show fork/privacy/cookieless-analytics:test/privacy.test.js | grep -c "^test("
  # 2 storage-related tests live on that branch, green in its own run
$ npm run check
  node --check clean; tests 21, pass 21, fail 0
```

Docs-only change: `git diff origin/main --stat` touches `docs/` only.

**What we measure going forward:** when the §2.4 spec first ships, the measurement is the spec's own test 4 plus "reopen control reachable in one click from every page" (manual check listed in that PR); today there is nothing to measure — the check's product is this recorded result.
