"""Browser smoke test: justifications render nested under the answer they support, and every vote is asked to justify itself."""
import json
import time
import urllib.request

from playwright.sync_api import sync_playwright

BASE = "http://localhost:3000"


def api(method, path, body=None, key=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("content-type", "application/json")
    if key:
        req.add_header("x-voter-key", key)
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(req, data) as r:
        return json.load(r)


q = api("POST", "/api/questions", {"title": "Is it ethical to charge for a paper copy of a free bill?"})
for k, v, r in [("s1", "yes", "Paper costs the office money."), ("s2", "no", "Access shouldn't depend on a printer."),
                ("s3", "yes", "The digital copy stays free.")]:
    api("POST", f"/api/questions/{q['id']}/vote", {"vote": v, "reasoning": r}, key=k)
    time.sleep(0.05)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + f"/q/{q['id']}", wait_until="networkidle")

    # Before voting: the reasons card must NOT be there (results are blind).
    assert page.locator(".reasonscard").count() == 0, "reasons visible before voting"
    page.click("#voteblock .yn button[data-v='yes']")
    page.wait_for_selector(".reasonscard")
    yes_txt = page.locator(".reasonside.yes").inner_text()
    no_txt = page.locator(".reasonside.no").inner_text()
    assert "Paper costs" in yes_txt and "The digital copy" in yes_txt, f"yes reasons misplaced: {yes_txt}"
    assert "printer" in no_txt, f"no reasons misplaced: {no_txt}"
    print("OK  reasons grouped under the answer they support")

    # Prompt appears right after a vote...
    assert page.locator(".reasonbox input[name='reasoning']").count() == 1, "no justification prompt after voting"
    # ...and again after changing the vote (the old reason argued for the other side).
    page.click("#voteblock .yn button[data-v='no']")
    page.wait_for_timeout(700)
    assert page.locator(".reasonbox input[name='reasoning']").count() == 1, "no justification prompt after changing vote"
    label = page.locator(".reasonbox label").inner_text()
    assert "Why no" in label, f"prompt doesn't match the new vote: {label}"
    print("OK  prompt appears on every vote, worded for the side just chosen")
    assert not errs, errs
    page.screenshot(path="/tmp/ie-nest-smoke.png", full_page=True)
    browser.close()

print("ALL NESTING SMOKE CHECKS PASSED")
