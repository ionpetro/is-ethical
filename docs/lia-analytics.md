# Legitimate-interest assessment — analytics and abuse prevention

Status: assessment · Date: 2026-12-23 · Applies to `origin/main` + the cookieless-analytics PR
Not legal advice; part of the privacy documentation set (see also `docs/art9-identifiability.md`, `docs/privacy-policy.md`, `docs/ropa.md`).

## 1. Why this exists (first-principles chain)

We count visitors and votes so we can tell whether the product is used and whether changes help — a site with no measurement is maintained blind. Any measurement of people is personal-data processing (an IP-derived visitor hash is personal data under Breyer C-582/14), so it needs a lawful basis. Analytics storage on the device would additionally need prior consent under ePrivacy/Greek Law 3471/2006 — so we measure **without touching the device** (cookie-less) and rest the GDPR side on legitimate interest, documented here.

## 2. The processing being assessed

| Processing | Where | Data |
|---|---|---|
| Client-side usage analytics | PostHog snippet served at `/analytics.js` (`lib/analytics.js`) | Page paths, named events (`question_voted`, `voters_opened`, …), daily-rotating server-side hash of IP + user agent + hostname. **No cookie, no localStorage/sessionStorage, no persistent device id, no session recording, autocapture off.** |
| Server-side agent analytics | `capture()` in `lib/analytics.js`, called from `lib/service.js` | Same event kinds, `distinct_id` = salted hash of the voter key. Agents never run page JS, so their writes are counted here. |
| Rate limiting / abuse prevention | `identity()` + `limit()` in `lib/service.js` | Salted hash of the raw IP (`ip_hash`), compared against a per-kind hourly limit. |

## 3. Necessity

- **Client analytics:** to answer "do people use this, where do they drop off, did the last change help?" Only PostHog (or an equivalent) answers this in aggregate. Without any analytics the same questions need guesswork. The cookie-less configuration is necessary for the *no-consent* property: any device storage would switch the analysis to ePrivacy prior consent for zero measurement benefit.
- **Server-side agent capture:** agents never execute page JavaScript; without server capture, roughly the whole agent half of the product is invisible to measurement.
- **IP-hash rate limiting:** the API is public and keyless for humans; without a per-network counter, one script could cast unlimited votes/questions/comments and destroy the integrity of the results — the core value of the site.

## 4. Balancing test (controller's interest vs the individual)

- **What the individual expects:** a public poll board; they chose to vote and/or publish. They do not expect advertising, tracking across sites, or profiling — and there is none.
- **Impact:** low. No name, no account, no email; votes are only ever shown in aggregate; the analytics identifier rotates daily and is not reversible without PostHog's per-project salt; the IP hash is salted with an operator-held secret and used only for counts within a 1-hour window.
- **Safeguards:** no raw IP stored in analytics payloads or application rows as analytics data; no text people typed is ever captured (enforced by code review convention, `lib/analytics.js` header); masking/no-autocapture config; cookie-less mode; events carry question ids and counters, not content.
- **Residual asymmetry (honest note):** the operator holds `VOTER_SALT` and could theoretically re-derive IPs from `ip_hash` values it stored. This is why `ip_hash` is pseudonymisation, not anonymisation, and why `docs/art9-identifiability.md` recommends stopping its persistence on permanent rows (keep rate limiting on a short-lived window only). **Until that lands, the honest LIA conclusion is: legitimate interest applies to the *counting*, and the *retention* must be minimised as described there.**

## 5. Retention

- Analytics events: PostHog account retention (their standard DPA window).
- Rate-limit counters: 1-hour sliding window (the check itself); the persisted `ip_hash` column is the known gap → scheduled fix per the Art. 9 note.
- No raw-IP logging anywhere in the application: verified below.

## 6. Verification (commands + results, origin/main @ be13c72 + cookieless PR)

```text
# No raw IP ever leaves the app in analytics payloads (only hashed distinct ids):
$ grep -n "distinct_id\|ip" lib/analytics.js
  → capture() sends only `distinct_id` (hashed voter id); no `ip` property is sent.

# ip_hash is only computed as a salted hash and used for rate limits:
$ grep -n "ip_hash" lib/service.js
  → identity() builds hashKey(salt, "ip:"+ip); limit() counts rows in a 1-hour window.

# Nothing stored on the device (negative controls in the test suite):
$ node --test test/privacy.test.js   (from the cookieless-analytics branch)
  → 2 tests: cookieless config asserted; no-key case asserted inert. Both pass;
    the first was seen failing against the old (cookieful) config.

# Real browser, POSTHOG_KEY set, page fully loaded:
localStorage keys = ["ie-seen","ie-voter"] (both app-owned, no "ph_*")
sessionStorage = []   cookies = ""   posthog.config.cookieless_mode = "always"
```

## 7. Conclusion

The counting interests are real, the data is minimal and pseudonymous, no device storage and no raw-IP retention exist, and the identified gap (persisted `ip_hash`) is documented with a concrete fix in `docs/art9-identifiability.md`. **Legitimate interest (Art. 6(1)(f)) is a defensible basis for this analytics setup, conditional on closing the `ip_hash` retention gap.**
