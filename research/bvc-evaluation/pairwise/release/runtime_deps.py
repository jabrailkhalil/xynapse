"""Verify locked crates, vendor into a fresh directory and inventory the Windows CLI."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import subprocess
import sys
import tarfile
import tomllib
import urllib.request

REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"
TARGET = "x86_64-pc-windows-gnu"
CLI = "rusty-xynapse-cli"
MAX_ARCHIVE = 32 << 20
MAX_CONTENT = 256 << 20


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write(path, text):
    with path.open("x", encoding="utf-8", newline="\n") as f:
        f.write(text)


def locked(runtime):
    packages = {}
    for p in tomllib.loads((runtime / "Cargo.lock").read_text("utf-8"))["package"]:
        name, version = p["name"], p["version"]
        if not (re.fullmatch(r"[a-zA-Z0-9_-]+", name)
                and re.fullmatch(r"\d+\.\d+\.\d+[-+.a-zA-Z0-9]*", version)):
            raise ValueError("Unexpected package identifier")
        key = (name, version)
        if key in packages:
            raise ValueError(f"Ambiguous source for {key}")
        if "source" in p:
            if p["source"] != REGISTRY or not re.fullmatch("[a-f0-9]{64}", p.get("checksum", "")):
                raise ValueError(f"Expected a checksummed crates.io source for {key}")
            packages[key] = p["checksum"]
        else:
            packages[key] = None
    return packages


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def archive(cache, key, digest, fetch):
    path = cache / ("-".join(key) + ".crate")
    if path.exists():
        with path.open("rb") as f:
            data = f.read(MAX_ARCHIVE + 1)
    else:
        if not fetch:
            raise FileNotFoundError(f"Missing {path.name} in cache. Downloads require --fetch.")
        # No proxy settings, redirects, Cargo tokens, cookies or netrc credentials.
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        url = f"https://static.crates.io/crates/{key[0]}/{path.name}"
        with client.open(url, timeout=60) as response:
            if response.status != 200:
                raise ValueError(f"Unexpected response for {path.name}")
            data = response.read(MAX_ARCHIVE + 1)
        if len(data) <= MAX_ARCHIVE and sha(data) == digest:
            with path.open("xb") as f:
                f.write(data)
    if len(data) > MAX_ARCHIVE or sha(data) != digest:
        raise ValueError(f"Wrong size or SHA-256 for {path.name}")
    return data


def unpack(vendor, key, digest, data):
    root = vendor / "-".join(key)
    root.mkdir()
    files, total = {}, 0
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for entry in tar:
            parts = entry.name.split("/")
            if parts[0] != root.name or not (entry.isfile() or entry.isdir()):
                raise ValueError(f"Wrong archive root or non-regular entry: {entry.name}")
            for part in parts:
                if (not part or part.endswith((" ", ".")) or PureWindowsPath(part).is_reserved()
                        or re.search(r'[<>:"/\\|?*\x00-\x1f]', part)):
                    raise ValueError(f"Unsafe archive component: {part!r}")
            if entry.isdir():
                continue
            relative = "/".join(parts[1:])
            if (not relative or relative.casefold() in seen
                    or relative.casefold() == ".cargo-checksum.json"):
                raise ValueError(f"Duplicate or reserved path: {relative}")
            seen.add(relative.casefold())
            total += entry.size
            if entry.size < 0 or total > MAX_CONTENT or len(files) >= 50000:
                raise ValueError(f"Extraction limit exceeded for {root.name}")
            path = root.joinpath(*parts[1:])
            if not path.resolve().is_relative_to(root):
                raise ValueError(f"Path outside package: {relative}")
            path.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(entry) as src, path.open("xb") as dst:
                content = src.read()
                dst.write(content)
            files[relative] = sha(content)
    manifest = tomllib.loads((root / "Cargo.toml").read_text("utf-8"))["package"]
    if (manifest["name"], manifest["version"]) != key:
        raise ValueError(f"Manifest mismatch for {root.name}")
    write(root / ".cargo-checksum.json", json.dumps({"files": files, "package": digest},
                                                   sort_keys=True) + "\n")


def tree(runtime, output, config, cargo, packages):
    exe = shutil.which(cargo)
    if not exe:
        raise FileNotFoundError("Pass --cargo with a path to the GNU toolchain's cargo")
    cargo = Path(exe).absolute()
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("CARGO", "RUSTC", "RUSTFLAGS", "RUSTDOC"))}
    env.update(CARGO_HOME=str(output / "cargo-home"), CARGO_TARGET_DIR=str(output / "target"),
               PATH=str(cargo.parent) + os.pathsep + env["PATH"])
    command = [str(cargo), "tree", "--offline", "--config", str(config), "--locked",
               "--manifest-path", str(runtime / "Cargo.toml"), "-p", CLI,
               "--target", TARGET, "--edges", "normal,build", "--prefix", "none",
               "--no-dedupe", "--format", "{p}", "--color", "never"]
    data = subprocess.run(command, cwd=output, env=env, check=True, stdout=subprocess.PIPE)
    selected = set()
    for line in data.stdout.decode("utf-8").splitlines():
        # Proc macros also carry a parenthesized suffix. Determine the source
        # from Cargo.lock instead of excluding all lines with parentheses.
        match = re.fullmatch(r"([\w-]+) v([\w.+-]+)(?: \(.+\))*", line)
        if not match or match.groups() not in packages:
            raise ValueError(f"Unrecognized cargo tree row: {line!r}")
        selected.add(match.groups())
    if not any(k[0] == CLI for k in selected) or not any(packages[k] for k in selected):
        raise ValueError("Incomplete cargo tree")
    write(output / "runtime-deps.txt", "".join(f"{n} v{v}\n" for n, v in sorted(selected)))
    return sorted(key for key in selected if packages[key]), len(selected)


NOTICE = re.compile(
    r"(?:licen[cs]es?|copyright|attributions?|copying|notices?|authors?|patents?|unlicense|"
    r"acknowledg[e]?ments?|credits)(?:[-_.].*)?", re.I)
# Also collect source notices, e.g. Oniguruma's BSD terms and winapi import libraries.
HEADER = re.compile(
    r"(?m)^(?:[ \t]*/\*[\s\S]*?\*/|(?:[ \t]*//[!/][^\n]*(?:\n|$))+"
    r"|(?:[ \t]*(?://(?![!/])|[#@;](?:[ \t]|$))[^\n]*(?:\n|$))+)")
MARK = re.compile(r"copyright\b|SPDX-License-Identifier|permission (?:is hereby|to use)|"
                  r"redistribution and use|licensed under|©", re.I)
FALLBACKS = {
    ("winapi-x86_64-pc-windows-gnu", "0.4.0"):
        (("winapi", "0.3.9"), ("LICENSE-MIT", "LICENSE-APACHE"),
         "Same winapi-rs upstream. See also the import library crate's source headers."),
    ("clipboard-win", "5.4.1"):
        (("error-code", "3.3.2"), ("LICENSE",),
         "Standard Boost Software License 1.0 text without personal attribution. "
         "Author information comes from clipboard-win's own manifest."),
}


# Include the upstream helper notices with their exceptions, not the scripts.
# These source archive extras are separate from the library's own terms.
ONIG_HELPERS = {"depcomp": 26, "missing": 25, "test-driver": 24, "config.sub": 25,
                "install-sh": 35, "INSTALL": 10}


def source_notices(path):
    if path.parent.name == "oniguruma" and path.name in ONIG_HELPERS:
        lines = path.read_text("utf-8").splitlines()[:ONIG_HELPERS[path.name]]
        yield "\n".join(line for line in lines if path.name == "INSTALL" or line.startswith("#"))
        return
    if path.name == "regversion.c":
        for line in path.read_text("utf-8").splitlines():
            if "Copyright (C)" in line:
                yield line.strip().rstrip(",").strip('"')
    if path.suffix == ".toml":
        notice = [line for line in path.read_text("utf-8").splitlines()
                  if line.startswith(("# Copyright", "# License & terms of use"))]
        if notice:
            yield "\n".join(notice)
        return
    if path.name.lower() in {"readme", "readme.md", "readme.txt", "readme.rst"}:
        for line in path.read_text("utf-8-sig").splitlines():
            if re.search(r"copyright\s+(?:[0-9]|\(c\)|©)", line, re.I):
                yield line.strip()
        return
    if path.suffix.lower() not in {
        ".rs", ".h", ".c", ".in", ".cpp", ".cc", ".hpp", ".inc", ".s", ".asm", ".pl",
        ".py"
    }:
        return
    raw = path.read_bytes()
    lowered = raw.lower()
    if not any(marker in lowered for marker in (b"copyright", b"permission ", b"licensed under",
                                               b"redistribution and use", b"spdx-license", b"\xc2\xa9")):
        return
    # Oniguruma's testc.c contains non-UTF-8 test data outside its ASCII notice.
    # Preserve undecodable bytes here and require strict UTF-8 for each chosen block.
    for block in HEADER.finditer(raw.decode("utf-8", "surrogateescape").replace("\r\n", "\n")):
        text = block.group().strip()
        if MARK.search(text):
            text.encode("utf-8")
            yield text


def notices(vendor, selected, packages):
    texts = {}

    def add(text):
        text = text.rstrip("\n")
        if not text or "\x00" in text:
            raise ValueError("Invalid notice text")
        return texts.setdefault(text, f"T{len(texts) + 1:04}")

    lines = [
        "Xynapse Windows runtime - third-party Rust dependency notices",
        f"{CLI} | {TARGET} | {len(selected)} external crates",
        "Cargo.lock and cargo tree with default features, normal and build edges.",
        "Includes build dependencies and proc macros even if absent from the binary.",
        "Excludes workspace crates, the Rust toolchain, system libraries and other VSIX components.",
        "Each entry gives its license declaration as published (including legacy slash syntax),",
        "manifest authors if present, archive SHA-256 and references to shared texts below.",
        "Paths are relative to the indicated crates.io package. Identical texts share an ID.",
        "Named license, notice and attribution files are supplemented by recognized source",
        "comments, including tests and build helper notices specific to those files.",
        "This inventory does not establish binary linkage or exhaustively classify",
        "embedded material. Two packages lack separate license files. Their substitutes are marked.",
    ]
    for key in selected:
        name, version = key
        root = vendor / "-".join(key)
        pkg = tomllib.loads((root / "Cargo.toml").read_text("utf-8"))["package"]
        lines.extend(["", f"{name} {version}", f"  License: {pkg['license']}",
                      f"  https://crates.io/crates/{name}/{version}", f"  SHA-256: {packages[key]}"])
        if pkg.get("authors"):
            lines.append("  Authors: " + ", ".join(pkg["authors"]))
        paths = sorted(json.loads((root / ".cargo-checksum.json").read_text("utf-8"))["files"])
        found = False
        headers = {}
        for rel in paths:
            path = root / rel
            if (NOTICE.fullmatch(path.name) or rel == pkg.get("license-file")
                    or "licenses" in rel.lower().split("/")[:-1]):
                ref = add(path.read_text("utf-8-sig"))
                lines.append(f"  {ref}  {rel}")
                found = True
            else:
                for text in source_notices(path):
                    headers.setdefault(add(text), []).append(rel)
        if not found:
            if key not in FALLBACKS:
                raise ValueError(f"No notice file for {key}")
            donor, names, note = FALLBACKS[key]
            if donor not in selected:
                raise ValueError(f"Missing license source for {key}")
            lines.append("  No separate license file in this archive. " + note)
            for filename in names:
                src = "-".join(donor) + "/" + filename
                lines.append(f"  {add((vendor / src).read_text('utf-8-sig'))}  Substitute from {src}")
        for ref, locations in headers.items():
            lines.append(f"  {ref}  Source notice ({len(locations)}), e.g. {locations[0]}")
    for text, ref in texts.items():
        lines.extend(["", "=" * 70, ref, "", text])
    result = "\n".join(lines) + "\n"
    if re.search(r"(?i)\b[a-z]:[\\/]|(?<![\w/])/(?:home|Users)/", result):
        raise ValueError("Possible local path in notice text")
    return result, len(texts)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--runtime", type=Path, default=Path("runtime"))
    parser.add_argument("--cargo", default="cargo")
    parser.add_argument("--cache", type=Path, required=True, help="directory of name-version.crate files")
    parser.add_argument("--output", type=Path, required=True, help="must not exist")
    parser.add_argument("--fetch", action="store_true", help="download missing locked public crates")
    args = parser.parse_args()
    runtime = args.runtime.resolve(strict=True)
    cache = args.cache.resolve()
    output = args.output.absolute()
    packages = locked(runtime)
    if args.fetch:
        cache.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True)
    output = output.resolve()
    vendor = output / "vendor"
    vendor.mkdir()
    count = 0
    for key, digest in sorted(packages.items()):
        if digest:
            unpack(vendor, key, digest, archive(cache, key, digest, args.fetch))
            count += 1
            if count % 50 == 0:
                print(f"Verified and unpacked {count} crates", flush=True)
    config = output / "vendored.toml"
    write(config, '[source.crates-io]\nreplace-with = "xynapse-local"\n'
          '[source.xynapse-local]\ndirectory = ' + json.dumps(vendor.as_posix(), ensure_ascii=False) + '\n')
    selected, total = tree(runtime, output, config, args.cargo, packages)
    report, unique = notices(vendor, selected, packages)
    write(output / "Runtime-ThirdParty.txt", report)
    print(f"{count} locked archives, {total} tree packages, {len(selected)} external, {unique} texts")
    print(f"Runtime-ThirdParty.txt SHA-256 {sha(report.encode())}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        sys.exit(f"runtime_deps: {error}")
