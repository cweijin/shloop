"""Check chronology, replay joins, issue mix, holdout isolation and seeded rebuilds."""
import argparse
import calendar
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from build_winter_demo import PACK, ROOT
from build_winter_split import SPLITS, SPLIT_TOPICS, TARGET_SKU, build, families, normalize, split_products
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
    check(read(directory / "products.json") == split_products(), f"{pack} split catalog")
    for name in base_files - {"products.json"}:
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
    monthly_customers = defaultdict(set)
    length_mix = defaultdict(Counter)
    chat_days = Counter()
    enquiry_sessions = set()
    for enquiry in enquiries.values():
        customer = enquiry["customerId"]
        customers.add(customer)
        sid, pid, turns = enquiry["sessionId"], enquiry["productId"], enquiry["turns"]
        check(sid not in enquiry_sessions, f"Two enquiries share a session: {sid}")
        enquiry_sessions.add(sid)
        chronological(turns, enquiry["id"])
        check(turns and [t["role"] for t in turns] == ["buyer", "seller"] * (len(turns) // 2), "Turn roles")
        day = local_day(turns[0]["at"])
        check(all(local_day(t["at"]) == day and day in days for t in turns), "Enquiry crosses date")
        check(all(sessions[sid][0]["at"] <= t["at"] <= sessions[sid][-1]["at"] for t in turns), "Visit window")
        openings.append(normalize(turns[0]["text"]))
        case = labels[turns[0]["messageId"]]["case"]
        cases[day.month][case] += 1
        chat_days[day] += 1
        monthly_customers[day.month].add(customer)
        length_mix[day.month][len(turns) // 2] += 1
        month_stats[day.month]["conversations"] += 1
        for turn in turns[::2]:
            mid = turn["messageId"]
            msg, label, event = messages[mid], labels[mid], events[turn["eventId"]]
            check(set(msg) == {"id", "enquiryId", "customerId", "productId", "text", "at"}, "Runtime message fields")
            check((msg["enquiryId"], msg["customerId"]) == (enquiry["id"], customer), f"Message identity {mid}")
            check(msg["productId"] == label["productId"] == event["productId"] == pid, f"Product join {mid}")
            check(event["sessionId"] == sid and event["type"] == "ask", f"Ask join {mid}")
            check(all(msg[k] == event[k] == turn[k] for k in ("text", "at")), f"Ask content {mid}")
            turn_case = label["case"]
            check(turn_case in {case, "ordinary"} and label["topic"] == SPLIT_TOPICS[turn_case], f"Label {mid}")
            check((pid is None) == (case == "missing"), f"Missing item {mid}")
            if case in TARGET_SKU:
                check(products[pid]["facts"]["sku"] == TARGET_SKU[case], f"Target {mid}")
            trigger_buyers[(pid, label["topic"])].add(customer)
            month_stats[day.month]["messages"] += 1
            message_ids.append(mid)
            ask_ids.append(event["id"])
    check(Counter(message_ids) == Counter(messages.keys()), "Transcript-to-message coverage")
    check(Counter(ask_ids) == Counter(e["id"] for e in events.values() if e["type"] == "ask"), "Transcript-to-ask coverage")
    check(len(enquiries) == entry["conversations"] and len(customers) < len(enquiries), "Manifest and return visits")
    check(len(set(openings)) > len(openings) / 2, "Excessively repetitive buyer openings")
    for m in months:
        check(set(cases[m]) == set(TARGET_SKU) | {"delivery", "ordinary", "missing"}, f"{pack} scenario coverage in month {m}")
        check({1, 2, 3} <= length_mix[m].keys(), f"{pack} conversation lengths in month {m}")
        monthly = month_stats[m]
        monthly["distinctBuyers"] = len(monthly_customers[m])
        monthly["buyerTurnsPerThread"] = length_mix[m]
        volume = [chat_days[day] for day in days if day.month == m]
        monthly["minDailyConversations"] = min(volume)
        monthly["maxDailyConversations"] = max(volume)
        check(max(volume) > min(volume), f"{pack} daily demand variation in month {m}")
    by_sku = {p["facts"]["sku"]: p["id"] for p in products.values()}
    triggered = {pair for pair, buyers in trigger_buyers.items() if pair[1] != "none" and len(buyers) >= 5}
    intended = {(by_sku[sku], SPLIT_TOPICS[case]) for case, sku in TARGET_SKU.items()}
    expected_counts = {"product_description_misleading": 5, "option_add": 2, "bundle_offer": 2, "product_name_misleading": 1}
    actionable = {pair for pair in trigger_buyers if pair[1] != "none"}
    check(Counter(topic for _, topic in actionable) == expected_counts, f"{pack} issue mix")
    check(len({pid for pid, _ in actionable}) == 10, f"{pack} ten distinct listings")
    check(actionable == intended, f"{pack} all actionable labels match the intended listings")
    check(intended == triggered, f"{pack} recurring product requests")
    keys = {"message": set(messages), "enquiry": set(enquiries), "customer": customers, "session": set(sessions),
            "event": set(events), "buyer text": {normalize(m["text"]) for m in messages.values()},
            "question families": {normalize(f["buyer"]) for file in ("families.tsv", "follow-ups.tsv")
                                  for group in families(pack, file).values() for f in group}}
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
        build(seed + 1, rebuilt)
        alternate = validate(rebuilt, args.benchmark_messages)
        for name in stats:
            for field in ("visits", "conversations"):
                check(any(month[field] != alternate[name][m][field] for m, month in stats[name].items()),
                      f"Changing seed should vary {name} {field}")
    print(json.dumps(stats, indent=2))
    print("Split integrity, disjoint IDs and buyer text, benchmark checks and byte-for-byte rebuild passed.")
