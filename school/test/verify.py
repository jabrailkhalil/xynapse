"""Verify every staged file in a fresh installed or extracted Light distribution."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re


def files(root):
    return {f.relative_to(root).as_posix(): f for f in root.rglob("*") if f.is_file()}


def checksum(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


def verify(ref, actual, portable):
    if actual == ref or not (actual / "XynapseLight.exe").is_file():
        raise ValueError(f"Expected a separate complete Xynapse Light distribution in {actual}")
    if portable:
        if not (actual / "data").is_dir() or any((actual / "data").iterdir()):
            raise ValueError("Portable requires a clean data directory")
    elif (actual / "data").exists():
        raise ValueError("An installation must not contain a portable profile")

    staged = files(ref)
    packaged = files(actual)
    extra = set(packaged) - set(staged)
    if not portable:
        extra = {name for name in extra if not re.fullmatch(r"unins\d{3}\.(?:exe|dat|msg)", name, re.I)}
    missing = set(staged) - set(packaged)
    if extra or missing:
        raise ValueError(f"Unexpected files: {extra}, missing files: {missing}")
    total = 0
    for name, file in staged.items():
        if checksum(file) != checksum(packaged[name]):
            raise ValueError(f"Changed file: {name}")
        if re.search(r"(^|/)(xynapse-assistant|\.env|\.xynapse|\.continue|\.git|__pycache__)(/|$)", name, re.I):
            raise ValueError(f"Unwanted entry: {name}")
        total += file.stat().st_size
    app = actual / "resources/app"
    product = json.loads((app / "product.json").read_text("utf-8"))
    if product["dataFolderName"] != ".xynapse-light" or product["enableTelemetry"] or "githubUpdate" in product:
        raise ValueError("Incorrect edition isolation")
    for item, wanted in product["checksums"].items():
        got = base64.b64encode(checksum(app / "out" / item)).decode().rstrip("=")
        if wanted != got:
            raise ValueError(f"Workbench integrity check failed for {item}")
    print(f"Verified {len(staged)} files, {total} bytes, {len(product['checksums'])} workbench checksums")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("distribution", type=Path)
    parser.add_argument("--portable", action="store_true")
    args = parser.parse_args()
    verify(Path(__file__).resolve().parents[2] / "tmp/light", args.distribution.resolve(), args.portable)
