"""Verify a complete standard.ps1 run and export only portable test results."""
from argparse import ArgumentParser
from collections import Counter
import json
from pathlib import Path


def expected(archive, fresh, crash):
    matrix = Counter()
    common = ("terminal", "session", "library", "zoom", "zoom-relaunch",
              "direct-file", "direct-sibling", "last-tab", "last-tab-relaunch",
              "dirty-exit", "recover", "edges", "relaunch", "full")
    for profile in ("desktop", "portable profile"):
        matrix.update(("simple", profile, mode) for mode in common)
    matrix.update(("simple", "desktop", mode) for mode in ("factory", "protected-policy", "run-menu"))
    matrix["simple", "portable profile", "protected-zone"] += 1
    matrix.update(("ui", "desktop", mode) for mode in ("full", "restricted", "empty-draft"))
    if archive:
        matrix.update(("simple", "portable zip", mode) for mode in ("full", "library"))
    if fresh:
        matrix["simple", "desktop", "factory"] += 1
    if crash:
        for mode in ("interrupt", "recover-after-interrupt"):
            matrix["simple", "desktop", mode] += 1
            if archive:
                matrix["simple", "portable zip", mode] += 1
    return matrix


def read(directory, version, archive=False, fresh=False, crash=False):
    results = []
    seen = Counter()
    for path in sorted(directory.glob("*/report*.json")):
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        suite = path.parent.name.partition("-")[0]
        identity = (suite, data["distribution"], data["mode"])
        if (data.get("error") or data.get("errors") or data["version"] != version
                or not data["passed"] or (suite == "simple" and data.get("ok") is not True)):
            raise ValueError(f"Failed or incomplete test {identity} in {path}")
        seen[identity] += 1
        # Never include local paths, command lines or browser debugging data.
        summary = {k: data[k] for k in ("version", "distribution", "mode", "graphics", "passed")}
        results.append({"suite": suite, **summary})
    required = expected(archive, fresh, crash)
    if required != seen:
        raise ValueError(f"Missing reports: {required-seen}. Unexpected reports: {seen-required}")
    terminals = list(directory.glob("runner-host-*/result.json"))
    if len(terminals) != 1 or json.loads(terminals[0].read_text(encoding="utf-8"))[-1] != "ok":
        raise ValueError("Missing or incomplete extension-host terminal test")
    return sorted(results, key=lambda x: (x["suite"], x["distribution"], x["mode"]))


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path, help="A fresh tmp/qa directory from the standard account")
    cli.add_argument("--archive", action="store_true", help="Require the two additional ZIP launches")
    cli.add_argument("--fresh", action="store_true", help="Require a separate pre-upgrade factory launch")
    cli.add_argument("--crash", action="store_true", help="Require crash-recovery runs")
    cli.add_argument("--output", type=Path)
    args = cli.parse_args()
    version = json.loads(Path(__file__).parents[1].joinpath("package.json").read_text("utf-8"))["version"]
    results = read(args.directory, version, args.archive, args.fresh, args.crash)
    for label in sorted({record["distribution"] for record in results} | {"total"}):
        subset = [r for r in results if label == "total" or r["distribution"] == label]
        print(f"{label}: {len(subset)} launches, {sum(len(r['passed']) for r in subset)} UI checks")
    if args.output:
        with args.output.open("x", encoding="utf-8", newline="\n") as out:
            json.dump(results, out, ensure_ascii=False, indent=2)
            out.write("\n")
