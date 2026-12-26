"""Restore only the pinned Windows SQLite binding needed by VS Code source tests."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile

BASELINE = "dbd3dd96a8c27b7f09e6459a51bee21b5ab0bfeb69c4011e102693041a3021dd"
BINDING = "5e1d1275e126c3fc584bcf5752fbf747bff89454bfcf8bc76c982b24e7815057"
MEMBER = "extension/out/build/Release/node_sqlite3.node"


def prepare(baseline, folder):
    root = folder.resolve(strict=True)
    if root != folder.absolute() or root.name != "sqlite3" or root.parent.name != "node_modules":
        raise ValueError("Expected an installed node_modules/sqlite3 directory without redirection")
    package = json.loads((root / "package.json").read_text(encoding="utf-8"))
    if package.get("name") != "sqlite3" or package.get("version") != "6.0.1":
        raise ValueError("Expected sqlite3@6.0.1")
    with baseline.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != BASELINE:
            raise ValueError("Unexpected VSIX baseline")
        source.seek(0)
        with zipfile.ZipFile(source) as bundle:
            data = bundle.read(MEMBER)
    if hashlib.sha256(data).hexdigest() != BINDING:
        raise ValueError("Unexpected native binding")
    dest = root / "build" / "Release" / "node_sqlite3.node"
    if dest.resolve() != dest or dest.is_symlink():
        raise ValueError("Refusing redirected destination")
    if dest.exists():
        if dest.read_bytes() != data:
            raise ValueError("Existing native binding differs. Refusing to overwrite")
        print("Verified existing SQLite binding", BINDING)
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("xb") as target:
        target.write(data)
    if dest.read_bytes() != data:
        raise ValueError("SQLite binding readback failed")
    print("Restored SQLite binding", BINDING)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--baseline", type=Path, required=True, help="Pinned 1.0.1 VSIX")
    parser.add_argument("--sqlite-dir", type=Path, required=True, help="Disposable core/node_modules/sqlite3")
    args = parser.parse_args()
    try:
        prepare(args.baseline, args.sqlite_dir)
    except (OSError, ValueError, zipfile.BadZipFile, KeyError) as error:
        sys.exit(f"prepare_sqlite: {error}")
