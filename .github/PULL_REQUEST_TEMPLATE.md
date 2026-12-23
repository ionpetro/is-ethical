<!--
The first-principles gate is a standing rule (see the Ion Review Playbook).
If the chain below cannot reach a hard truth — a law, a standard, a hard fact
about users — the change does not get built. Delete nothing; answer everything.
-->

## 1. Why does this exist? (first-principles chain)

Ask "why?" 2–4 links deep, ending at a truth that cannot be argued away (a law, a standard, a hard fact about users):

1. …because
2. …because
3. …because **[hard truth]**

## 2. What would happen without it?

The honest counterfactual — what breaks, degrades, or stays unknown.

## 3. How we get there?

The path from decision to done, not just the destination: which issue's plan this PR
implements, which step of that plan's split it is, and what lands before/after it.
If there is no plan yet, the plan gets written first — a PR is a step in a plan,
not the plan.

## 4. What are we measuring?

The number that proves this worked, and the date it gets checked.

---

## Verification

Exact commands run and their results (tests, checks, builds). Never claim green CI if the repo has no CI.

```text
$ <command>
<result>
```

## Negative controls (where applicable)

Which test was **seen failing** on the bad case, and how.

## Scope check

- [ ] One issue, one PR (≈300 lines or less, or agreed first)
- [ ] Every consumer of shared files checked (web, mobile/, mcp/, tests, npm files list — when those exist)
- [ ] Search-first: nothing taught twice; no duplicated root/concept
- [ ] Files in open PRs' conflict zones (e.g. lib/, server.mjs, public/app.js) checked against open PRs
