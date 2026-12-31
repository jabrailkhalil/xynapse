"""Publish one staged change in a student's Light profile without importing it."""
import base64
import csv
import filecmp
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys


def linked(path):
    return path.is_symlink() or getattr(path, "is_junction", lambda: False)()


def distribution(folder):
    # Wheel metadata escapes dashes in distribution names. Versions can use
    # underscores as well, so split on the final dash before .dist-info.
    name = folder.name.removesuffix(".dist-info").rsplit("-", 1)[0]
    return re.sub(r"[-_.]+", "-", name).lower()


def record_path(value):
    # pip --target moves its scripts into a local bin/ folder but can leave
    # ../../bin/tool in RECORD. Map only that shape, never resolve paths.
    key = Path(value)
    parts = key.parts
    if (len(parts) >= 3 and parts[-2] == "bin"
            and all(part == ".." for part in parts[:-2])):
        return Path("bin", parts[-1])
    return key


def check_incoming(incoming):
    """Two resolved dependencies may already have overwritten one another."""
    hashes = {}
    for folder in incoming.glob("*.dist-info"):
        record = folder / "RECORD"
        if linked(folder) or linked(record):
            raise ValueError("Unexpected link in package metadata")
        with record.open(encoding="utf-8", newline="") as stream:
            for row in csv.reader(stream):
                if len(row) < 2 or not row[1]:
                    continue
                algorithm, _, digest = row[1].partition("=")
                key = (record_path(row[0]), algorithm)
                if digest and hashes.setdefault(key, digest) != digest:
                    raise ValueError("Package path conflict")


def check_dependents(folder, changes):
    """Keep required libraries available, including version-pinned ones."""
    from email.parser import BytesHeaderParser

    metadata = folder / "METADATA"
    if linked(metadata) or not metadata.is_file():
        raise ValueError("XY_LIGHT_INCOMPLETE")
    with metadata.open("rb") as stream:
        requires = BytesHeaderParser().parse(stream).get_all("Requires-Dist", [])
    if not requires:
        return
    try:
        from packaging.requirements import Requirement
    except ImportError:
        # The embedded Windows Python ships pip, not a separate packaging.
        from pip._vendor.packaging.requirements import Requirement
    for raw in requires:
        try:
            req = Requirement(raw)
            key = re.sub(r"[-_.]+", "-", req.name).lower()
            if key not in changes:
                continue
            if req.marker and not req.marker.evaluate():
                continue
            version = changes[key]
            if version and req.specifier.contains(version, prereleases=True):
                continue
        except (ValueError, KeyError) as exc:
            raise ValueError("XY_LIGHT_INCOMPLETE") from exc
        raise ValueError("XY_LIGHT_REQUIRED_BY:" + distribution(folder))


def replaced_files(current, incoming, remove=None):
    """Keep other wheels' files, even in a shared namespace directory."""
    folders = list(current.glob("*.dist-info"))
    updates = {distribution(p): p.stem.rsplit("-", 1)[1] for p in incoming.glob("*.dist-info")}
    if remove is not None:
        # The picker may have stayed open while another window installed an
        # update. Never remove a different version, or guess between copies.
        selected = distribution(Path(remove))
        if [p.name for p in folders if distribution(p) == selected] != [remove]:
            raise ValueError("XY_LIGHT_CHANGED")
        updates[selected] = None
    changed = {distribution(p): updates[distribution(p)] for p in folders if distribution(p) in updates}
    obsolete, retained, metadata = {}, set(), set()
    for folder in folders:
        record = folder / "RECORD"
        if linked(folder) or linked(record) or not record.is_file():
            raise ValueError("XY_LIGHT_INCOMPLETE")
        replacing = distribution(folder) in updates
        if replacing:
            metadata.add(folder.relative_to(current))
        elif changed:
            check_dependents(folder, changed)
        with record.open(encoding="utf-8", newline="") as stream:
            # RECORD is untrusted. Only compare its entries to files enumerated
            # in this profile, never use a row as the path of a filesystem op.
            for row in csv.reader(stream):
                if not row:
                    continue
                relative = record_path(row[0])
                if replacing:
                    obsolete[relative] = row[1] if len(row) > 1 else ""
                else:
                    retained.add(relative)
        if remove and replacing and (record.relative_to(current) not in obsolete
                or folder.relative_to(current) / "METADATA" not in obsolete):
            raise ValueError("XY_LIGHT_INCOMPLETE")
    return {p: digest for p, digest in obsolete.items() if p not in retained}, metadata


def merge(current, incoming, remove=None):
    obsolete, metadata = replaced_files(current, incoming, remove)

    def preserve(folder):
        for item in folder.iterdir():
            relative = item.relative_to(current)
            dest = incoming / relative
            if linked(item) or linked(dest):
                raise ValueError("Unexpected link in package tree")
            if not remove and relative in metadata:
                continue
            if item.is_dir():
                preserve(item)
            elif remove and Path(relative.parts[0]) in metadata and relative not in obsolete:
                # A damaged RECORD cannot authorize deleting an entire metadata
                # directory or leave a stale distribution visible to the picker.
                raise ValueError("XY_LIGHT_INCOMPLETE")
            elif relative in obsolete:
                if remove and obsolete[relative]:
                    algorithm, _, digest = obsolete[relative].partition("=")
                    if algorithm not in ("sha256", "sha384", "sha512"):
                        raise ValueError("XY_LIGHT_INCOMPLETE")
                    with item.open("rb") as stream:
                        content = hashlib.file_digest(stream, algorithm).digest()
                    if base64.urlsafe_b64encode(content).rstrip(b"=").decode() != digest:
                        raise ValueError("XY_LIGHT_INCOMPLETE")
            elif not dest.exists():
                # An upgrade can replace an obsolete directory with a file.
                # Recreate a parent only if it still owns a retained file.
                dest.parent.mkdir(parents=True, exist_ok=True)
                try:
                    os.link(item, dest)
                except OSError:
                    shutil.copy2(item, dest)  # USB drives may not support links.
            elif not dest.is_file() or not filecmp.cmp(item, dest, shallow=False):
                # Another distribution owns this path. Shared __init__.py
                # stubs are fine if they are byte-for-byte identical.
                raise ValueError("Package path conflict")

    preserve(current)


def publish(incoming, target, remove=None):
    if incoming.parent != target.parent or not incoming.name.startswith(".wheel-"):
        raise ValueError("Expected a sibling staging directory")
    previous = incoming.with_name(incoming.name + ".previous")
    lock = target.with_name("." + target.name + ".lock")
    if any(linked(p) for p in (incoming, target, previous, lock)):
        raise ValueError("Unexpected link in the package profile")
    if remove is not None and any(incoming.iterdir()):
        raise ValueError("Expected empty staging directory for removal")
    check_incoming(incoming)
    with lock.open("a+b") as handle:
        # A second IDE window may be installing into this profile as well.
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX)
        if previous.exists():
            raise FileExistsError(previous)
        if remove is not None and not target.is_dir():
            raise ValueError("XY_LIGHT_CHANGED")
        if target.exists():
            merge(target, incoming, remove)
            target.rename(previous)
        try:
            incoming.rename(target)
        except OSError:
            if previous.exists() and not target.exists():
                previous.rename(target)
            raise
        if previous.exists():
            # A loaded binary can keep a file open until Python exits.
            # Only the backup created by this invocation is ours to remove.
            shutil.rmtree(previous, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) == 3:
        publish(Path(sys.argv[1]), Path(sys.argv[2]))
    elif len(sys.argv) == 5 and sys.argv[3] == "--remove":
        publish(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[4])
    else:
        raise ValueError("Invalid package operation")
