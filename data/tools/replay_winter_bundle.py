"""Replay held-out colour and budget choices against two Thermal Duo configurations."""
import argparse
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1]
EVAL = DATA / "_truth/winter_demo"


def choices(product, tasks, options):
    """Return available pairs and displayed prices in this two-top scenario."""
    first, second = tasks["displayedDefaults"]
    group = next((g for g in options if g["id"] == "second_top_colour"), None)
    if group is None:
        return {(first, second): product["price"]}
    return {(first, value["id"]): product["price"] + value["surcharge"]
            for value in group["values"]}


def run(patches):
    tasks = json.loads((EVAL / "heldout.json").read_text())
    products = json.loads((DATA / "packs/winter_demo/products.json").read_text())
    product = next(p for p in products if p["id"] == tasks["bundleProductId"])
    options = list(product["options"])
    for patch in patches:
        if (patch["type"], patch["productId"], patch["payload"]["id"]) != (
                "add_option_group", product["id"], "second_top_colour"):
            raise ValueError("This replay supports the Thermal Duo second-top colour option.")
        if any(g["id"] == patch["payload"]["id"] for g in options):
            raise ValueError("Duplicate option group")
        options.append(patch["payload"])
    results = {}
    for name, groups in [("baseline", product["options"]), ("candidate", options)]:
        prices = choices(product, tasks, groups)
        sessions = []
        for task in tasks["bundleTasks"]:
            price = prices.get(tuple(task["colours"]))
            sessions.append(dict(taskId=task["id"], asked=price is None,
                                 bought=price is not None and price <= task["budgetMyr"]))
        results[name] = dict(asks=sum(s["asked"] for s in sessions),
                             buys=sum(s["bought"] for s in sessions), sessions=sessions)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--patches", type=Path, default=EVAL / "bundle-option.json",
                        help="JSON patch array. An empty array gives an unchanged comparison.")
    args = parser.parse_args()
    print(json.dumps(run(json.loads(args.patches.read_text())), indent=2))
