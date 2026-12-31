"""Verify every staged file in a fresh installed or extracted Light distribution."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from light_modules import EXTENSIONS, HEADERS, LOCALES, keep_file


def files(root):
    return {f.relative_to(root).as_posix(): f for f in root.rglob("*") if f.is_file()}


def checksum(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


def verify(ref, actual, portable):
    if portable and actual.is_file():
        with ZipFile(actual) as archive:
            names = archive.namelist()
            if names.count("data/") != 1 or len(names) != len(set(names)):
                raise ValueError("Portable ZIP requires a single data/ entry and unique file names")
            staged = files(ref)
            if set(names) != set(staged) | {"data/"}:
                raise ValueError("Portable ZIP contents differ from the staging tree")
            for name, file in staged.items():
                with archive.open(name) as stream:
                    if hashlib.file_digest(stream, "sha256").digest() != checksum(file):
                        raise ValueError(f"Changed file: {name}")
            verify_product(ref, staged)
        return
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
    for name, file in staged.items():
        if checksum(file) != checksum(packaged[name]):
            raise ValueError(f"Changed file: {name}")
    verify_product(actual, staged)


def verify_russian(app):
    source = Path(__file__).resolve().parents[1]
    resources = json.loads((source / "ru-extensions.json").read_text("utf-8"))["extensions"]
    resources = {k: v for k, v in resources.items() if k.split(".", 1)[-1] in EXTENSIONS}
    catalog = json.loads((app / "out/nls.messages.json").read_text("utf-8"))
    for index, value in json.loads((source / "ru-core.json").read_text("utf-8")).items():
        if catalog[int(index)] != value:
            raise ValueError(f"Incorrect workbench label at {index}")
    for path in (app / "extensions").glob("*/package.nls.json"):
        manifest = json.loads(path.with_name("package.json").read_text("utf-8"))
        key = manifest["publisher"] + "." + manifest["name"]
        if key not in resources:
            continue
        pack = resources.pop(key)
        original = json.loads(path.read_text("utf-8"))
        translated = json.loads(path.with_name("package.nls.ru.json").read_text("utf-8"))
        if original.keys() != translated.keys() or not all(translated.values()):
            raise ValueError(f"Missing Russian labels for {key}")
        if pack.get("bundle"):
            runtime = json.loads(path.with_name("bundle.l10n.ru.json").read_text("utf-8"))
            if runtime["contents"]["bundle"] != pack["bundle"]:
                raise ValueError(f"Incorrect Russian bundle for {key}")
    if resources:
        raise ValueError(f"Missing Russian packages: {sorted(resources)}")
    if not (app / "school/Localization-LICENSE.md").is_file():
        raise ValueError("Missing localization license")


def verify_product(actual, staged):
    total = 0
    for name, file in staged.items():
        if not keep_file(name) or re.search(r"(^|/)(xynapse-assistant|\.env|\.xynapse|\.continue|\.git|__pycache__)(/|$)", name, re.I):
            raise ValueError(f"Unwanted entry: {name}")
        total += file.stat().st_size
    app = actual / "resources/app"
    enabled = {p.parent.name for p in (app / "extensions").glob("*/package.json")}
    if enabled != EXTENSIONS:
        raise ValueError(f"Unexpected school modules: {enabled ^ EXTENSIONS}")
    if {p.name for p in (actual / "locales").glob("*.pak")} != LOCALES:
        raise ValueError("Missing or unexpected Electron locales")
    for header in HEADERS:
        if not (app / "school/cpp/include" / header).is_file():
            raise ValueError(f"Missing classroom header: {header}")
    for license_name in ("Tk-LICENSE.txt", "Tcl-LICENSE.txt", "pip-LICENSE.txt"):
        if not (app / "school/python" / license_name).is_file():
            raise ValueError(f"Missing runtime license: {license_name}")
    with ZipFile(app / "school/python/shell.zip") as archive:
        if archive.read("sitecustomize.py") != Path(__file__).resolve().parents[1].joinpath("shell_paths.py").read_bytes():
            raise ValueError("Unexpected classroom shell startup hook")
    from kumir_distribution import verify_windows
    verify_windows(app / 'school/kumir2')
    verify_russian(app)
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
    verify(Path(__file__).resolve().parents[2] / "tmp/next", args.distribution.resolve(), args.portable)
