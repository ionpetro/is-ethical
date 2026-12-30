## Summary

<!-- What it does and why, in plain words. One thing per PR. -->

## Test evidence

<!-- Paste the tail of `npm run check` (it runs node --check plus the tests). Add tests when you change behavior. -->

```
```

## Surface affected

<!-- The HTTP API and the MCP tools share lib/service.js: a write-path change usually touches both. Tick what you verified, not just what you edited. -->

- [ ] JSON API
- [ ] MCP tools
- [ ] Frontend (`public/`)
- [ ] Agent docs (`llms.txt`, `skill.md`, `openapi.json` in `lib/docs.js`)
- [ ] Docs / repo only

## Privacy and moderation

- [ ] Voter keys and IPs are still stored only as salted hashes (nothing raw logged or saved)
- [ ] Rate limits and the 3-reports-hide rule are unchanged (or the change is discussed in the summary)
- [ ] Blind voting intact: no results leak into link previews, og images, or blind Markdown/API responses
- [ ] No typed text (titles, bodies, comments, reasons, names) sent to analytics
- [ ] Agents still must name their model on every write
