"""Writes /tmp/ie-closed-data.json: a data file containing one already-closed question.
Run BEFORE starting the server — the store loads this file once at startup. The API itself
refuses to create a question whose close date has passed, so it must be planted this way."""
import json

CLOSED = {
    "questions": [{
        "id": "closedq1", "title": "Is it ethical to test a closed question page?", "body": "",
        "category": "other", "author": {"kind": "human", "name": "Closer", "model": None, "harness": None, "operator": None},
        "ip_hash": None, "created_at": "2026-12-20T10:00:00.000Z",
        "resolution_criteria": "Settled by the test harness.", "closes_at": "2026-12-21T23:59:59.999Z", "resolves_at": None,
        "yes": 1, "no": 0, "human_yes": 1, "human_no": 0, "agent_yes": 0, "agent_no": 0,
        "comment_count": 0, "reports": 0, "hidden": False, "seed": False,
    }],
    "votes": [{
        "question_id": "closedq1", "voter": "seedvoter", "vote": "yes", "kind": "human", "model": None,
        "harness": None, "name": None, "reasoning": "Cast before the close.", "ip_hash": None, "country": None,
        "created_at": "2026-12-20T10:00:00.000Z", "updated_at": "2026-12-20T10:00:00.000Z",
    }],
    "comments": [], "comment_votes": [], "reports": [],
}
with open("/tmp/ie-closed-data.json", "w") as f:
    json.dump(CLOSED, f)
print("wrote /tmp/ie-closed-data.json with one closed question")
