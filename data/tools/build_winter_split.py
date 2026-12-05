"""Generate synthetic September/October training and November test traffic."""
import argparse
import calendar
import csv
import json
import random
import shutil
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from build_winter_demo import PACK, ROOT, visits, write_json, write_observations

CASES = ("warmth", "contents", "colour", "offer", "delivery", "missing", "ordinary")
MONTH_COUNTS = {
    9: (35, 27, 30, 23, 25, 21, 172),
    10: (40, 32, 34, 28, 24, 25, 150),
    11: (43, 33, 36, 31, 24, 26, 140),
}
SPLITS = {"winter_train": (9, 10), "winter_test": (11,)}
TARGET_SKU = {"warmth": "W01", "contents": "B04", "colour": "B01", "offer": "W05"}
PLACES = ("Sapporo", "Seoul", "Busan", "Harbin", "Nagano", "Asahikawa", "Aomori",
          "Niseko", "Morioka", "Sendai", "Hakodate", "Otaru", "Helsinki", "Oslo",
          "Tromsø", "Stockholm", "Innsbruck", "Zurich", "Salzburg", "Quebec City",
          "Ottawa", "Calgary", "Bergen", "Hakuba", "Furano", "Gangneung")
# Cities grouped by the two delivery windows in the merchant's policy.
AREAS = (("Ipoh", "2–4"), ("Melaka", "2–4"), ("Kuantan", "2–4"), ("Muar", "2–4"),
         ("Kuching", "5–8"), ("Miri", "5–8"), ("Sandakan", "5–8"), ("Sibu", "5–8"))
MISSING_ITEMS = (("snow boots", "but salji"), ("ski goggles", "gogal ski"),
                 ("ear muffs", "penutup telinga"), ("ice grips", "tapak cengkaman ais"),
                 ("snow gaiters", "pelindung betis salji"), ("ski helmets", "helmet ski"))

# Replies paraphrase the merchant facts for the two languages. The same store serves both splits.
REPLIES = {
    "warmth": ("It's a light base layer for active days. Add a mid layer and an outer jacket in cold weather.",
               "Baju ini lapisan asas ringan untuk aktiviti. Bila sejuk, tambah lapisan tengah dan jaket luar."),
    "contents": ("The set has a turtleneck, fleece leggings, beanie, gloves, crew socks and neck warmer. The jacket is sold separately.",
                 "Set ada turtleneck, legging fleece, beanie, sarung tangan, stoking crew dan pemanas leher. Jaket dijual berasingan."),
    "colour": ("We can pack the second top in navy at the same price. The first stays charcoal. Tell us before packing.",
               "Helai kedua boleh navy dengan harga sama. Helai pertama kekal charcoal. Beritahu sebelum kami bungkus."),
    "offer": ("We sell those separately. One long johns item and two pairs of crew socks come to RM{basket:.2f} at listed prices.",
              "Barang itu dijual berasingan. Satu long johns dan dua pasang stoking crew berjumlah RM{basket:.2f} ikut harga senarai."),
    "delivery": ("For {area}, allow {days} working days after dispatch.",
                 "Untuk {area}, anggar {days} hari bekerja selepas dipos."),
    "missing": ("We don't list {missing} in the store catalog.", "{missing_ms} tiada dalam katalog kami."),
    "total": ("{qty} at RM{price:.2f} each comes to RM{total:.2f}.",
              "{qty} unit pada RM{price:.2f} seunit jadi RM{total:.2f}."),
    "budget": ("One costs RM{price:.2f}. That's {budget_en} your item budget of RM{budget}.",
               "Harga seunit RM{price:.2f}, {budget_ms} bajet RM{budget} tadi."),
    "sku": ("The catalog code for {name} is {sku}.", "Kod katalog bagi {name} ialah {sku}."),
    "price": ("The listed unit price is RM{price:.2f}.", "Harga senarai seunit RM{price:.2f}."),
}

# A second question stays on the same topic. Each split has its own buyer wording.
FOLLOW_UP = {
    "winter_train": {
        "warmth": ("So should I take a mid layer to {place} as well?", "Ke {place} tu kena bawa lapisan tengah juga?"),
        "contents": ("Then the coat for {place} is a separate purchase?", "Jadi jaket untuk {place} kena beli asing ya?"),
        "colour": ("For {place}, when should I send the second colour choice?", "Untuk {place} bila nak beritahu pilihan warna kedua?"),
        "offer": ("What would the three items for {place} cost separately?", "Kalau asing, tiga barang untuk {place} tu berapa?"),
        "delivery": ("Does the estimate for {area} count weekends as well?", "Kiraan untuk {area} ikut hari bekerja ke?"),
        "missing": ("Can I add {missing} when I order the rest for {place}?", "Masa tempah untuk {place}, boleh masukkan {missing_ms}?"),
        "ordinary": ("And the unit price of {name} for my notes?", "Untuk catatan saya, harga satu {name} berapa?"),
    },
    "winter_test": {
        "warmth": ("Would a jacket go over this on a cold day in {place}?", "Bila sejuk di {place}, jaket patut pakai di luar baju ni?"),
        "contents": ("Does that mean the Head-to-Toe box for {place} arrives without outerwear?", "Maksudnya dalam kotak untuk {place} tak ada jaket luar?"),
        "colour": ("Is the first top for {place} still charcoal after that change?", "Kalau tukar begitu, helai pertama untuk {place} tetap charcoal?"),
        "offer": ("How much should I budget for those exact pieces for {place} today?", "Nak simpan berapa untuk kombinasi barang ke {place} tadi?"),
        "delivery": ("For {area}, is dispatch the point I should count from then?", "Jadi untuk {area}, saya mula kira hari bila barang dipos?"),
        "missing": ("Would I have to source {missing} for {place} somewhere else?", "Untuk {place}, saya kena cari {missing_ms} di kedai lain?"),
        "ordinary": ("Remind me of the price per {name} on the form?", "Untuk isi borang, seunit {name} harganya berapa tadi?"),
    },
}


