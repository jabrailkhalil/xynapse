"""Offline checks for runtime_deps.py. Point --output at a successful run."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import tarfile
import tempfile
import tomllib
import unittest
from unittest.mock import patch

import runtime_deps as deps

output = runtime = None


class Offline(unittest.TestCase):
    key = ("demo", "1.2.3")

    def setUp(self):
        if output is None:
            self.skipTest("Run directly with --output pointing to a generated vendor tree")

    def test_bad_tar_entries(self):
        for entry, kind in [
            ("../escape", tarfile.REGTYPE), ("../../escape", tarfile.REGTYPE),
            ("C:/outside", tarfile.REGTYPE), ("a:stream", tarfile.REGTYPE),
            (r"..\escape", tarfile.REGTYPE), ("con.txt", tarfile.REGTYPE),
            ("link", tarfile.SYMTYPE), ("hardlink", tarfile.LNKTYPE),
            ("pipe", tarfile.FIFOTYPE), ("FILE", tarfile.REGTYPE),
            (".cargo-checksum.json", tarfile.REGTYPE),
        ]:
            with self.subTest(entry=entry), tempfile.TemporaryDirectory(dir=output) as temp:
                data = BytesIO()
                with tarfile.open(fileobj=data, mode="w:gz") as tar:
                    tar.addfile(tarfile.TarInfo("demo-1.2.3/file"))
                    info = tarfile.TarInfo("demo-1.2.3/" + entry)
                    info.type, info.linkname = kind, "../escape"
                    tar.addfile(info)
                blob = data.getvalue()
                with self.assertRaises(ValueError):
                    deps.unpack(Path(temp).resolve(), self.key, deps.sha(blob), blob)

    @patch("urllib.request.build_opener")
    def test_cache(self, opener):
        with tempfile.TemporaryDirectory(dir=output) as temp:
            path = Path(temp) / "demo-1.2.3.crate"
            digest = deps.sha(b"valid")
            with self.assertRaises(FileNotFoundError):
                deps.archive(path.parent, self.key, digest, False)
            path.write_bytes(b"corrupt")
            for fetch in [False, True]:
                with self.assertRaises(ValueError):
                    deps.archive(path.parent, self.key, digest, fetch)
            opener.assert_not_called()
            self.assertEqual(path.read_bytes(), b"corrupt")
        with tempfile.TemporaryDirectory(dir=output) as temp:
            cache = Path(temp)
            response = BytesIO(b"valid")
            response.status = 200
            opener.return_value.open.return_value = response
            self.assertEqual(deps.archive(cache, self.key, digest, True), b"valid")
            opener.return_value.open.assert_called_once_with(
                "https://static.crates.io/crates/demo/demo-1.2.3.crate", timeout=60)
            self.assertEqual(deps.archive(cache, self.key, digest, False), b"valid")

    def test_inventory(self):
        graph = set((output / "runtime-deps.txt").read_text("utf-8").splitlines())
        entries = tomllib.loads((runtime / "Cargo.lock").read_text("utf-8"))["package"]
        found = set()
        report = (output / "Runtime-ThirdParty.txt").read_text("utf-8")
        self.assertNotIn(str(output), report)
        titles = re.split(r"(?m)^={70}\n(T\d+)\n\n", report)
        bodies = dict(zip(titles[1::2], (s.rstrip("\n") for s in titles[2::2])))
        self.assertEqual(set(bodies), set(re.findall(r"(?m)^  (T\d+)  ", titles[0])))
        self.assertEqual(len(bodies), len(set(bodies.values())))
        for p in entries:
            n, v = p["name"], p["version"]
            if "source" not in p:
                continue
            folder = output / "vendor" / f"{n}-{v}"
            info = json.loads((folder / ".cargo-checksum.json").read_text("utf-8"))
            self.assertEqual(info["package"], p["checksum"])
            if f"{n} v{v}" not in graph:
                continue
            found.add((n, v))
            entry = titles[0].split(f"\n{n} {v}\n")[1].split("\n\n")[0]
            pkg = tomllib.loads((folder / "Cargo.toml").read_text("utf-8"))["package"]
            self.assertIn("  License: " + pkg["license"] + "\n", entry)
            for path, digest in info["files"].items():
                if not re.match(r"^(?:licen[sc]e|copying|unlicense|copyright|authors|notice)",
                                Path(path).name, re.I):
                    continue
                raw = (folder / path).read_bytes()
                self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
                ref = re.search(r"(?m)^  (T\d+)  " + re.escape(path) + "$", entry)
                self.assertIsNotNone(ref, path)
                self.assertEqual(bodies[ref[1]], raw.decode("utf-8-sig").replace("\r\n", "\n").rstrip("\n"))
        self.assertEqual(len(found), titles[0].count("  License: "))
        self.assertEqual(titles[0].count("No separate license file"), 2)
        self.assertIn("Substitute from winapi-0.3.9/LICENSE-MIT", report)
        self.assertIn("Substitute from winapi-0.3.9/LICENSE-APACHE", report)
        self.assertIn("Substitute from error-code-3.3.2/LICENSE", report)
        self.assertIn("Copyright © 2016-2018 winapi-rs developers", report)
        self.assertIn("Copyright 2017, Twitter Inc.", report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--runtime", type=Path, default=Path("runtime"))
    args = parser.parse_args()
    output, runtime = args.output.resolve(strict=True), args.runtime
    unittest.main(argv=[__file__], verbosity=2)
