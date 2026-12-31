"""Merge a completed, isolated pip --target install into the student's profile."""
import csv
import filecmp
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
                key = (Path(row[0]), algorithm)
                if digest and hashes.setdefault(key, digest) != digest:
                    raise ValueError("Package path conflict")


def replaced_files(current, incoming):
    """Keep other wheels' files, even in a shared namespace directory."""
    updates = {distribution(p) for p in incoming.glob("*.dist-info")}
    obsolete, retained = set(), set()
    for folder in current.glob("*.dist-info"):
        record = folder / "RECORD"
        if linked(folder) or linked(record):
            raise ValueError("Unexpected link in package metadata")
        replacing = distribution(folder) in updates
        if replacing:
            obsolete.add(folder.relative_to(current))
        if record.is_file():
            with record.open(encoding="utf-8", newline="") as stream:
                # RECORD is untrusted. Only use names for equality checks
                # against actual files in the tree, never for a filesystem op.
                for row in csv.reader(stream):
                    if row:
                        (obsolete if replacing else retained).add(Path(row[0]))
    return obsolete - retained


def merge(current, incoming):
    obsolete = replaced_files(current, incoming)

    def preserve(folder):
        for item in folder.iterdir():
            relative = item.relative_to(current)
            if relative in obsolete:
                continue
            dest = incoming / relative
            if linked(item) or linked(dest):
                raise ValueError("Unexpected link in package tree")
            if item.is_dir():
                preserve(item)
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


def publish(incoming, target):
    if incoming.parent != target.parent or not incoming.name.startswith(".wheel-"):
        raise ValueError("Expected a sibling staging directory")
    previous = incoming.with_name(incoming.name + ".previous")
    lock = target.with_name("." + target.name + ".lock")
    if any(linked(p) for p in (incoming, target, previous, lock)):
        raise ValueError("Unexpected link in the package profile")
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
        if target.exists():
            merge(target, incoming)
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
    publish(Path(sys.argv[1]), Path(sys.argv[2]))
