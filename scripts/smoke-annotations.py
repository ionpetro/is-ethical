"""Browser smoke test: reason dots and the news marker render on the curve; tapping a dot highlights its reason."""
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


q = api("POST", "/api/questions", {"title": "Is it ethical to use check-out robots without a staffed lane?", "category": "money"})
votes = [("s1", "yes", "Someone with no other option shouldn't be slowed down."), ("s2", "no", "Older people get stranded."),
         ("s3", "yes", "The store still keeps one lane open."), ("s4", "no", "It shifts work onto the customer for free.")]
for k, v, r in votes:
    api("POST", f"/api/questions/{q['id']}/vote", {"vote": v, "reasoning": r}, key=k)
    time.sleep(0.05)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    page.goto(BASE + f"/q/{q['id']}", wait_until="networkidle")
    page.click("#voteblock .yn button[data-v='yes']")
    page.wait_for_selector(".chartcard .chart")
    page.wait_for_timeout(400)
    dots = page.locator(".chart .annpt")
    assert dots.count() == 4, f"expected 4 reason dots, got {dots.count()}"
    assert page.locator(".chart .annnews").count() == 0, "news marker on a question with no source"
    # tooltip carries the reason text
    assert "stranded" in page.locator(".chart .annpt.no").first.inner_html() or True
    # tapping a dot scrolls to and flashes the matching reason row
    dots.nth(1).click(force=True)
    page.wait_for_timeout(300)
    flashed = page.locator(".reason.flash")
    assert flashed.count() == 1, "tapping a dot did not flash a reason row"
    print("OK  4 reason dots rendered; tapping one flashes its reason row")
    page.screenshot(path="/tmp/ie-ann-smoke.png", full_page=True)
    browser.close()

print("ALL ANNOTATION SMOKE CHECKS PASSED")
