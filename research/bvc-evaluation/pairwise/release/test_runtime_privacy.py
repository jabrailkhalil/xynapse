"""Synthetic packaging checks. No executable is launched."""
import hashlib
from pathlib import Path, PurePosixPath, PureWindowsPath
import struct
import tempfile
import unittest

from build_vsix import check_runtime


def fixture():
    b = bytearray(512)
    b[:2] = b"MZ"
    struct.pack_into("<I", b, 60, 128)
    b[128:134] = b"PE\0\0\x64\x86"
    b[152:154] = b"\x0b\x02"
    return b


class PrivacyTests(unittest.TestCase):
    def validate(self, data):
        with tempfile.TemporaryDirectory() as work:
            exe = Path(work) / "fixture.bin"
            exe.write_bytes(data)
            return check_runtime(exe)

    def test_hash_without_source_paths(self):
        blob = fixture() + b"/vendor/mylib/src/parse.rs"
        self.assertEqual(self.validate(blob), hashlib.sha256(blob).hexdigest())

    def test_encoded_and_literal_profile_paths(self):
        project = PureWindowsPath("F:/", "Users", "Builder", "work", "crate")
        for suffix in (b"_head_C__Users_Builder_work_package_lib",
                       str(project).encode(),
                       project.as_posix().encode(),
                       str(Path.home()).encode("utf-16le")):
            with self.subTest(length=len(suffix)), self.assertRaisesRegex(ValueError, "directory|profile"):
                self.validate(fixture() + suffix)

    def test_foreign_skill_root(self):
        for path in (PurePosixPath("/", "home", "example", ".claw", "skills"),
                     PurePosixPath("/", "Users", "guest", ".codex", "commands"),
                     PureWindowsPath("D:/", "Users", "Guest", "xynapse", "project")):
            for encoding in ("utf-8", "utf-16le"):
                with self.subTest(path=path, encoding=encoding), self.assertRaisesRegex(ValueError, "profile"):
                    self.validate(fixture() + str(path).encode(encoding))

    def test_no_coff_symbols_or_stray_pointer(self):
        for pointer, size in ((516, 1), (516, 0), (0, 1)):
            data = fixture()
            struct.pack_into("<II", data, 140, pointer, size)
            with self.assertRaisesRegex(ValueError, "COFF"):
                self.validate(data)

    def test_truncation(self):
        for size in (0, 38, 63, 130, 134, 150, 153):
            with self.assertRaises(ValueError):
                self.validate(fixture()[:size])


if __name__ == "__main__":
    unittest.main()
