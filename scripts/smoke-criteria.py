"""Browser smoke test: resolution criteria + dates are pinned at ask time; closed questions take no votes and show results."""
import json
import urllib.request

CLOSED = json.load(open("/tmp/ie-closed-data.json"))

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


closed = CLOSED["questions"][0]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/ask", wait_until="networkidle")

    # Client-side gate: the ask form refuses to post without criteria.
    page.fill("#title", "Is it ethical to put the criteria form through its paces?")
    page.fill("#qbody", "The details.")
    page.click('button[type="submit"]')
    page.wait_for_timeout(400)
    assert page.locator(".composer .err:not([hidden])").count() == 1, "missing criteria did not fail the form"
    print("OK  ask form refuses to post without resolution criteria")

    page.fill("#qcriteria", "Settled yes if a regulator rules on it; no if none does by the date.")
    page.fill('input[name="closes_at"]', "2027-06-30")
    page.fill('input[name="resolves_at"]', "2027-07-15")
    page.click('button[type="submit"]')
    page.wait_for_selector("#qtitle")
    assert "criteria form" in page.locator("#qtitle").inner_text()
    about = page.locator(".about")
    about.locator("summary").click()
    assert "Jun 30, 2027" in about.inner_text() and "Jul 15, 2027" in about.inner_text(), "dates missing from About"
    assert "regulator" in page.locator(".about").inner_text(), "criteria missing from About"
    print("OK  question created with pinned criteria and both dates; About shows them")

    # Closed question: no vote buttons, results visible to a stranger, vote POST rejected.
    page.goto(BASE + "/q/closedq1", wait_until="networkidle")
    assert page.locator("#voteblock .yn").count() == 0, "vote buttons on a closed question"
    assert page.locator("#voteblock .headline").count() == 1, "results not shown for a closed question"
    assert "Voting closed" in page.locator("#voteblock").inner_text()
    print("OK  closed question: no buttons, results visible")
    assert not errs, errs
    page.screenshot(path="/tmp/ie-closed-smoke.png", full_page=True)
    browser.close()

# the API must also refuse a late vote on the planted closed question
import urllib.error
try:
    api("POST", "/api/questions/closedq1/vote", {"vote": "no"}, key="late-voter")
    raise SystemExit("FAIL: late vote accepted on a closed question")
except urllib.error.HTTPError as e:
    assert e.code == 403, e.code
    print("OK  API refuses a late vote with 403/closed")

print("ALL CRITERIA SMOKE CHECKS PASSED")
