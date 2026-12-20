"""Rehearse the BVC dialog from a reviewed local Windows VSIX, fully offline."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import zipfile

HERE = Path(__file__).resolve().parent
GUI = (
    "assets/index.js", "assets/index.css", "assets/XCircleIcon.js",
    "fonts/Inter/InterDisplay-Light.woff2",
    "fonts/JetBrainsMono/JetBrainsMono-Light.woff2",
)
# Audited esbuild ranges. Reject a changed ABI instead of guessing new minified names.
PARTS = {
    "input": (
        b"function uZa(", b"async function d_u(",
        "7068fc330e128ea04ba26f4682bd0b0b161909d11b70161dc11a1936cddaab5f"),
    "adapter": (
        b"function Bka(", b"async function*Qka(",
        "6371ed18a31285ecd5a775b614d307d6947077dcd0d42c632ea6976204176aa4"),
    "command": (
        b'{name:"bvc",description:"BVC planning.', b"});function uQn(",
        "a12f92404e26c41b402ccccb666cb23c63e833d7f1b0336f700fd3ea264b13b0"),
}


def extract(vsix, sha, scratch):
    with vsix.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != sha.lower():
            raise ValueError("Unexpected VSIX SHA-256")
        stream.seek(0)
        with zipfile.ZipFile(stream) as z:
            if len(z.namelist()) != len(set(z.namelist())):
                raise ValueError("Duplicate VSIX members")
            package = json.loads(z.read("extension/package.json"))
            if package["name"] != "xynapse-assistant":
                raise ValueError("Unexpected extension")
            code = z.read("extension/out/extension.js")
            parts = {}
            for name, (start, end, pin) in PARTS.items():
                if code.count(start) != 1:
                    raise ValueError("Review core marker for " + name)
                left = code.index(start)
                fragment = code[left:code.index(end, left)]
                if hashlib.sha256(fragment).hexdigest() != pin:
                    raise ValueError("Review changed core fragment " + name)
                parts[name] = fragment.decode()
            scratch.mkdir(parents=True)
            (scratch / "core.json").write_text(json.dumps(parts), encoding="utf-8")
            for member in GUI:
                (scratch / Path(member).name).write_bytes(z.read("extension/gui/" + member))
            print("Verified", package["version"], sha.lower(), flush=True)
            return package["version"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vsix", type=Path, required=True)
    parser.add_argument("--sha256", required=True, help="Trusted digest from the release build")
    parser.add_argument("--scratch", type=Path, required=True, help="New test directory")
    parser.add_argument("--playwright", type=Path, required=True,
                        help="Directory containing node_modules/playwright and engine")
    args = parser.parse_args()
    node = shutil.which("node")
    if not node:
        raise SystemExit("Node is required")
    scratch, pw = args.scratch.resolve(), args.playwright.resolve()
    if not (pw / "node_modules/playwright/package.json").is_file() or not (pw / "engine").is_dir():
        raise SystemExit("Preinstalled Playwright and its engine are required")
    version = extract(args.vsix, args.sha256, scratch)
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432",
        "OS", "PATHEXT", "PROCESSOR_ARCHITECTURE", "COMSPEC", "SYSTEMDRIVE"}}
    for key in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR"):
        env[key] = str(scratch)
    env.update(PLAYWRIGHT_BROWSERS_PATH=str(pw / "engine"), PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1",
               PATH=os.path.dirname(node) + os.pathsep + os.defpath)
    subprocess.run([node, str(HERE / "check.mjs"), str(pw), version, args.sha256.lower()],
                   env=env, cwd=scratch, check=True)


if __name__ == "__main__":
    main()