def normalize(text):
    return " ".join("".join(ch if ch.isalnum() else " " for ch in
                            unicodedata.normalize("NFKC", text).casefold()).split())


def families(pack):
    by_case = defaultdict(list)
    path = ROOT / "_truth" / pack / "families.tsv"
    with path.open(encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            by_case[row["case"]].append(row)
    return by_case


def make_turn(case, family, values, sku):
    lang = {"en": 0, "ms": 1}[family["language"]]
    return dict(case=case, sku=sku, buyer=family["buyer"].format(**values),
                seller=REPLIES[family["reply"]][lang].format(**values))


def month_threads(pack, month, products, forms, seen, seed):
    rng = random.Random(f"{seed}-{pack}-{month}-dialogue")
    by_sku = {p["facts"]["sku"]: p for p in products}
    basket = by_sku["W05"]["price"] + 2 * by_sku["W07"]["price"]
    cases = [case for case, count in zip(CASES, MONTH_COUNTS[month]) for _ in range(count)]
    rng.shuffle(cases)
    threads = {}
    delivery_index = sum(MONTH_COUNTS[m][CASES.index("delivery")] for m in SPLITS[pack] if m < month)
    for index, case in enumerate(cases, 1):
        # Distribute delivery questions across product pages over the entire split.
        if case == "delivery":
            product = products[delivery_index % len(products)]
            delivery_index += 1
        elif case in TARGET_SKU:
            product = by_sku[TARGET_SKU[case]]
        else:
            product = rng.choice(products)
        sku = "-" if case == "missing" else product["facts"]["sku"]
        for _ in range(1000):
            family = rng.choice(forms[case])
            place = rng.choice(PLACES)
            area, days = rng.choice(AREAS)
            missing, missing_ms = rng.choice(MISSING_ITEMS)
            qty = rng.randint(2, 6)
            budget = rng.choice(range(25, 206, 10))
            price = product["price"]
            values = dict(name=product["name"], sku=sku, price=price, qty=qty, total=qty * price,
                          budget=budget, budget_en="within" if price <= budget else "above",
                          budget_ms="dalam" if price <= budget else "melebihi", place=place,
                          area=area, days=days, missing=missing, missing_ms=missing_ms, basket=basket)
            first = make_turn(case, family, values, sku)
            key = normalize(first["buyer"])
            if key not in seen:
                seen.add(key)
                break
        else:
            raise ValueError(f"Ran out of distinct opening questions for {pack} {case}")
        turns = [first]
        if index % 5 == 0:
            lang = {"en": 0, "ms": 1}[family["language"]]
            second = {**family, "buyer": FOLLOW_UP[pack][case][lang]}
            if case == "ordinary":
                second["reply"] = "price"
            turns.append(make_turn(case, second, values, sku))
        threads[month * 1000 + index] = turns
    return threads


def build(seed, output_root):
    products = json.loads((PACK / "products.json").read_text())
    manifest = {"timezone": "Asia/Kuala_Lumpur", "seed": seed, "splits": {}}
    for pack, months in SPLITS.items():
        forms = families(pack)
        seen = set()
        rng = random.Random(f"{seed}-{pack}-visits")

        def feed():
            for month in months:
                threads = month_threads(pack, month, products, forms, seen, seed)
                start = datetime(2026, month, 1, 1, tzinfo=timezone.utc)
                yield from visits(rng, threads, start, calendar.monthrange(2026, month)[1], 2976)

        write_observations(rng, feed(), products, output_root, pack, f"{pack}_")
        for filename in ("products.json", "policies.json", "store.json", "rules.json"):
            shutil.copyfile(PACK / filename, output_root / "packs" / pack / filename)

        last_day = calendar.monthrange(2026, months[-1])[1]
        manifest["splits"][pack.removeprefix("winter_")] = {
            "pack": pack, "from": f"2026-{months[0]:02}-01", "through": f"2026-{months[-1]:02}-{last_day}",
            "conversations": sum(sum(MONTH_COUNTS[m]) for m in months),
            "messages": f"packs/{pack}/messages.json", "enquiries": f"replay/{pack}/enquiries.json",
            "events": f"replay/{pack}/events.jsonl", "labels": f"_truth/{pack}/labels.json",
        }
    split_dir = output_root / "splits"
    split_dir.mkdir(parents=True, exist_ok=True)
    write_json(split_dir / "winter_2026.json", manifest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output-root", type=Path, default=ROOT)
    args = parser.parse_args()
    build(args.seed, args.output_root)
