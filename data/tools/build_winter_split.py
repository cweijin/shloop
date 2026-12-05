"""Generate synthetic September/October training and November test traffic."""
import argparse
import calendar
import csv
import json
import random
import shutil
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from build_winter_demo import PACK, ROOT, TOPICS, write_json, write_observations

CASES = ("warmth", "contents", "colour", "offer", "delivery", "missing", "ordinary")
# Expected visits on an ordinary weekday, and weights for the opening question.
# Daily footfall, enquiries and case totals are sampled independently of monthly quotas.
DEMAND = {
    9: (77, (.095, .075, .085, .055, .075, .070, .545)),
    10: (90, (.110, .085, .090, .065, .065, .070, .515)),
    11: (106, (.135, .090, .095, .085, .075, .060, .460)),
}
SPLITS = {"winter_train": (9, 10), "winter_test": (11,)}
# Sample overall topic demand first, then rotate through a shuffled, weighted pool
# of listing issues. Small-volume products get enough independent buyer evidence.
ISSUE_POOLS = {
    "warmth": ("warmth",) * 4 + ("hat_size",) * 3 + ("glove_tips",) * 3 + ("neck_fabric",) * 2 + ("fleece_care",) * 2,
    "colour": ("colour",) * 3 + ("layer_sizes",) * 2,
    "offer": ("offer",) * 3 + ("accessory_offer",) * 2,
}
TARGET_SKU = {"warmth": "W01", "hat_size": "W09", "glove_tips": "W10", "neck_fabric": "W11",
              "fleece_care": "W13", "contents": "B04", "colour": "B01", "layer_sizes": "B03",
              "offer": "W05", "accessory_offer": "W12"}
SPLIT_TOPICS = {**TOPICS, **{case: TOPICS[group] for group, cases in ISSUE_POOLS.items() for case in cases}}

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
    "hat_size": ("It comes in one adult stretch size.", "Beanie ini satu saiz dewasa dan boleh regang."),
    "glove_tips": ("Only the thumb and index fingertips work on a touchscreen.",
                  "Bahagian ibu jari dan jari telunjuk sahaja boleh digunakan pada skrin sentuh."),
    "neck_fabric": ("The neck warmer is polyester fleece.", "Pemanas leher ini diperbuat daripada fleece poliester."),
    "fleece_care": ("Machine wash the fleece jacket in cold water.", "Basuh jaket fleece dalam mesin dengan air sejuk."),
    "layer_sizes": ("We can pack each Layer Duo top in its own size from S to XL at the listed set price.",
                    "Untuk Layer Duo, setiap baju boleh pilih saiz S hingga XL dengan harga set yang sama."),
    "accessory_offer": ("The beanie and the box of hand warmers are separate listings. Together they cost RM{basket:.2f}.",
                        "Beanie dan sekotak pemanas tangan dijual asing. Jumlah harga senarai RM{basket:.2f}."),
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

# Short display names reflect the way customers refer to these products in chat.
SHORT_NAMES = {
    "W01": "crew top", "W02": "turtleneck", "W03": "long top", "W04": "leggings",
    "W05": "long johns", "W06": "ankle socks", "W07": "crew socks", "W08": "knee socks",
    "W09": "beanie", "W10": "gloves", "W11": "neck warmer", "W12": "hand warmers",
    "W13": "fleece jacket", "W14": "down jacket", "B01": "thermal duo", "B02": "legs set",
    "B03": "layer duo", "B04": "head-to-toe set",
}

SHORT_REPLIES = {
    "warmth": ("Light base layer. On cold days, wear a mid layer and a jacket over it.",
               "Ni inner ringan. Kalau sejuk tambah lapisan tengah dan jaket ya."),
    "contents": ("The coat is separate. In the box you get a turtleneck, leggings, beanie, gloves, crew socks and neck warmer.",
                 "Jaket kena beli asing. Dalam set ada turtleneck, legging, beanie, sarung tangan, stoking crew dan pemanas leher."),
    "colour": ("Sure, tell us before we pack. First one stays charcoal, the other can be navy. Same price.",
               "Boleh. Yang pertama charcoal, yang kedua boleh navy. Harga sama, pesan sebelum bungkus ya."),
    "offer": ("There's no listing for that combo yet. Each piece is sold separately, RM{basket:.2f} for the lot.",
              "Belum ada set tu. Kalau beli asing, semuanya RM{basket:.2f}."),
    "delivery": ("The clock starts at dispatch. For {area} it's {days} working days.",
                 "Kira lepas dipos ya. Untuk {area}, {days} hari bekerja."),
    "missing": ("We don't carry {missing} at the moment.", "Yang {missing_ms} kami tak jual ya."),
    "total": ("For {qty} it's RM{total:.2f} altogether.", "{qty} unit jadi RM{total:.2f}."),
    "price": ("RM{price:.2f} for one.", "Satu RM{price:.2f} ya."),
    "sku": ("Look for {sku}.", "Cari kod {sku} ya."),
}


