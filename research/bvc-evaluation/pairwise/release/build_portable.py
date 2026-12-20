"""Repack the pinned Windows portable shell with the candidate VSIX, offline."""
from __future__ import annotations

import argparse
import base64
import copy
import hashlib
import io
import json
import re
import shutil
import stat
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PureWindowsPath

PUBLISHED = "9823e7156ed6a10e000b9e7b972bee596fbf7f52e9d79a6cb630d7667b2200d3"
APP = "resources/app/"
ASSISTANT = APP + "extensions/xynapse-assistant/"
SHELL_VERSION = "1.108.0"
EXT_VERSIONS = ("1.1.2", "1.1.3", "1.1.4")
ELECTRON_LICENSE = APP + "LICENSE.electron.txt"
ELECTRON_SHA256 = "5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d"


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def check_paths(entries):
    """Reject paths that would escape or collide on Windows before extraction."""
    seen = set()
    for entry in entries:
        name = entry.filename
        parts = name.removesuffix("/").split("/")
        if (name != entry.orig_filename or any(c in name for c in '\\:*?"<>|')
                or any(ord(c) < 32 for c in name)
                or any(not part or part.endswith((" ", ".")) or PureWindowsPath(part).is_reserved()
                       for part in parts)
                or stat.S_ISLNK(entry.external_attr >> 16)
                or name.removesuffix("/").casefold() in seen):
            raise ValueError(f"Unsafe or duplicate ZIP entry {name!r}")
        seen.add(name.removesuffix("/").casefold())


def check_shell(shell):
    product = json.loads(shell.read(APP + "product.json"))
    if (product["applicationName"] != "xynapse" or product["version"] != SHELL_VERSION
            or product["builtInExtensions"] or not product["checksums"]):
        raise ValueError("Unexpected product or built-in extension metadata")
    if [name for name in shell.namelist() if name.startswith("data/")] != ["data/"]:
        raise ValueError("Missing portable marker or populated profile/cache")
    for name, expected in product["checksums"].items():
        with shell.open(APP + "out/" + name) as file:
            digest = hashlib.file_digest(file, "sha256").digest()
        if base64.b64encode(digest).decode().rstrip("=") != expected:
            raise ValueError("Invalid product checksum for " + name)


def electron_notice(shell, path):
    package = json.loads(shell.read(APP + "package.json"))
    if package["devDependencies"]["electron"] != "39.8.10":
        raise ValueError("Review the Electron license for this shell")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != ELECTRON_SHA256:
        raise ValueError("Expected the original Electron 39.8.10 LICENSE")
    # Use the annotated upstream tag time (UTC), independent of the checkout.
    member = zipfile.ZipInfo(ELECTRON_LICENSE, (2026, 5, 5, 18, 30, 42))
    member.create_system = 3
    member.external_attr = (stat.S_IFREG | 0o644) << 16
    return data, member


def open_member(source, original):
    return io.BytesIO(source) if isinstance(source, bytes) else source.open(original)


def sources(shell, candidate, electron_license=None):
    check_paths(candidate.infolist())
    check_shell(shell)
    identity = ET.fromstring(candidate.read("extension.vsixmanifest")).find(".//{*}Identity")
    package = json.loads(candidate.read("extension/package.json"))
    expected = {"Id": "xynapse-assistant", "Publisher": "xynapse",
                "TargetPlatform": "win32-x64", "Version": package["version"]}
    if identity is None or any(identity.get(key) != value for key, value in expected.items()):
        raise ValueError("Expected the Windows x64 Xynapse Assistant VSIX")
    if (package["name"] != expected["Id"] or package["publisher"] != expected["Publisher"]
            or package["version"] not in EXT_VERSIONS or package["main"] != "./out/extension.js"):
        raise ValueError("Incorrect Assistant manifest")
    for name in ("bin/xynapse.exe", "out/extension.js", "gui/index.html"):
        if not candidate.getinfo("extension/" + name).file_size:
            raise ValueError("Empty component " + name)

    # Replace the entire tree. A partial overlay would retain old hashed assets.
    result = {e.filename: (shell, e) for e in shell.infolist() if not e.filename.startswith(ASSISTANT)}
    if package["version"] == "1.1.4":
        if ELECTRON_LICENSE in result:
            raise ValueError("Unexpected existing Electron license in the pinned shell")
        path = electron_license or Path(__file__).with_name("notices") / "LICENSE.electron.txt"
        result[ELECTRON_LICENSE] = electron_notice(shell, path)
    elif electron_license is not None:
        raise ValueError("Only Assistant 1.1.4 supports a supplemental Electron license")
    for entry in candidate.infolist():
        if entry.filename.startswith("extension/") and entry.filename != "extension/":
            result[ASSISTANT + entry.filename.removeprefix("extension/")] = candidate, entry
    return result


def verify(archive, entries):
    with zipfile.ZipFile(archive) as built:
        check_paths(built.infolist())
        if set(built.namelist()) != entries.keys():
            raise ValueError("Portable archive has missing or extra entries")
        for name, (source, original) in entries.items():
            member = built.getinfo(name)
            if (member.external_attr, member.date_time) != (original.external_attr, original.date_time):
                raise ValueError("Changed file permissions or timestamp for " + name)
            with open_member(source, original) as before, built.open(member) as after:
                if hashlib.file_digest(before, "sha256").digest() != hashlib.file_digest(after, "sha256").digest():
                    raise ValueError("File mismatch for " + name)
        check_shell(built)
    count = sum(name.startswith(ASSISTANT) for name in entries)
    added = ELECTRON_LICENSE in entries
    extra = " plus the Electron license" if added else ""
    print(f"Verified {len(entries)-count-added} original shell entries and {count} VSIX entries{extra}")


def build(baseline, vsix, output, verify_only=False, *, electron_license=None):
    if checksum(baseline) != PUBLISHED:
        raise ValueError("Expected the exact published Xynapse 1.108.0 Windows portable ZIP")
    with zipfile.ZipFile(baseline) as shell, zipfile.ZipFile(vsix) as candidate:
        entries = sources(shell, candidate, electron_license)
        if verify_only:
            verify(output, entries)
            artifact = output
        else:
            match = re.fullmatch(r"xynapse-assistant-([0-9A-Za-z.-]+)-win32-x64", vsix.stem)
            version = json.loads(candidate.read("extension/package.json"))["version"]
            if not match or not match[1].startswith(version + "-bvc."):
                raise ValueError("Use the versioned candidate filename from build_vsix.py")
            output.mkdir(exist_ok=True, parents=True)
            artifact = output / f"Xynapse-portable-win32-x64-{SHELL_VERSION}-assistant-{match[1]}.zip"
            with tempfile.TemporaryDirectory(prefix="stage-", dir=output) as temp:
                stage = Path(temp) / artifact.name
                with zipfile.ZipFile(stage, "w") as built:
                    built.comment = shell.comment
                    for name, (source, original) in entries.items():
                        member = copy.copy(original)
                        member.filename = name
                        with open_member(source, original) as before, built.open(member, "w") as after:
                            shutil.copyfileobj(before, after, length=1024 * 1024)
                verify(stage, entries)
                stage.replace(artifact)
    print("VSIX SHA256", checksum(vsix))
    print(artifact, checksum(artifact))
    return artifact


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("output", type=Path, help="Output directory, or a ZIP path with --verify-only")
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--electron-license", type=Path,
                        help="Override the local source of the pinned 1.1.4 Electron license")
    args = parser.parse_args()
    build(args.baseline, args.candidate, args.output, args.verify_only, electron_license=args.electron_license)
