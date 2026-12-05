"""Build replayable observations from the authored winter storefront and dialogues."""
import argparse
import csv
import json
import random
import shutil
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from itertools import chain
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "packs/winter_demo"
TRUTH = ROOT / "_truth/winter_demo"
PACK_NAMES = ("winter_demo", "winter_expanded")
TOPICS = {
    "warmth": "product_description_misleading", "contents": "product_name_misleading",
    "colour": "option_add", "offer": "bundle_offer", "delivery": "none",
    "pickup_repeat": "none", "pickup": "none",
    "same_day": "none", "missing": "none", "ordinary": "none",
}


def label_filename(pack_name):
    # The starter and demo publish the per-message key under the same name.
    return "message-labels.json" if pack_name in {"winter", "winter_demo"} else "labels.json"


def timestamp(date):
    return date.isoformat(timespec="seconds").replace("+00:00", "Z")


def write_json(path, records):
    path.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def dialogues(filename, directory=TRUTH):
    threads = defaultdict(list)
    with (directory / filename).open(encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            threads[row["thread"]].append(row)
    return threads


def visits(rng, threads, start, days, count):
    if len(threads) > count:
        raise ValueError("Each conversation needs its own visit")
    # Shop visits start between 09:00 and 21:00 MYT.
    starts = sorted(start + timedelta(days=rng.randrange(days), seconds=rng.randrange(12 * 3600))
                    for _ in range(count))
    slots = list(threads) + [None] * (count - len(threads))
    rng.shuffle(slots)
    for thread, now in zip(slots, starts):
        yield thread, threads[thread] if thread else [], now


def additional_visits(rng, november):
    threads = dialogues("additional-dialogues.tsv", ROOT / "_truth/winter_expanded")
    windows = {"general": {}, "page": {}, "bundle": {}}
    for thread, turns in threads.items():
        case = turns[0]["case"]
        if case in {"warmth", "contents", "colour"}:
            window = "page"
        elif case == "offer":
            window = "bundle"
        else:
            window = "general"
        windows[window][thread] = turns
    yield from visits(rng, windows["general"], november, 30, 1300)
    yield from visits(rng, windows["page"], november + timedelta(days=15), 15, 544)
    yield from visits(rng, windows["bundle"], november + timedelta(days=25), 5, 140)


def build(seed, output_root, pack_name="winter_demo"):
    if pack_name not in PACK_NAMES:
        raise ValueError(f"Unknown winter pack: {pack_name}")
    rng = random.Random(seed)
    products = json.loads((PACK / "products.json").read_text())
    start = datetime(2026, 11, 16, 1, tzinfo=timezone.utc)
    baseline = visits(rng, dialogues("dialogues.tsv"), start, 14, 480)
    follow_on = visits(rng, dialogues("bundle-demand.tsv"), start + timedelta(days=14), 1, 32)
    # Generate the backfill last to preserve published IDs and random draws.
    early = visits(rng, dialogues("early-november.tsv"), start - timedelta(days=15), 15, 480)
    feed = chain(baseline, follow_on, early)
    if pack_name == "winter_expanded":
        feed = chain(feed, additional_visits(rng, start - timedelta(days=15)))
    write_observations(rng, feed, products, output_root, pack_name)


def write_observations(rng, feed, products, output_root, pack_name, id_prefix="", *, browse_weights=None, topics=TOPICS):
    """Write messages, asks, transcripts and labels from the same simulated visits."""
    by_sku = {p["facts"]["sku"]: p for p in products}
    messages, events, enquiries, labels = [], [], [], []
    for visit, (thread, turns, now) in enumerate(feed, 1):
        if turns:
            sku = turns[0]["sku"]
            product = None if sku == "-" else by_sku[sku]
            customer = id_prefix + (turns[0].get("customer") or f"buyer_{int(thread):03}")
        else:
            product = rng.choice(products) if browse_weights is None else rng.choices(products, weights=browse_weights)[0]
            customer = f"{id_prefix}visitor_{visit:03}"
        product_id = product["id"] if product else None
        session = f"{id_prefix}visit_{int(thread):03}" if turns and turns[0].get("customer") else customer
        event_index = 0

        def emit(kind, text=None, reason=None, delay=None):
            nonlocal event_index, now
            event_index += 1
            record = dict(id=f"event_{session}_{event_index:02}", sessionId=session,
                          experimentId=None, arm=None, type=kind, productId=product_id,
                          value=product["price"] if kind == "buy" else 0, at=timestamp(now))
            if text is not None:
                record["text"] = text
            if reason:
                record["reason"] = reason
            events.append(record)
            now += timedelta(seconds=rng.randint(15, 100) if delay is None else delay)
            return record

        emit("view")
        clicked = product is not None and (bool(turns) or rng.random() < 0.64)
        if clicked:
            emit("click")
        if turns:
            enquiry = f"{id_prefix}enquiry_{int(thread):03}"
            transcript = []
            for index, row in enumerate(turns, 1):
                linked = by_sku[row["sku"]]["id"] if row["sku"] != "-" else None
                if linked != product_id:
                    raise ValueError(f"Product changed within {enquiry}")
                question = emit("ask", text=row["buyer"], delay=row.get("reply_seconds"))
                mid = f"{id_prefix}message_{int(thread):03}_{index:02}"
                messages.append(dict(id=mid, enquiryId=enquiry, customerId=customer,
                                     productId=linked, text=row["buyer"], at=question["at"]))
                transcript.append(dict(role="buyer", text=row["buyer"], at=question["at"],
                                       messageId=mid, eventId=question["id"]))
                transcript.append(dict(role="seller", text=row["seller"], at=timestamp(now)))
                pause = row.get("next_seconds")
                now += timedelta(seconds=rng.randint(20, 120) if pause is None else pause)
                labels.append(dict(messageId=mid, case=row["case"], topic=topics[row["case"]],
                                   productId=linked))
            enquiries.append(dict(id=enquiry, customerId=customer, sessionId=session,
                                  productId=product_id, turns=transcript))
        # Historical traffic is sampled independently of any prospective edit.
        if clicked and rng.random() < 0.32:
            emit("add_to_cart")
            if rng.random() < 0.42:
                emit("buy")
            else:
                emit("leave", reason="left_cart")
        else:
            emit("leave", reason="finished_browsing")

    pack_out = output_root / "packs" / pack_name
    replay_out = output_root / "replay" / pack_name
    truth_out = output_root / "_truth" / pack_name
    for directory in (pack_out, replay_out, truth_out):
        directory.mkdir(parents=True, exist_ok=True)
    if pack_name == "winter_expanded":
        for filename in ("products.json", "policies.json", "rules.json", "store.json"):
            shutil.copyfile(PACK / filename, pack_out / filename)
    write_json(pack_out / "messages.json", sorted(messages, key=lambda m: (m["at"], m["id"])))
    write_json(replay_out / "enquiries.json", sorted(enquiries, key=lambda e: e["id"]))
    write_json(truth_out / label_filename(pack_name), sorted(labels, key=lambda label: label["messageId"]))
    with (replay_out / "events.jsonl").open("w", encoding="utf-8") as out:
        for event in sorted(events, key=lambda e: (e["at"], e["id"])):
            out.write(json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--pack", choices=PACK_NAMES, default="winter_demo")
    parser.add_argument("--output-root", type=Path, default=ROOT,
                        help="Destination data directory for generated observations")
    args = parser.parse_args()
    build(args.seed, args.output_root, args.pack)
