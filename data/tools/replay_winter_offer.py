"""Price exact held-out baskets with singles and an optional new bundle."""
import argparse
import json
from decimal import Decimal
from pathlib import Path

DATA = Path(__file__).resolve().parents[1]


def sen(value):
    amount = Decimal(str(value)) * 100
    if amount < 0 or amount != amount.to_integral_value():
        raise ValueError(f"Expected a non-negative amount in whole sen: {value}")
    return int(amount)


def replay(prices, tasks, bundle=None):
    outcomes = []
    for task in tasks:
        basket = task["items"]
        if not basket or any(type(q) is not int or q <= 0 for q in basket.values()):
            raise ValueError(f"Invalid quantities in {task['id']}")
        total = sum(prices[pid] * qty for pid, qty in basket.items())
        if bundle:
            components, saving = bundle
            count = min(basket.get(pid, 0) // qty for pid, qty in components.items())
            total -= count * saving
        outcomes.append(dict(taskId=task["id"], totalMyr=total / 100, bought=total <= sen(task["budgetMyr"])))
    return outcomes


def run(patches, root=DATA):
    pack = root / "packs/winter_demo"
    prices = {p["id"]: sen(p["price"]) for p in json.loads((pack / "products.json").read_text())}
    tasks = json.loads((root / "_truth/winter_demo/offer-tasks.json").read_text())
    bundle = None
    if patches:
        if len(patches) != 1 or patches[0]["type"] != "add_bundle" or patches[0]["productId"] is not None:
            raise ValueError("Expected one new bundle for this replay")
        payload = patches[0]["payload"]
        items = payload["items"]
        components = {i["productId"]: i["quantity"] for i in items}
        if (payload["id"] in prices or not items or len(components) != len(items)
                or any(pid not in prices or type(q) is not int or q <= 0 for pid, q in components.items())):
            raise ValueError("Expected a new SKU with unique catalog components and positive quantities")
        retail = sum(prices[pid] * qty for pid, qty in components.items())
        price = sen(payload["price"])
        rules = json.loads((pack / "rules.json").read_text())
        if price < sen(rules["priceFloor"].get(payload["id"], 0)) or 100 * price < retail * (100 - rules["maxBundleDiscountPct"]):
            raise ValueError("Bundle price below the seller minimum")
        bundle = components, max(0, retail - price)
    return {"baseline": replay(prices, tasks), "candidate": replay(prices, tasks, bundle)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--patches", type=Path, default=DATA / "_truth/winter_demo/new-bundle.json")
    args = parser.parse_args()
    print(json.dumps(run(json.loads(args.patches.read_text())), indent=2))
