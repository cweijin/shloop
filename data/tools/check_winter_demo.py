"""Check the winter demo's record links, control cases and reproducible build."""
import argparse
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from build_winter_demo import PACK_NAMES, ROOT, TOPICS, build, label_filename
from replay_winter_bundle import run as replay_bundle
from replay_winter_offer import run as replay_offer


def check(condition, message):
    if not condition:
        raise ValueError(message)


def index(rows, key):
    mapped = {row[key]: row for row in rows}
    check(len(mapped) == len(rows), f"Duplicate {key}")
    return mapped


def chronological(rows, name):
    times = [datetime.fromisoformat(r["at"].replace("Z", "+00:00")) for r in rows]
    check(times == sorted(times), f"{name} out of order")


def check_expansion(root, messages, enquiries, labels, events):
    # The small replay is a published regression fixture. Its records retain their
    # full contents, including IDs, timestamps, text and customer/session links.
    for path, field, expanded in [
            ("packs/winter_demo/messages.json", "id", messages),
            ("replay/winter_demo/enquiries.json", "id", enquiries),
            ("_truth/winter_demo/message-labels.json", "messageId", labels),
            ("replay/winter_demo/events.jsonl", "id", events)]:
        raw = (root / path).read_text()
        rows = [json.loads(line) for line in raw.splitlines()] if path.endswith(".jsonl") else json.loads(raw)
        check(all(expanded.get(row[field]) == row for row in rows), f"Published records changed: {path}")

    published = json.loads((root / "replay/winter_demo/enquiries.json").read_text())
    base_openers = {enquiry["turns"][0]["text"] for enquiry in published}
    added = set(enquiries) - {enquiry["id"] for enquiry in published}
    added_openers = {enquiries[key]["turns"][0]["text"] for key in added}
    check(len(added) == len(added_openers) == 222 and added_openers.isdisjoint(base_openers),
          "Expected 222 new conversations with distinct opening questions")


