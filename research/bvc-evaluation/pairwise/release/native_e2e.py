"""Black-box, offline CLI streaming tests. Only synthetic read_file calls are allowed."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import threading
import zipfile
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FOLDER = "fixture-folder"
OPENAI = "openai/gpt-4.1-mini"
YANDEX = f"yandex/gpt://{FOLDER}/deepseek-v4-flash/latest"
ANTHROPIC = "anthropic/claude-sonnet-4-6"
FILES = ("alpha.txt", "beta.txt")
CONTENTS = ("FIRST_READ_ONLY_859", "SECOND_READ_ONLY_619")
IDS = ("call_A", "call_B")
RESULT = "Завершено ✓"
INTRO = "Читаю два файла."
AVOID = "hidden-reasoning-marker"
ROUTES = {"openai": "/openai/v1/chat/completions", "yandex": "/yandex/v1/chat/completions",
          "anthropic": "/anthropic/v1/messages"}
REJECTED = {"eof", "empty-args", "empty-group", "bad-json", "nonobject", "duplicate-id",
            "missing-stop", "missing-block-stop", "fallback-bad", "conflicting-finish"}


@dataclass(frozen=True)
class Case:
    provider: str
    scenario: str
    raw_model: bool = False
    isolated_key: bool = False

    @property
    def name(self):
        return "-".join((self.provider, self.scenario)) + ("-bare" if self.raw_model else "") + (
            "-single-key" if self.isolated_key else "")

    @property
    def model(self):
        if self.scenario == "ambiguous-qwen":
            return "qwen-plus"
        if self.scenario == "ambiguous-kimi":
            return "kimi-k2.5"
        name = {"openai": OPENAI, "yandex": YANDEX, "anthropic": ANTHROPIC}[self.provider]
        return name.split("/", 1)[1] if self.raw_model else name

    @property
    def wire_model(self):
        return self.model.removeprefix(self.provider + "/")

    @property
    def anthropic(self):
        return self.provider == "anthropic"


CASES = [
    Case("openai", "parallel"), Case("yandex", "parallel"), Case("anthropic", "parallel"),
    Case("anthropic", "parallel", isolated_key=True),
    Case("openai", "parallel", raw_model=True), Case("anthropic", "parallel", raw_model=True),
    Case("yandex", "parallel", raw_model=True),
    Case("openai", "ambiguous-qwen"), Case("openai", "ambiguous-kimi"),
    *(Case(provider, "missing-key") for provider in ROUTES),
    *(Case(provider, "missing-key", raw_model=True) for provider in ROUTES),
    *(Case(provider, "text-length") for provider in ROUTES),
    *(Case(provider, f"redirect-{code}") for provider in ROUTES for code in (301, 302, 303, 307, 308)),
    Case("openai", "compact-length"), Case("openai", "plain-length"),
    *(Case("openai", name) for name in ("bad-json", "nonobject", "duplicate-id", "length", "eof",
                                        "empty-args", "empty-group", "conflicting-finish",
                                        "fallback", "fallback-bad", "fallback-length", "text-eof")),
    *(Case("anthropic", name) for name in ("length", "missing-stop", "missing-block-stop",
                                           "bad-json", "empty-group", "empty-args")),
]


def check(value, error):
    if not value:
        raise AssertionError(error)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def event(name, **data):
    return f"event: {name}\ndata: {encoded(dict(type=name, **data))}\n\n"


def anthropic_frames(case, final):
    mode = case.scenario
    message = dict(id="msg_fixture", type="message", role="assistant", model=case.wire_model,
                   content=[], usage={"input_tokens": 9, "output_tokens": 1})
    yield event("message_start", message=message)
    yield event("content_block_start", index=0, content_block={"type": "text", "text": ""})
    yield event("content_block_delta", index=0, delta={"type": "text_delta", "text": RESULT if final else INTRO})
    yield event("content_block_stop", index=0)
    if not final and mode not in ("text-length", "empty-group"):
        for i in (0, 1):
            # One complete object on start, one assembled from genuine JSON deltas.
            block = dict(type="tool_use", id=IDS[i], name="read_file", input={"path": FILES[i]} if not i else {})
            yield event("content_block_start", index=i+1, content_block=block)
            if i:
                pieces = ('{"pa', 'th":"beta.txt"', "" if mode == "bad-json" else "}")
                for piece in (("",) if mode == "empty-args" else pieces):
                    yield event("content_block_delta", index=2, delta={"type": "input_json_delta", "partial_json": piece})
            if not (i and mode == "missing-block-stop"):
                yield event("content_block_stop", index=i+1)
    reason = "end_turn" if final else ("max_tokens" if mode in ("length", "text-length") else "tool_use")
    yield event("message_delta", delta={"stop_reason": reason, "stop_sequence": None}, usage={"output_tokens": 4})
    if mode != "missing-stop":
        yield event("message_stop")


def tool(i, args, start=False):
    function = {"arguments": args}
    if start:
        function["name"] = "read_file"
        return dict(index=i, id=IDS[i], type="function", function=function)
    return dict(index=i, function=function)


def openai_frames(case, final):
    mode = case.scenario

    def chunk(delta, reason=None):
        choice = dict(index=0, delta=delta, finish_reason=reason)
        body = dict(id="chatcmpl-fixture", object="chat.completion.chunk", model=case.wire_model, choices=[choice])
        return "data: " + encoded(body) + "\n\n"

    if not final and mode.startswith("fallback"):
        yield "data: [DONE]\n\n"
        return
    yield chunk({"role": "assistant", "content": ""})
    if mode in ("text-length", "compact-length", "plain-length"):
        yield chunk({"content": INTRO})
        yield chunk({}, "length")
    elif mode == "empty-group":
        yield chunk({"content": INTRO})
        yield chunk({}, "tool_calls")
    elif final or mode == "text-eof":
        yield chunk({"content": RESULT})
        if mode == "text-eof":
            return
        yield chunk({}, "stop")
    else:
        yield chunk({"reasoning_content": AVOID})
        yield chunk({"content": INTRO})
        second = tool(1, "", True)
        if mode == "duplicate-id":
            second["id"] = IDS[0]
        yield chunk({"tool_calls": [second, tool(0, '{"path":"al', True)]})
        fragments = {"bad-json": '{"path":', "nonobject": '["beta.txt"]', "empty-args": ""}
        args = fragments.get(mode, '{"path":"beta.txt"}')
        yield chunk({"tool_calls": [tool(1, args[:8]), tool(0, 'pha.txt"}')]})
        if args[8:]:
            yield chunk({"tool_calls": [tool(1, args[8:])]})
        if mode == "eof":
            return
        yield chunk({}, "length" if mode == "length" else "tool_calls")
        if mode == "conflicting-finish":
            yield chunk({}, "length")
    yield 'data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":4}}\n\n'
    yield "data: [DONE]\n\n"


def fallback(case):
    if case.scenario == "fallback-length":
        return dict(id="chatcmpl-partial", object="chat.completion", model=case.wire_model,
                    choices=[dict(index=0, message=dict(role="assistant", content=INTRO), finish_reason="length")])
    calls = [tool(i, encoded({"path": path}), True) for i, path in enumerate(FILES)]
    for call in calls:
        call.pop("index")
    if case.scenario == "fallback-bad":
        calls[1]["function"]["arguments"] = "["
    message = dict(role="assistant", content=INTRO, tool_calls=calls)
    return dict(id="chatcmpl-fallback", object="chat.completion", model=case.wire_model,
                choices=[dict(index=0, message=message, finish_reason="tool_calls")])


def verify_history(case, messages):
    if case.anthropic:
        reply, output = messages[-2:]
        check(reply["role"] == "assistant" and output["role"] == "user", "Incorrect Anthropic tool roles")
        blocks = reply["content"]
        check(any(b.get("text") == INTRO for b in blocks), "Lost assistant text")
        calls = [(b["id"], b["name"], b["input"]) for b in blocks if b["type"] == "tool_use"]
        results = [(b["tool_use_id"], b["content"]) for b in output["content"] if b["type"] == "tool_result"]
    else:
        reply = messages[-3]
        check(reply["role"] == "assistant" and reply["content"] == INTRO, "Lost assistant text")
        if case.provider == "yandex":
            check(reply.get("reasoning_content") == AVOID, "Missing Yandex reasoning history")
        else:
            check("reasoning_content" not in reply, "Unexpected OpenAI reasoning history")
        calls = [(b["id"], b["function"]["name"], json.loads(b["function"]["arguments"]))
                 for b in reply["tool_calls"]]
        results = [(b["tool_call_id"], b["content"]) for b in messages[-2:] if b["role"] == "tool"]
    check(calls == [(IDS[i], "read_file", {"path": FILES[i]}) for i in (0, 1)], "Wrong argument owner")
    check([key for key, _ in results] == list(IDS), "Missing or misordered tool results")
    for i, (_, output) in enumerate(results):
        check(CONTENTS[i] in str(output) and CONTENTS[1-i] not in str(output), "Wrong file returned to tool")

def handler(case, observed, failures):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            failures.append("Unrequested GET after provider redirect")
            self.send_error(404)

        def do_POST(self):
            try:
                self.reply()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # A rejected SSE frame can close the socket before the remaining bytes arrive.
                pass
            except Exception as exc:
                failures.append(str(exc))
                self.send_error(400, "Fixture contract violation")

        def reply(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            observed.append({"path": self.path, "model": body.get("model"), "stream": body.get("stream")})
            check(self.path == ROUTES[case.provider], "Wrong provider endpoint")
            check(body["model"] == case.wire_model, "Wrong model on the wire")
            key = "test-only-" + case.provider
            check(self.headers.get("x-api-key") == (key if case.anthropic else None), "Wrong API key header")
            check(self.headers.get("authorization") == (None if case.anthropic else "Bearer " + key),
                  "Wrong bearer credentials")
            check(self.headers.get("OpenAI-Project") == (FOLDER if case.provider == "yandex" else None),
                  "Wrong Yandex project")
            if case.scenario.startswith("redirect-"):
                check(len(observed) == 1, "Retried provider redirect")
                payload = b'{"error":{"message":"private-redirect-marker"}}'
                self.send_response(int(case.scenario.split("-")[1]))
                self.send_header("Location", "/must-not-follow")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("request-id", "private-redirect-marker")
                self.end_headers()
                self.wfile.write(payload)
                return
            tools = [t.get("function", t)["name"] for t in body["tools"]]
            check(tools == ["read_file"], "Unexpected tool set")
            falling_back = case.scenario.startswith("fallback")
            turn = len(observed)
            final = turn == (3 if falling_back else 2)
            check(turn <= (3 if falling_back else 2), "Unexpected additional request")
            if final:
                check(case.scenario not in REJECTED, "Rejected tools reached the next request")
                verify_history(case, body["messages"])
            if falling_back and turn == 2:
                check(not body.get("stream"), "Expected non-streaming fallback")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(encoded(fallback(case)).encode())
                return
            check(body.get("stream") is True, "Expected streaming request")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            for frame in (anthropic_frames if case.anthropic else openai_frames)(case, final):
                data = frame.encode()
                # Split the first multibyte character as well as an SSE field boundary.
                split = next((i + 1 for i, b in enumerate(data) if b >= 128), 13)
                for part in (data[:4], data[4:split], data[split:]):
                    self.wfile.write(part)
                    self.wfile.flush()
    return Handler


def environment(root, port, case):
    env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "COMSPEC", "SYSTEMDRIVE") if k in os.environ}
    if "SYSTEMROOT" in env:
        env["PATH"] = str(Path(env["SYSTEMROOT"]) / "System32")
    for folder, keys in [("home", "HOME USERPROFILE"), ("home/.xynapse", "XYNAPSE_CONFIG_HOME CLAW_CONFIG_HOME"),
                         ("appdata", "APPDATA XDG_CONFIG_HOME"), ("local", "LOCALAPPDATA XDG_CACHE_HOME"),
                         ("temp", "TEMP TMP TMPDIR")]:
        directory = root / folder
        directory.mkdir(parents=True, exist_ok=True)
        for key in keys.split():
            env[key] = str(directory)
    env.update(DO_NOT_TRACK="1", NO_COLOR="1", GIT_CONFIG_NOSYSTEM="1", NO_PROXY="127.0.0.1,localhost",
               GIT_CEILING_DIRECTORIES=str(root), RUST_BACKTRACE="0")
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        env[key] = "http://127.0.0.1:1"
    for provider in (*ROUTES, "xai", "dashscope"):
        prefix = provider.upper()
        env[prefix + "_BASE_URL"] = f"http://127.0.0.1:{port}/{provider}" + ("" if provider == "anthropic" else "/v1")
        if case.scenario == "missing-key" and provider == case.provider:
            continue
        if not case.isolated_key or provider == case.provider:
            env[prefix + "_API_KEY"] = "test-only-" + provider
    env["YANDEX_FOLDER_ID"] = FOLDER
    return env


def run_case(exe, scratch, case):
    root = scratch / case.name
    work = root / "work"
    work.mkdir(parents=True)
    for name, value in zip(FILES, CONTENTS):
        (work / name).write_text(value, encoding="utf-8")
    requests, failures = [], []
    report = {"case": case.name, "requests": requests}
    try:
        with ThreadingHTTPServer(("127.0.0.1", 0), handler(case, requests, failures)) as server:
            thread = threading.Thread(target=lambda: server.serve_forever(0.02), daemon=True)
            thread.start()
            try:
                output = ["--output-format", "json"] if case.scenario != "plain-length" else []
                if case.scenario in ("compact-length", "plain-length"):
                    output.append("--compact")
                proc = subprocess.run(
                    [str(exe), "--model", case.model, "--permission-mode", "read-only", "--allowedTools",
                     "read_file", *output, "prompt", "Read alpha.txt and beta.txt."],
                    cwd=work, env=environment(root, server.server_port, case),
                    stdin=subprocess.DEVNULL, capture_output=True, timeout=25,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            finally:
                server.shutdown()
                thread.join()
        report["exit"] = proc.returncode
        for name, value in (("stdout", proc.stdout), ("stderr", proc.stderr)):
            check(b"test-only-" not in value, "CLI exposed fixture credentials")
            check(AVOID.encode() not in value, "Private reasoning leaked to user output")
            (root / (name + ".log")).write_bytes(value)
        check(not failures, ", ".join(failures))
        incomplete = case.scenario.endswith("-length") or (case.scenario == "length" and not case.anthropic)
        rejected = case.scenario in REJECTED or (case.scenario == "length" and case.anthropic)
        expected = 1 + int(case.scenario.startswith("fallback")) + int(
            not incomplete and not rejected and case.scenario != "text-eof")
        if case.scenario == "missing-key" or case.scenario.startswith("ambiguous-"):
            expected = 0
        if case.scenario.startswith("redirect-"):
            expected = 1
        check(len(requests) == expected, f"Expected {expected} requests")
        check(all((work / name).read_text(encoding="utf-8") == value for name, value in zip(FILES, CONTENTS)),
              "Modified fixture file")
        if case.scenario.startswith("redirect-"):
            check(proc.returncode != 0, "CLI accepted a redirect as a model response")
            diagnostic = (proc.stdout + proc.stderr).lower()
            check(b"private-redirect-marker" not in diagnostic and b"must-not-follow" not in diagnostic,
                  "Forwarded provider redirect details")
            check(b"redirect" in diagnostic, "Expected explicit endpoint guidance")
        elif case.scenario.startswith("ambiguous-"):
            check(proc.returncode != 0 and b"invalid_model_syntax" in proc.stdout + proc.stderr,
                  "Ambiguous model was accepted")
        elif case.scenario == "missing-key":
            check(proc.returncode != 0, "CLI silently switched provider")
            check(b"credential" in (proc.stdout + proc.stderr).lower(), "Expected an explicit credentials error")
        elif incomplete:
            check(proc.returncode == 0, "Lost partial answer")
            if case.scenario == "plain-length":
                check(INTRO.encode() in proc.stdout and b"incomplete model response (length)" in proc.stderr.lower(),
                      "Missing partial answer warning")
            else:
                answer = json.loads(proc.stdout)
                check(answer["message"] == INTRO, "Lost partial text")
                check(answer.get("incomplete_reason") == ("max_tokens" if case.anthropic else "length"),
                      "Missing incomplete response marker")
                check(not answer.get("tool_uses") and not answer.get("tool_results"), "Executed truncated tools")
        elif rejected:
            check(proc.returncode != 0, "CLI accepted invalid tool group")
            if case.anthropic and case.scenario == "length":
                check(b"max_tokens" in proc.stdout + proc.stderr, "Missing max_tokens failure reason")
            check(not any(value.encode() in proc.stdout + proc.stderr for value in CONTENTS), "Unexpected read result")
        else:
            check(proc.returncode == 0, "CLI rejected valid completion")
            answer = json.loads(proc.stdout)
            check(answer["message"] == RESULT, "Lost final text")
            check("incomplete_reason" not in answer, "Unexpected partial response marker")
            if case.scenario == "text-eof":
                check(not answer["tool_uses"] and not answer["tool_results"], "Unexpected tools")
            else:
                check([item["id"] for item in answer["tool_uses"]] == list(IDS), "Missing calls in CLI output")
                check([item["tool_use_id"] for item in answer["tool_results"]] == list(IDS),
                      "Missing results in CLI output")
                check(all(not item["is_error"] and CONTENTS[i] in item["output"]
                          for i, item in enumerate(answer["tool_results"])), "Incorrect read_file result")
                usage = answer["usage"]
                if not case.scenario.startswith("fallback"):
                    check(usage["input_tokens"] == 18 and usage["output_tokens"] == 8,
                          f"Wrong cumulative usage {usage}")
        report["ok"] = True
    except Exception as exc:
        report.update(ok=False, error=str(exc))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--exe", type=Path)
    source.add_argument("--vsix", type=Path)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--case", action="append", choices=[case.name for case in CASES])
    args = parser.parse_args()
    args.scratch.mkdir(parents=True, exist_ok=True)
    scratch = Path(tempfile.mkdtemp(prefix="run-", dir=args.scratch)).resolve()
    print(scratch, flush=True)
    if args.vsix:
        exe = scratch / "xynapse.exe"
        with zipfile.ZipFile(args.vsix) as archive:
            members = [item for item in archive.infolist() if item.filename == "extension/bin/xynapse.exe"]
            check(len(members) == 1, "Expected exactly one packaged native executable")
            with archive.open(members[0]) as source, exe.open("xb") as target:
                shutil.copyfileobj(source, target)
    else:
        exe = args.exe.resolve(strict=True)
    with exe.open("rb") as file:
        sha = hashlib.file_digest(file, "sha256").hexdigest()
    results = []
    for case in CASES:
        if not args.case or case.name in args.case:
            result = run_case(exe, scratch, case)
            results.append(result)
            print("PASS" if result["ok"] else "FAIL", case.name, result.get("error", ""), flush=True)
            (scratch / "results.json").write_text(json.dumps({"sha256": sha, "results": results}, indent=2),
                                                  encoding="utf-8")
    passed = sum(result["ok"] for result in results)
    print(f"{passed}/{len(results)} passed | SHA256 {sha}")
    return int(passed != len(results))


if __name__ == "__main__":
    raise SystemExit(main())
