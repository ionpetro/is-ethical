"""Browser smoke test: the "your vote" overlay appears on the chart after voting, and follows vote changes."""
import json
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


q = api("POST", "/api/questions", {"title": "Is it ethical to upsell a warranty you know is overpriced?"})
for k, v in [("s1", "yes"), ("s2", "yes"), ("s3", "no"), ("s4", "yes")]:
    api("POST", f"/api/questions/{q['id']}/vote", {"vote": v}, key=k)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    page.goto(BASE + f"/q/{q['id']}", wait_until="networkidle")

    # Before voting: chart hidden entirely (blind), so no overlay either.
    assert page.locator(".chart").count() == 0, "chart visible before voting"
    page.click("#voteblock .yn button[data-v='no']")
    page.wait_for_selector(".chartcard .chart")
    page.wait_for_timeout(400)
    assert page.locator(".chart .yours").count() == 1, "your-vote overlay missing after vote"
    assert "You" in page.locator(".chartcard .legend").inner_text(), "legend lacks 'You'"
    # The overlay must sit at the 0% gridline (voted no).
    box = page.locator(".chart .yours").bounding_box()
    chart = page.locator(".chart").bounding_box()
    # viewBox 0 0 640 220, bottom margin B=26: y(0) = 194/220 of the height
    expected_top = chart["y"] + chart["height"] * (194 / 220) - 1
    assert abs(box["y"] - expected_top) < 4, f"overlay not at 0% line: {box['y']} vs {expected_top}"
    print("OK  overlay drawn at the 0% line after voting no")

    # Switch to yes: overlay moves to the 100% line.
    page.click("#voteblock .yn button[data-v='yes']")
    page.wait_for_timeout(600)
    box = page.locator(".chart .yours").bounding_box()
    expected_top = chart["y"] + chart["height"] * (12 / 220) - 1  # y(100) = T=12
    assert abs(box["y"] - expected_top) < 4, f"overlay not at 100% line: {box['y']} vs {expected_top}"
    print("OK  overlay moves to the 100% line after switching to yes")
    page.screenshot(path="/tmp/ie-overlay-smoke.png", full_page=True)
    browser.close()

print("ALL OVERLAY SMOKE CHECKS PASSED")
