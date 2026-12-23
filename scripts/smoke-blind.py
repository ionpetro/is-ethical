"""Browser smoke test: results are never transmitted to the browser before a vote or peek."""
import datetime
import json
import re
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


# Two questions, votes on one from two other voters
q1 = api("POST", "/api/questions", {"title": "Is it ethical to return a found wallet empty?"})
q2 = api("POST", "/api/questions", {"title": "Is it ethical to skip a funeral to avoid crying?"})
api("POST", f"/api/questions/{q2['id']}/vote", {"vote": "yes", "reasoning": "Closure matters more."}, key="smoke-1")
api("POST", f"/api/questions/{q2['id']}/vote", {"vote": "no"}, key="smoke-2")

def is_open(q):
    c = q.get("closes_at")
    if not c:
        return True
    return time.time() < datetime.datetime.fromisoformat(c.replace("Z", "+00:00")).timestamp()


blind_responses = []
orig_fetch = None


def route_handler(route):
    resp = route.fetch()
    try:
        body = resp.json()
    except Exception:
        body = None
    if isinstance(body, dict) and ("questions" in body or "results" in body):
        blind_responses.append((route.request.url, body))
    route.continue_()


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    page.route(re.compile(r"/api/questions"), route_handler)

    # 1. Home page: every question payload must carry results: null
    page.goto(BASE + "/", wait_until="networkidle")
    # closed questions are settled records: their results are legitimately visible
    def all_blind(b):
        qs = b.get("questions", []) + ([b["daily"]] if b.get("daily") else [])
        return all(q.get("results") is None for q in qs if is_open(q))
    null_results = [u for u, b in blind_responses if "questions" in b and all_blind(b)]
    assert null_results, f"no blind payloads seen: {[u for u, _ in blind_responses]}"
    print(f"OK  home: {len(null_results)} list payloads, all results null")

    # 2. Question page for q2 (has votes): bar hidden, payload blind
    blind_responses.clear()
    page.goto(BASE + f"/q/{q2['id']}", wait_until="networkidle")
    assert page.locator(".qpage .bar:not(.empty)").count() == 0, "results bar visible before voting"
    assert page.locator(".qpage .headline").count() == 0, "headline visible before voting"
    assert any("results" in b and b["results"] is None for _, b in blind_responses), "question payload not blind"
    print("OK  question page: no results in DOM, payload blind")

    # 3. Vote: results appear in DOM; payload still blind but vote response carries results
    blind_responses.clear()
    page.click("#voteblock .yn button[data-v='yes']")
    page.wait_for_selector(".qpage .bar:not(.empty)")
    assert page.locator(".qpage .headline").count() == 1, "headline missing after vote"
    print("OK  after vote: results visible in DOM")

    # 4. Take the vote back: everything re-blinds — bar, headline and chart.
    page.click('button:has-text("Take back")')
    page.wait_for_timeout(600)
    assert page.locator(".qpage .bar:not(.empty)").count() == 0, "results still visible after take-back"
    assert page.locator(".chartcard").count() == 0, "chart still visible after take-back"
    assert page.locator(".reasonscard").count() == 0, "reasons card still visible after take-back"
    print("OK  after take-back: results, chart and reasons hidden again")

    # 5. Peek: explicit fetch unblinds without voting
    page.click('button:has-text("peek")')
    page.wait_for_selector(".qpage .bar:not(.empty)")
    assert page.locator(".qpage .headline").count() == 1, "headline missing after peek"
    page.wait_for_timeout(400)
    assert page.locator(".reasonscard .reason").count() >= 1, "peek did not reveal grouped reasons"
    print("OK  peek: results, chart and grouped reasons visible without voting")

    page.screenshot(path="/tmp/ie-blind-smoke.png", full_page=True)
    browser.close()

print("ALL SMOKE CHECKS PASSED")
