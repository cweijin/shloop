"""Check chronology, replay joins, issue mix, holdout isolation and seeded rebuilds."""
import argparse
import calendar
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from build_winter_demo import PACK, ROOT, TOPICS
from build_winter_split import CASES, MONTH_COUNTS, SPLITS, TARGET_SKU, build, families, normalize
from check_winter_demo import check, chronological, index

MYT = timezone(timedelta(hours=8))


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def local_day(timestamp):
    return datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(MYT).date()


def validate_pack(root, entry, months):
    pack = entry["pack"]
    directory = root / "packs" / pack
    base_files = {"products.json", "store.json", "rules.json", "policies.json"}
    check({p.name for p in directory.glob("*.json")} == base_files | {"messages.json"}, f"{pack} runtime files")
    for name in base_files:
        check(read(directory / name) == read(PACK / name), f"{pack} differs from merchant catalog in {name}")
    products = index(read(directory / "products.json"), "id")
    messages = index(read(root / entry["messages"]), "id")
    enquiries = index(read(root / entry["enquiries"]), "id")
    labels = index(read(root / entry["labels"]), "messageId")
    with (root / entry["events"]).open(encoding="utf-8") as stream:
        events = index([json.loads(line) for line in stream], "id")
    chronological(messages.values(), "Messages")
    chronological(events.values(), "Events")
    check(labels.keys() == messages.keys(), f"{pack} label coverage")
    days = {date(2026, m, d) for m in months for d in range(1, calendar.monthrange(2026, m)[1] + 1)}
    check(min(days).isoformat() == entry["from"] and max(days).isoformat() == entry["through"], "Manifest dates")
    sessions = defaultdict(list)
    month_stats = defaultdict(Counter)
    for event in events.values():
        day = local_day(event["at"])
        pid = event["productId"]
        check(day in days and (pid is None or pid in products), f"Event date/product in {event['id']}")
        check(event["arm"] is None and event["experimentId"] is None, "Historical experiment")
        value = products[pid]["price"] if event["type"] == "buy" else 0
        check(event["value"] == value, f"Event amount in {event['id']}")
        sessions[event["sessionId"]].append(event)
        month_stats[day.month]["events"] += 1
    visit_days = set()
    for sid, records in sessions.items():
        day = local_day(records[0]["at"])
        visit_days.add(day)
        month_stats[day.month]["visits"] += 1
        kinds = [r["type"] for r in records]
        check(kinds[0] == "view" and kinds[-1] in {"buy", "leave"}, f"Incomplete session {sid}")
        check(not {"buy", "leave"}.intersection(kinds[:-1]), f"Extra terminal event {sid}")
        check(kinds[-1] != "buy" or kinds[-2] == "add_to_cart", f"Purchase without cart {sid}")
    check(visit_days == days, f"{pack} daily visit coverage")

    message_ids, ask_ids, openings = [], [], []
    cases = defaultdict(Counter)
    trigger_buyers = defaultdict(set)
    customers = set()
    for enquiry in enquiries.values():
        customer = enquiry["customerId"]
        customers.add(customer)
        sid, pid, turns = enquiry["sessionId"], enquiry["productId"], enquiry["turns"]
        chronological(turns, enquiry["id"])
        check(turns and [t["role"] for t in turns] == ["buyer", "seller"] * (len(turns) // 2), "Turn roles")
        day = local_day(turns[0]["at"])
        check(all(local_day(t["at"]) == day and day in days for t in turns), "Enquiry crosses date")
        check(all(sessions[sid][0]["at"] <= t["at"] <= sessions[sid][-1]["at"] for t in turns), "Visit window")
        openings.append(normalize(turns[0]["text"]))
        case = labels[turns[0]["messageId"]]["case"]
        cases[day.month][case] += 1
        month_stats[day.month]["conversations"] += 1
        for turn in turns[::2]:
            mid = turn["messageId"]
            msg, label, event = messages[mid], labels[mid], events[turn["eventId"]]
            check(set(msg) == {"id", "enquiryId", "customerId", "productId", "text", "at"}, "Runtime message fields")
            check((msg["enquiryId"], msg["customerId"]) == (enquiry["id"], customer), f"Message identity {mid}")
            check(msg["productId"] == label["productId"] == event["productId"] == pid, f"Product join {mid}")
            check(event["sessionId"] == sid and event["type"] == "ask", f"Ask join {mid}")
            check(all(msg[k] == event[k] == turn[k] for k in ("text", "at")), f"Ask content {mid}")
            check(label["case"] == case and label["topic"] == TOPICS[case], f"Label {mid}")
            check((pid is None) == (case == "missing"), f"Missing item {mid}")
            if case in TARGET_SKU:
                check(products[pid]["facts"]["sku"] == TARGET_SKU[case], f"Target {mid}")
            trigger_buyers[(pid, label["topic"])].add(customer)
            month_stats[day.month]["messages"] += 1
            message_ids.append(mid)
            ask_ids.append(event["id"])
    check(Counter(message_ids) == Counter(messages.keys()), "Transcript-to-message coverage")
    check(Counter(ask_ids) == Counter(e["id"] for e in events.values() if e["type"] == "ask"), "Transcript-to-ask coverage")
    check(len(customers) == len(set(openings)) == len(enquiries) == entry["conversations"], "Distinct buyers and openings")
    for m in months:
        check(cases[m] == dict(zip(CASES, MONTH_COUNTS[m])), f"{pack} issue distribution in month {m}")
        check(month_stats[m]["visits"] == 2976, f"{pack} visits in month {m}")
    by_sku = {p["facts"]["sku"]: p["id"] for p in products.values()}
    triggered = {pair for pair, buyers in trigger_buyers.items() if pair[1] != "none" and len(buyers) >= 5}
    check(triggered == {(by_sku[sku], TOPICS[case]) for case, sku in TARGET_SKU.items()}, f"{pack} trigger mix")
    keys = {"message": set(messages), "enquiry": set(enquiries), "customer": customers, "session": set(sessions),
            "event": set(events), "buyer text": {normalize(m["text"]) for m in messages.values()},
            "question families": {normalize(f["buyer"]) for group in families(pack).values() for f in group}}
    return keys, {m: {**month_stats[m], "conversationsByCase": cases[m]} for m in months}


def validate(root, extra_benchmarks):
    manifest = read(root / "splits/winter_2026.json")
    keys, stats = {}, {}
    for name in ("train", "test"):
        entry = manifest["splits"][name]
        keys[name], stats[name] = validate_pack(root, entry, SPLITS[entry["pack"]])
    for kind in keys["train"]:
        check(keys["train"][kind].isdisjoint(keys["test"][kind]), f"Train/test overlap in {kind}")
    benchmarks = [PACK / "messages.json", ROOT / "packs/winter/messages.json", *extra_benchmarks]
    expanded = ROOT / "packs/winter_expanded/messages.json"
    if expanded.exists():
        benchmarks.append(expanded)
    for path in benchmarks:
        check(keys["test"]["buyer text"].isdisjoint(normalize(m["text"]) for m in read(path)), f"Test overlaps {path}")
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT)
    parser.add_argument("--benchmark-messages", type=Path, action="append", default=[])
    args = parser.parse_args()
    stats = validate(args.data_root, args.benchmark_messages)
    seed = read(args.data_root / "splits/winter_2026.json")["seed"]
    with TemporaryDirectory() as temp:
        rebuilt = Path(temp)
        build(seed, rebuilt)
        for path in rebuilt.rglob("*"):
            if path.is_file():
                relative = path.relative_to(rebuilt)
                check(path.read_bytes() == (args.data_root / relative).read_bytes(), f"Rebuild differs in {relative}")
    print(json.dumps(stats, indent=2))
    print("Split integrity, disjoint IDs and buyer text, benchmark checks and byte-for-byte rebuild passed.")