def validate(root, pack_name="winter_demo"):
    pack = root / "packs" / pack_name
    replay = root / "replay" / pack_name
    truth = root / "_truth" / pack_name
    shared_tasks = root / "_truth/winter_demo"
    expanded = pack_name == "winter_expanded"
    products = index(json.loads((pack / "products.json").read_text()), "id")
    index([p["facts"] for p in products.values()], "sku")
    rules = json.loads((pack / "rules.json").read_text())
    check(set(rules["priceFloor"]) == set(products), "Price floor coverage")
    check(rules["needsApproval"] == [], "Every validated patch type must enter testing automatically")
    check(len(products) == 18 and sum("bundle" in p for p in products.values()) == 4, "Catalog size")
    for p in products.values():
        check(p["price"] >= rules["priceFloor"][p["id"]] > 0, f"Price floor for {p['id']}")
        if "bundle" in p:
            items = p["bundle"]["items"]
            for item in items:
                check(item["quantity"] > 0 and item["productId"] in products, f"Bundle link in {p['id']}")
            total = sum(products[i["productId"]]["price"] * i["quantity"] for i in items)
            check(100 * p["price"] >= total * (100 - rules["maxBundleDiscountPct"]), f"Bundle discount for {p['id']}")
    messages = index(json.loads((pack / "messages.json").read_text()), "id")
    labels = index(json.loads((truth / label_filename(pack_name)).read_text()), "messageId")
    enquiries = index(json.loads((replay / "enquiries.json").read_text()), "id")
    events = index([json.loads(line) for line in (replay / "events.jsonl").read_text().splitlines()], "id")
    if expanded:
        check_expansion(root, messages, enquiries, labels, events)
    check(all(row["topic"] == TOPICS[row["case"]] for row in labels.values()), "Expected topic for each authored case")
    chronological(messages.values(), "Messages")
    chronological(events.values(), "Events")
    check(set(labels) == set(messages), "Labels must cover each message once")
    sessions = defaultdict(list)
    for event in events.values():
        pid = event["productId"]
        check(pid is None or pid in products, f"Unknown event product in {event['id']}")
        check(event["arm"] is None and event["experimentId"] is None, f"Baseline arm in {event['id']}")
        expected_value = products[pid]["price"] if event["type"] == "buy" else 0
        check(event["value"] == expected_value, f"Wrong event value in {event['id']}")
        sessions[event["sessionId"]].append(event)
    malaysia = timezone(timedelta(hours=8))
    visit_days = Counter(datetime.fromisoformat(rows[0]["at"].replace("Z", "+00:00")).astimezone(malaysia).date()
                         for rows in sessions.values())
    check(set(visit_days) == {date(2026, 11, day) for day in range(1, 31)}, "Visits on all 30 November dates")
    if not expanded:
        check(sum(n for day, n in visit_days.items() if day.day <= 15) == 480, "Early November visits")
    target_size = (333, 2976) if expanded else (111, 992)
    check((len(enquiries), len(sessions)) == target_size, "Conversation and visit totals")
    for sid, rows in sessions.items():
        kinds = [r["type"] for r in rows]
        check(kinds[0] == "view" and kinds[-1] in ("buy", "leave"), f"Incomplete session {sid}")
        check(len(set(kinds[:-1]) & {"buy", "leave"}) == 0, f"Premature terminal event in {sid}")
        if kinds[-1] == "buy":
            check("add_to_cart" in kinds, f"Purchase without cart in {sid}")
    linked_messages, linked_asks = [], []
    for enquiry in enquiries.values():
        sid = enquiry["sessionId"]
        check(sid in sessions, f"Unknown session for {enquiry['id']}")
        turns = enquiry["turns"]
        chronological(turns, enquiry["id"])
        check(bool(turns) and [t["role"] for t in turns] == ["buyer", "seller"] * (len(turns) // 2), f"Turn roles in {enquiry['id']}")
        for turn in turns[::2]:
            msg = messages[turn["messageId"]]
            ask = events[turn["eventId"]]
            check(set(msg) == {"id", "enquiryId", "customerId", "productId", "text", "at"}, f"Message fields in {msg['id']}")
            check(msg["customerId"] == enquiry["customerId"] and msg["enquiryId"] == enquiry["id"], f"Broken enquiry link for {msg['id']}")
            check(ask["sessionId"] == sid and ask["type"] == "ask", f"Broken event link for {msg['id']}")
            check(msg["productId"] == enquiry["productId"] == ask["productId"] == labels[msg["id"]]["productId"], f"Product join for {msg['id']}")
            check(all(msg[k] == ask[k] == turn[k] for k in ("text", "at")), f"Ask content for {msg['id']}")
            linked_messages.append(msg["id"])
            linked_asks.append(ask["id"])
    check(Counter(linked_messages) == Counter(messages.keys()), "Message-to-turn coverage")
    check(Counter(linked_asks) == Counter(e["id"] for e in events.values() if e["type"] == "ask"), "Ask-to-turn coverage")
    buyers = defaultdict(set)
    for mid, label in labels.items():
        buyers[(label["productId"], label["topic"])].add(messages[mid]["customerId"])
    expected = {("thermal_top", "product_description_misleading"), ("head_to_toe", "product_name_misleading"),
                ("thermal_duo", "option_add"), ("thermal_long_johns", "bundle_offer")}
    triggered = {pair for pair, ids in buyers.items() if pair[1] != "none" and len(ids) >= 5}
    check(triggered == expected and all(len(buyers[k]) >= 6 for k in expected), "Seeded trigger coverage")
    repeat = [messages[k] for k, l in labels.items() if l["case"] == "pickup_repeat"]
    check(len(repeat) == 5 and len({m["customerId"] for m in repeat}) == 1, "Repeated-buyer control")
    missing = [l for l in labels.values() if l["case"] == "missing"]
    check(len(missing) == (29 if expanded else 9) and all(l["topic"] == "none" and l["productId"] is None for l in missing),
          "Missing-item demand control")
    offer = [messages[mid] for mid, label in labels.items()
             if (label["productId"], label["topic"]) == ("thermal_long_johns", "bundle_offer")]
    expected_offer = (36, 30, 27) if expanded else (9, 8, 7)
    check((len(offer), len({m["enquiryId"] for m in offer}), len({m["customerId"] for m in offer})) == expected_offer,
          "New-bundle evidence must count distinct buyers across enquiries and follow-ups")
    returning = {enquiries[m["enquiryId"]]["sessionId"] for m in offer if m["customerId"] == "buyer_063"}
    check(len(returning) == 2, "Expected a returning buyer in two visits")
    heldout = json.loads((shared_tasks / "heldout.json").read_text())
    offer_tasks = json.loads((shared_tasks / "offer-tasks.json").read_text())
    all_tasks = heldout["editorialTasks"] + heldout["bundleTasks"] + offer_tasks
    index(all_tasks, "id")
    offer_results = replay_offer(json.loads((shared_tasks / "new-bundle.json").read_text()), root)
    expected_buys = {"baseline": {"test_11", "test_14", "test_15"},
                     "candidate": {"test_11", "test_12", "test_14", "test_15", "test_16"}}
    for arm, rows in offer_results.items():
        check({r["taskId"] for r in rows if r["bought"]} == expected_buys[arm], f"Exact-basket budgets for {arm}")
    check(replay_offer([], root)["candidate"] == offer_results["baseline"], "Unchanged offer comparison")
    check(all(task["productId"] in products for task in heldout["editorialTasks"]), "Held-out product link")
    check(all(task["goal"] not in {m["text"] for m in messages.values()}
              for task in all_tasks), "Held-out goal repeated verbatim")
    return {"products": len(products), "enquiries": len(enquiries), "messages": len(messages),
            "sessions": len(sessions), "events": len(events), "revenueMyr": sum(e["value"] for e in events.values()),
            "eventCounts": dict(Counter(e["type"] for e in events.values())),
            "topics": dict(Counter(l["topic"] for l in labels.values()))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--pack", choices=PACK_NAMES, default="winter_demo")
    args = parser.parse_args()
    summary = validate(ROOT, args.pack)
    with TemporaryDirectory() as temp:
        rebuilt = Path(temp)
        build(args.seed, rebuilt, args.pack)
        for path in rebuilt.rglob("*"):
            if path.is_file():
                relative = path.relative_to(rebuilt)
                check(path.read_bytes() == (ROOT / relative).read_bytes(), f"Generated output differs: {relative}")
    same = replay_bundle([])
    check(same["baseline"] == same["candidate"], "Identical configurations must give identical outcomes")
    print(json.dumps(summary, indent=2))
