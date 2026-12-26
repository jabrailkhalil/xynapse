"""Package the rebuilt webview, extension bundle and native Windows runtime.

Prerequisites: this release's sources, rebuilt webview and VS Code bundles,
the native xynapse.exe, and the pinned public
Windows 1.0.1 VSIX for unchanged support files and binary dependencies.
The packaging step runs VSCE without publishing, downloading or installing.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

BASE = Path(__file__).resolve().parents[4]
CONTINUE = BASE / "plugins/continue-main"
EXT = CONTINUE / "extensions/vscode"
DIST = CONTINUE / "gui/dist"
PUBLISHED = "dbd3dd96a8c27b7f09e6459a51bee21b5ab0bfeb69c4011e102693041a3021dd"
FILES = [
    "config_schema.json", "xynapse-config.yaml", "package.nls.json", "README.md", "out/extension.js",
    "prompt-file-language-configuration.json", "media/prompt.tmLanguage.json",
    "NOTICE", "licenses/Continue-Apache-2.0.txt", "licenses/Runtime-MIT.txt",
    "licenses/Xynapse-MIT.txt", "licenses/BVC-NOTICE.txt",
]
NOTICES = {
    "NOTICE": BASE / "NOTICE",
    "licenses/Xynapse-MIT.txt": BASE / "LICENSE",
    "licenses/BVC-NOTICE.txt": CONTINUE / "packages/bvc/NOTICE",
    "licenses/Continue-Apache-2.0.txt": CONTINUE / "LICENSE",
    "licenses/Runtime-MIT.txt": BASE / "runtime/LICENSE",
}
RUNTIME = "bin/xynapse.exe"


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def check_runtime(runtime):
    """Reject other targets and release builds that embed local source paths."""
    data = runtime.read_bytes()
    offset = int.from_bytes(data[60:64], "little")
    if offset < 64 or data[:2] != b"MZ" or data[offset:offset+6] != b"PE\0\0\x64\x86":
        raise ValueError("The runtime must be a Windows x64 executable")
    if len(data) < offset + 26 or data[offset + 24:offset + 26] != b"\x0b\x02":
        raise ValueError("Expected a complete PE32+ header")
    # GNU import-library identifiers can encode the working directory with
    # punctuation replaced by underscores, outside all mapped PE sections.
    pointer, symbols = struct.unpack_from("<II", data, offset + 12)
    if pointer or symbols:
        raise ValueError("Runtime retains a COFF symbol table. Rebuild with release strip=symbols.")
    lower = data.lower()
    for path in (BASE, Path.home()):
        literal = str(path)
        forms = {literal, literal.replace("\\", "/"), literal.replace("/", "\\"),
                 re.sub(r"[^a-zA-Z0-9]", "_", literal)}
        for form in forms:
            if len(form) >= 5 and any(form.encode(enc).lower() in lower for enc in ("utf-8", "utf-16le")):
                raise ValueError("Runtime contains a private build directory")
    for marker in (rb"[a-z]:[\\/]users[\\/][^\\/\x00]+[\\/]", rb"[a-z]__users_[a-z0-9._-]+_",
                   rb"/(?:home|users)/[^/\x00]+/\.(?:claw|codex|xynapse|agents|omc)/(?:skills|commands)"):
        if re.search(marker, lower) or re.search(marker, lower.replace(b"\x00", b"")):
            raise ValueError("Runtime contains an absolute or encoded user profile path")
    return hashlib.sha256(data).hexdigest()


def build(baseline, output, runtime, *, runtime_notices=None, assistant_notices=None, preflight=False):
    inventory = {}
    if preflight:
        if runtime_notices or assistant_notices:
            raise ValueError("The inventory preflight does not take extra documents")
    else:
        for name, file, heading in [
            ("Runtime-ThirdParty.txt", runtime_notices, "Xynapse Windows runtime"),
            ("Assistant-ThirdParty.txt", assistant_notices, "Xynapse Assistant"),
        ]:
            if not file:
                raise ValueError("Supply both notice files for distribution (see README.md)")
            data = file.read_bytes()
            if not data.decode("utf-8").startswith(heading):
                raise ValueError(f"Unexpected notice file: {name}")
            for local in (BASE, Path.home()):
                if local.as_posix().lower() in data.decode("utf-8").replace(chr(92), "/").lower():
                    raise ValueError("Local path in notice inventory")
            inventory["licenses/" + name] = data
    if checksum(baseline) != PUBLISHED:
        raise ValueError("This build requires the exact published Assistant 1.0.1 VSIX")
    if not (DIST / "index.html").is_file() or not (EXT / "out/extension.js").is_file():
        raise ValueError("Build the GUI and extension first")
    for file, origin in NOTICES.items():
        if (EXT / file).read_text(encoding="utf-8").strip() != origin.read_text(encoding="utf-8").strip():
            raise ValueError(f"Stale packaged notice: {file}")
    runtime_hash = check_runtime(runtime)
    source = json.loads((EXT / "package.json").read_bytes())
    version = source["version"]
    if version != "1.1.5" or source["name"] != "xynapse-assistant" or source.get("preview"):
        raise ValueError("Unexpected extension version")
    sdk = json.loads((CONTINUE / "packages/bvc/package.json").read_bytes())["version"]
    if sdk != "0.2.0":
        raise ValueError("Expected the stable BVC 0.2.0 SDK")
    output.mkdir(exist_ok=True, parents=True)
    artifact = (output / f"xynapse-assistant-{version}-win32-x64.vsix").resolve()
    with tempfile.TemporaryDirectory(prefix="stage-", dir=output) as temp, zipfile.ZipFile(baseline) as z:
        stage = Path(temp).resolve()
        if hashlib.sha256(z.read("extension/" + RUNTIME)).hexdigest() == runtime_hash:
            raise ValueError("Expected a freshly built runtime distinct from the baseline")
        inherited = {}
        for member in z.infolist():
            if not member.filename.startswith("extension/") or member.is_dir():
                continue
            path = PurePosixPath(member.filename).relative_to("extension")
            if path.parts[:4] == ("bin", "napi-v6", "win32", "arm64"):
                continue
            if path.parts[0] == "gui" and path.parts[1] != "textmate-syntaxes":
                continue
            if str(path) in ("package.json", RUNTIME) or str(path) in FILES:
                continue
            dest = (stage / path).resolve()
            if not dest.is_relative_to(stage):
                raise ValueError("Invalid archive path")
            dest.parent.mkdir(parents=True, exist_ok=True)
            data = z.read(member)
            inherited[str(path)] = hashlib.sha256(data).hexdigest()
            dest.write_bytes(data)
        for file in FILES:
            (stage / file).parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(EXT / file, stage / file)
        for name, content in inventory.items():
            (stage / name).write_bytes(content)
        (stage / RUNTIME).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(runtime, stage / RUNTIME)
        shutil.copytree(DIST, stage / "gui", dirs_exist_ok=True)
        # Compilation has already happened in the source tree. No lifecycle
        # scripts should run against the staging directory.
        source.pop("scripts", None)
        (stage / "package.json").write_text(json.dumps(source, indent=2) + "\n", encoding="utf-8")
        (stage / ".vscodeignore").write_text("gui/**/*.map\n**/.env\n.vscodeignore\n!out/node_modules/**\n", encoding="utf-8")
        target = stage / "build" / "candidate.vsix"
        target.parent.mkdir()
        subprocess.run(["node", str(EXT / "node_modules/@vscode/vsce/vsce"),
                        "package", "--target", "win32-x64", "--no-dependencies",
                        "--out", str(target)], cwd=stage, check=True)
        with zipfile.ZipFile(target) as built:
            if len(set(built.namelist())) != len(built.namelist()) or built.testzip():
                raise ValueError("Invalid packaged archive")
            if "extension/bin/napi-v6/win32/x64/onnxruntime_binding.node" not in built.namelist():
                raise ValueError("Missing x64 ONNX bindings")
            if any(name.startswith("extension/bin/napi-v6/win32/arm64/") for name in built.namelist()):
                raise ValueError("Incorrect ONNX target")
            manifest = json.loads(built.read("extension/package.json"))
            for group, key in [("languages", "configuration"), ("grammars", "path")]:
                for item in manifest["contributes"][group]:
                    if key in item:
                        linked = "extension/" + item[key].removeprefix("./")
                        json.loads(built.read(linked))
            if "extension/gui/favicon.png" not in built.namelist():
                raise ValueError("Missing webview icon")
            for name, content in inventory.items():
                if built.read("extension/" + name) != content:
                    raise ValueError("Missing or stale notice inventory")
            for path, digest in inherited.items():
                if hashlib.sha256(built.read("extension/" + path)).hexdigest() != digest:
                    raise ValueError("Inherited file changed: " + path)
            if hashlib.sha256(built.read("extension/" + RUNTIME)).hexdigest() != runtime_hash:
                raise ValueError("Stale native executable")
            for path in FILES:
                if built.read("extension/" + path) != (EXT / path).read_bytes():
                    raise ValueError("Stale JS bundle or configuration")
            for path in DIST.rglob("*"):
                if path.is_file() and path.suffix != ".map":
                    if built.read("extension/gui/" + path.relative_to(DIST).as_posix()) != path.read_bytes():
                        raise ValueError("Stale webview")
            if b"Microsoft.VisualStudio.Code.PreRelease" in built.read("extension.vsixmanifest"):
                raise ValueError("Unexpected pre-release marker")
            if manifest != source:
                raise ValueError("VSIX manifest differs from the release metadata")
            code = built.read("extension/out/extension.js")
            for marker in (b"bvc-pairwise-v1", b"comparisonCap", b"normalizeProposalHeadings"):
                if marker not in code:
                    raise ValueError("Missing BVC support in extension JS")
            if not any(b"Known limit" in built.read(key) and b"Fix shifted plan headings" in built.read(key)
                       for key in built.namelist() if key.startswith("extension/gui/") and key.endswith(".js")):
                raise ValueError("Missing BVC controls in webview assets")
        target.replace(artifact)
        if preflight:
            print("Preflight only. Generate the two third-party inventories before distribution.")
        print("Verified inherited files", len(inherited))
        print("Runtime SHA256", runtime_hash)
        print(artifact.name, checksum(artifact))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--runtime", required=True, type=Path)
    parser.add_argument("--preflight", action="store_true", help="Build an intermediate VSIX for dependency inspection")
    parser.add_argument("--runtime-notices", type=Path)
    parser.add_argument("--assistant-notices", type=Path)
    args = parser.parse_args()
    build(args.baseline, args.output, args.runtime, runtime_notices=args.runtime_notices,
          assistant_notices=args.assistant_notices, preflight=args.preflight)
