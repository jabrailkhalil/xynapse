"""Independent offline check. Python 3.11+, standard library only."""
import argparse
from collections import Counter
import hashlib
import itertools
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def require(condition, hint):
    if not condition:
        raise ValueError(hint)


def forced(n, ballots):
    low = [0] * n
    high = [4 * (n - 1)] * n
    for (i, j), vote in ballots.items():
        if vote == "unknown":
            continue
        a = {"A": 2, "TIE": 1, "B": 0}[vote]
        low[i] += a
        low[j] += 2 - a
        high[i] -= 2 - a
        high[j] -= a
    for i in range(n):
        if all(j == i or (low[i], -i) > (high[j], -j) for j in range(n)):
            return i
    return None


def check_run(n, table, arm, cap):
    require(arm["cap"] == cap and len(arm["path"]) <= cap, "budget")
    ballots = {}
    for key in arm["path"]:
        edge = divmod(key, n)
        require(edge not in ballots and forced(n, ballots) is None, "repeat or late stop")
        ballots[edge] = table[edge]["verdict"]
    winner = forced(n, ballots)
    require(winner == arm["winner"], "certificate")
    # In the published run every early abstention has just one unused
    # budget unit. Allow small additional deficits for other fixtures.
    if winner is None:
        free = set(table) - set(ballots)
        remaining = min(len(free), cap - len(ballots))
        # A shorter valid witness could be extended to this exact length.
        for subset in itertools.combinations(free, remaining):
            for values in itertools.product(["A", "B", "TIE"], repeat=remaining):
                require(forced(n, ballots | dict(zip(subset, values))) is None, "premature abstention")
    return [table[edge] for edge in ballots]


def costs(items):
    return {"calls": len(items),
            "input": sum(r["input"] for r in items),
            "output": sum(r["output"] for r in items),
            "tokens": sum(r["input"] + r["output"] for r in items),
            "unknown": sum(r["verdict"] == "unknown" for r in items),
            "nonStop": sum(r["finish"] != "stop" for r in items)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("result", nargs="?", type=Path, default=HERE / "qwen.json")
    parser.add_argument("--collection", type=Path, help="directory with the local dispatch ledger")
    args = parser.parse_args()
    source = (HERE / "tasks.json").read_text(encoding="utf-8")
    cases, data = json.loads(source), read(args.result)
    require(hashlib.sha256(source.encode()).hexdigest() == data["tasksHash"], "input hash")
    require(data["tasksHash"] == "270ec8560f5a7df60e8e6894efe51d5ac5d43417719d6f402872e1f2fc7058f0",
            "different input protocol")
    rows = data["rows"]
    for row in rows:
        require(row["stage"] in ("full", "fill"), "acquisition stage")
        require(row["verdict"] in ("A", "B", "TIE", "unknown"), "invalid vote")
        require(all(type(row[k]) is int and row[k] >= 0
                    for k in ("input", "output", "left", "right")), "invalid count or index")
    tally = Counter(row["verdict"] for row in rows)
    collection = {"all": costs(rows), "fill": costs([r for r in rows if r["stage"] == "fill"]),
                  "repeatedDirections": 0, "votes": {v: tally[v] for v in ("A", "B", "TIE", "unknown")}}
    require(collection == data["summary"]["collection"], "collection totals")
    hashes = [r["sha256"] for r in rows]
    require(len(hashes) == len(set(hashes)) == 114 and len(cases) == 16, "table size or repeated request")
    if args.collection:
        def lines(name):
            return [json.loads(line) for line in (args.collection / name).read_text(encoding="utf-8").splitlines()]
        require(lines("dispatch.jsonl") == [
            {"attempt": i, "sha256": key} for i, key in enumerate(hashes, 1)
        ], "dispatch sequence")
        require(rows == lines("votes.jsonl"), "receipt sequence")
    arms = ["exhaustive", "full", "standard"]
    stats = {(n, name): Counter() for n in ("all", "2", "3", "4") for name in arms}
    counts = Counter()
    for task, trace, detail in zip(cases, data["paths"], data["summary"]["detail"], strict=True):
        n = len(task["plan"]["options"])
        require(trace["id"] == task["id"] == detail["id"] and n == trace["n"] == detail["n"], "roster")
        table = {(r["left"], r["right"]): r for r in rows if r["id"] == task["id"]}
        require(set(table) == set(itertools.permutations(range(n), 2)), "missing direction")
        exhaustive = forced(n, {e: r["verdict"] for e, r in table.items()})
        if all(r["verdict"] != "unknown" for r in table.values()):
            scores = [0] * n
            for (i, j), r in table.items():
                points = {"A": (2, 0), "TIE": (1, 1), "B": (0, 2)}[r["verdict"]]
                scores[i] += points[0]
                scores[j] += points[1]
            require(scores.index(max(scores)) == exhaustive, "score")
            counts["allTied"] += len(set(scores)) == 1
            counts["uniqueMax"] += scores.count(max(scores)) == 1
        counts["strictSavings"] += len(trace["full"]["path"]) < len(table)
        for arm in arms:
            if arm == "exhaustive":
                items, w = list(table.values()), exhaustive
            else:
                cap = len(table) if arm == "full" else min(8, len(table))
                items = check_run(n, table, trace[arm], cap)
                w = trace[arm]["winner"]
                require(w == exhaustive or (w is None and cap < len(table)), "inconsistent winner")
                if arm == "full":
                    require(items == [r for r in table.values() if r["stage"] == "full"], "stage")
            totals = costs(items)
            require(detail[arm] == {"winner": w, **totals}, ("task breakdown", task["id"], arm))
            for key in ["all", str(n)]:
                stats[key, arm].update(totals, abstain=int(w is None), agree=int(w == exhaustive),
                                       wrong=int(w is not None and w != exhaustive))
    for (key, arm), actual in stats.items():
        expected = data["summary"]["groups"][key][arm]
        full = stats[key, "exhaustive"]
        actual["savedCalls"] = full["calls"] - actual["calls"]
        actual["savedTokens"] = full["tokens"] - actual["tokens"]
        require(dict(actual) == expected, (key, arm))
        require(data["summary"]["groups"][key]["tasks"] ==
                sum(key in ("all", str(len(t["plan"]["options"]))) for t in cases), ("task count", key))
        if key == "all":
            print(arm, dict(actual))
    print("verified", dict(counts))


if __name__ == "__main__":
    main()
