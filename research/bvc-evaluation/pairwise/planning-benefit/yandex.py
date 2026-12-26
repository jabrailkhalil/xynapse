"""Opt-in Yandex Cloud run of the fixed public design tasks. Requires 114 paid comparisons."""
from __future__ import annotations

import argparse
import getpass
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib import error, request

HERE = Path(__file__).resolve().parent
MODEL = "deepseek-v4.1-flash"
ENDPOINT = "https://ai.api.cloud.yandex.net/v1/chat/completions"
MAX_CALLS = 114


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def judge(client, folder, key, query):
    if (query["temperature"] != 0 or query["maxTokens"] != 32 or
            [m["role"] for m in query["messages"]] != ["system", "user"]):
        raise ValueError("Unexpected planner request")
    data = json.dumps({
        "model": f"gpt://{folder}/{MODEL}/latest",
        "temperature": 0, "max_tokens": 32, "reasoning_effort": "none",
        "messages": query["messages"],
    }, ensure_ascii=False).encode("utf-8")
    req = request.Request(ENDPOINT, data=data, headers={
        "Authorization": "Bearer " + key, "Content-Type": "application/json",
    })
    with client.open(req, timeout=90) as response:
        payload = json.load(response)
    item, usage = payload["choices"][0], payload["usage"]
    answer = (item["message"].get("content") or "").strip()
    return {
        "text": answer if answer in {"A", "B", "TIE"} else "unknown",
        "input": usage["prompt_tokens"],
        "output": usage["completion_tokens"],
        "finish": item["finish_reason"] if item.get("finish_reason") in
                  {"stop", "length", "content_filter"} else "other",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path, help="Local output directory for this experiment")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    records = args.out / "completed.jsonl"
    output = args.out / "yandex.json"
    if output.exists():
        raise SystemExit("Run already complete")
    cached = {}
    if records.exists():
        for line in records.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            cached[row["sha256"]] = row
    if not sys.stdin.isatty():
        raise SystemExit("Use an interactive terminal for hidden credentials")
    folder = getpass.getpass("Yandex Cloud folder ID (hidden): ").strip()
    if not re.fullmatch(r"[a-z0-9_-]{10,40}", folder):
        raise SystemExit("Invalid folder")
    key = getpass.getpass("Yandex API key (hidden): ").strip()
    if len(key) < 20 or not key.isascii() or not key.isprintable():
        raise SystemExit("Invalid key")
    client = request.build_opener(NoRedirect)
    seen, attempts = set(), 0
    start = 0.0
    child = subprocess.Popen(
        ["node", str(HERE / "cloud-bridge.mjs")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        text=True, encoding="utf-8",
    )
    try:
        for line in child.stdout:
            event = json.loads(line)
            if "request" in event:
                query = event["request"]
                token = query["sha256"]
                if token in seen or len(seen) >= MAX_CALLS:
                    raise RuntimeError("Unexpected paid request")
                seen.add(token)
                if token in cached:
                    reply = {**cached[token], "text": cached[token]["verdict"]}
                else:
                    time.sleep(max(0.0, start + 1.5 - time.monotonic()))
                    start = time.monotonic()
                    attempts += 1
                    reply = judge(client, folder, key, query)
                child.stdin.write(json.dumps(reply) + "\n")
                child.stdin.flush()
            elif "row" in event:
                row = event["row"]
                if row["sha256"] not in cached:
                    with records.open("a", encoding="utf-8", newline="\n") as f:
                        f.write(json.dumps(row) + "\n")
                elif cached[row["sha256"]] != row:
                    raise RuntimeError("Resume mismatch")
                if len(seen) == 1 or len(seen) % 10 == 0:
                    print("Recorded", len(seen), "/", MAX_CALLS, flush=True)
            elif "result" in event:
                result = event["result"]
                if len(seen) != MAX_CALLS or len(result["rows"]) != MAX_CALLS:
                    raise RuntimeError("Incomplete run")
                output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n",
                                  encoding="utf-8", newline="\n")
                print("Complete", len(seen), "new calls", attempts)
        if child.wait(timeout=20) or not output.is_file():
            raise SystemExit("Bridge failed")
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=20)


if __name__ == "__main__":
    try:
        main()
    except error.HTTPError as exc:
        sys.exit(f"Provider returned HTTP {exc.code}. No automatic retry.")
    except Exception as exc:
        sys.exit(f"Run interrupted: {type(exc).__name__}. Check the saved normalized rows.")