def normalize(text):
    return " ".join("".join(ch if ch.isalnum() else " " for ch in
                            unicodedata.normalize("NFKC", text).casefold()).split())


def families(pack, filename="families.tsv"):
    by_case = defaultdict(list)
    path = ROOT / "_truth" / pack / filename
    with path.open(encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            by_case[row["case"]].append(row)
    return by_case


def make_turn(rng, case, family, values, sku):
    lang = {"en": 0, "ms": 1}[family["language"]]
    reply = family["reply"]
    if reply in REPLIES:
        versions = SHORT_REPLIES if reply in SHORT_REPLIES and rng.random() < .55 else REPLIES
        reply = versions[reply][lang]
    # Most staff replies take a few minutes. A customer sometimes puts down their phone.
    return dict(case=case, sku=sku, buyer=family["buyer"].format(**values),
                seller=reply.format(**values), reply_seconds=min(900, int(rng.lognormvariate(4.8, .95))),
                next_seconds=min(750, int(rng.lognormvariate(4.1, 1.1))))


def daily_arrivals(rng, month):
    baseline, _ = DEMAND[month]
    for day in range(1, calendar.monthrange(2026, month)[1] + 1):
        # Convert local midnight into UTC; visits start between 07:00 and 22:00 MYT.
        local_date = datetime(2026, month, day, tzinfo=timezone(timedelta(hours=8)))
        midnight = local_date.astimezone(timezone.utc)
        weekend = 1.23 if local_date.weekday() >= 5 else 1.0
        campaign = 1.85 if day == month else 1.25 if abs(day - month) == 1 else 1.0
        mean = baseline * weekend * campaign * (1.14 if day >= 25 else 1)
        count = round(mean * rng.lognormvariate(-.045, .30))
        # Lunch and evening draw more traffic. Sample starts within each interval.
        arrivals = []
        for _ in range(count):
            start, end = rng.choices([(7, 11), (11, 14), (14, 18), (18, 22)], [12, 26, 22, 40])[0]
            arrivals.append(midnight + timedelta(seconds=rng.randrange(start * 3600, end * 3600)))
        for at in sorted(arrivals):
            yield at, campaign


CONTEXT = {
    "warmth": (("I'll be standing outside a lot.", "I already have a windbreaker.", "I'm trying to pack light."),
               ("Saya banyak tunggu kat luar.", "Jaket dah ada satu.", "Beg saya kecik je.")),
    "contents": (("I'm checking what's left to buy.", "We already have coats.", "I'm getting this for my dad."),
                 ("Saya tengah kira baki barang.", "Kot memang dah ada.", "Saya belikan untuk abah.")),
    "colour": (("We're sharing a set.", "I'm ordering both in one checkout.", "We're the same size."),
               ("Kami nak kongsi satu set.", "Saya nak checkout dua sekali.", "Saiz kami sama.")),
    "offer": (("I'm buying it all in one go.", "Trying to keep the order in budget.", "I've already got enough tops."),
              ("Nak order semua sekali.", "Saya tengah kira bajet.", "Baju atas saya dah cukup.")),
    "delivery": (("I leave next week.", "Trying to choose between shipping and pickup."),
                 ("Minggu depan saya dah jalan.", "Tengah pilih nak pos atau ambil sendiri.")),
    "missing": (("I'd like to finish my shopping here.", "A friend asked me to check."),
                ("Kalau boleh nak beli semua kat sini.", "Kawan kirim tanya.")),
    "ordinary": (("I'm ordering for two of us.", "My sister sent me this listing.", "I'm comparing a couple of options.",
                  "I'm putting together a group order.", "Looking at this as a gift."),
                 ("Nak order untuk dua orang.", "Adik hantar link ni.", "Saya tengah survey dulu.",
                  "Ni untuk order ramai-ramai.", "Nak bagi sebagai hadiah.")),
}


def make_thread(rng, case, forms, followups, product, by_sku, basket, used_openings):
    # Most chat opens directly on the product. Some buyers describe their trip.
    candidates = forms[case]
    weights = [.35 if "{place}" in f["buyer"] else 1 for f in candidates]
    # A small draw discourages copying a whole buyer sentence over and over.
    # Common short questions can still recur naturally within the same split.
    choices = rng.choices(candidates, weights=weights, k=3)
    area, days = rng.choice(AREAS)
    missing, missing_ms = rng.choice(MISSING_ITEMS)
    qty = rng.choices([2, 3, 4, 5, 6], weights=[55, 22, 12, 7, 4])[0]
    budget = rng.choice([30, 40, 50, 60, 75, 80, 100, 120, 150, 180, 200])
    place = rng.choice(PLACES)
    add_context = rng.random() < .23
    context = CONTEXT.get(case, CONTEXT["ordinary"])
    context_index = rng.randrange(len(context[0]))

    def opening(family):
        item = by_sku.get(family["sku"], product)
        sku = "-" if case == "missing" else item["facts"]["sku"]
        price = item["price"]
        values = dict(name=item["name"], short=SHORT_NAMES[item["facts"]["sku"]], sku=sku,
                      price=price, qty=qty, total=qty * price, budget=budget,
                      budget_en="within" if price <= budget else "above",
                      budget_ms="dalam" if price <= budget else "melebihi", place=place,
                      area=area, days=days, missing=missing, missing_ms=missing_ms, basket=basket)
        text = family["buyer"].format(**values)
        if add_context and "{place}" not in family["buyer"]:
            lang = {"en": 0, "ms": 1}[family["language"]]
            text = context[lang][context_index] + " " + text
        return family, values, sku, text

    family, values, sku, text = min(map(opening, choices), key=lambda row: used_openings[row[3]])
    used_openings[text] += 1
    turns = [make_turn(rng, case, {**family, "buyer": text}, values, sku)]
    follow_chance = {"ordinary": .13, "missing": .12, "offer": .43, "contents": .39}.get(case, .30)
    language = family["language"]

    def append_followup(key):
        line = rng.choice([f for f in followups[key] if f["language"] == language])
        label = "ordinary" if key == "close" else case
        turns.append(make_turn(rng, label, line, values, sku))

    if rng.random() < follow_chance:
        if rng.random() < .28:
            append_followup("close")
        else:
            append_followup(case)
            if rng.random() < .31:
                append_followup("close")
    return turns, language


def split_products():
    products = json.loads((PACK / "products.json").read_text())
    layer_duo = next(product for product in products if product["facts"]["sku"] == "B03")
    layer_duo["facts"]["sizing"] = (
        "The seller can pack the crew top and turtleneck in separate sizes, S to XL, at the listed set price."
    )
    return products


def build(seed, output_root):
    products = split_products()
    by_sku = {p["facts"]["sku"]: p for p in products}
    baskets = {"offer": by_sku["W05"]["price"] + 2 * by_sku["W07"]["price"],
               "accessory_offer": by_sku["W12"]["price"] + by_sku["W09"]["price"]}
    popular = {"W01": 3.1, "W02": 1.5, "W04": 2.0, "W07": 1.7, "B01": 2.2, "B04": 1.5}
    product_weights = [popular.get(p["facts"]["sku"], 1) for p in products]
    manifest = {"timezone": "Asia/Kuala_Lumpur", "seed": seed, "splits": {}}
    for pack, months in SPLITS.items():
        forms, followups = families(pack), families(pack, "follow-ups.tsv")
        demand = random.Random(f"{seed}-{pack}-demand")
        dialogue = random.Random(f"{seed}-{pack}-dialogue")
        traffic = random.Random(f"{seed}-{pack}-events")
        selection = random.Random(f"{seed}-{pack}-issues")
        remaining = defaultdict(list)
        buyers = defaultdict(list)
        used_openings = Counter()
        thread_count = 0

        def feed():
            nonlocal thread_count
            for month in months:
                _, case_weights = DEMAND[month]
                for at, campaign in daily_arrivals(demand, month):
                    if demand.random() >= .105 * (1.08 if campaign > 1 else 1):
                        yield None, [], at
                        continue
                    weights = list(case_weights)
                    weights[CASES.index("offer")] *= campaign
                    case = demand.choices(CASES, weights=weights)[0]
                    if case in ISSUE_POOLS:
                        pool = remaining[case]
                        if not pool:
                            pool.extend(ISSUE_POOLS[case])
                            selection.shuffle(pool)
                        case = pool.pop()
                    if case in TARGET_SKU:
                        product = by_sku[TARGET_SKU[case]]
                    else:
                        product = dialogue.choices(products, weights=product_weights)[0]
                    turns, lang = make_thread(dialogue, case, forms, followups, product, by_sku,
                                              baskets.get(case), used_openings)
                    thread_count += 1
                    if buyers[lang] and dialogue.random() < .15:
                        customer = dialogue.choice(buyers[lang])
                    else:
                        customer = f"buyer_{thread_count:04}"
                        buyers[lang].append(customer)
                    turns[0]["customer"] = customer
                    yield thread_count, turns, at

        write_observations(traffic, feed(), products, output_root, pack, f"{pack}_",
                           browse_weights=product_weights, topics=SPLIT_TOPICS)
        write_json(output_root / "packs" / pack / "products.json", products)
        for filename in ("policies.json", "store.json", "rules.json"):
            shutil.copyfile(PACK / filename, output_root / "packs" / pack / filename)

        last_day = calendar.monthrange(2026, months[-1])[1]
        manifest["splits"][pack.removeprefix("winter_")] = {
            "pack": pack, "from": f"2026-{months[0]:02}-01", "through": f"2026-{months[-1]:02}-{last_day}",
            "conversations": thread_count, "messages": f"packs/{pack}/messages.json",
            "enquiries": f"replay/{pack}/enquiries.json", "events": f"replay/{pack}/events.jsonl",
            "labels": f"_truth/{pack}/labels.json",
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
