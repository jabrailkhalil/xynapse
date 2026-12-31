"""Exercise publication failures without corrupting real libraries or filling a disk."""
from pathlib import Path
import errno
import importlib.util
import tempfile
import unittest
from unittest.mock import patch


path = Path(__file__).parents[1] / "extension" / "publish_packages.py"
spec = importlib.util.spec_from_file_location("publish_packages", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PublishTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix="classroom-")
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.current = self.root / "profile"
        self.pending = self.root / ".wheel-abc123"
        self.current.mkdir()
        self.pending.mkdir()
        self.original = self.current / "original.py"
        self.original.write_bytes(b"value = 7\n")
        (self.pending / "extra.py").write_bytes(b"value = 9\n")

    def unchanged(self):
        self.assertEqual(list(self.current.iterdir()), [self.original])
        self.assertEqual(self.original.read_bytes(), b"value = 7\n")

    def installed(self, *names):
        (self.pending / "extra.py").unlink()
        info = self.current / "lesson-1.0.dist-info"
        info.mkdir()
        (info / "METADATA").write_bytes(b"Name: lesson\nVersion: 1.0\n")
        rows = [*names, info.name + "/METADATA", info.name + "/RECORD"]
        (info / "RECORD").write_text("".join(row + ",,\n" for row in rows), encoding="utf-8")
        return info

    def test_missing_record_never_removes_files(self):
        info = self.installed("original.py")
        (info / "RECORD").unlink()
        with self.assertRaisesRegex(ValueError, "XY_LIGHT_INCOMPLETE"):
            module.publish(self.pending, self.current, info.name)
        self.assertTrue(info.is_dir())
        self.assertTrue(self.original.is_file())

    def test_unrecorded_metadata_cancels_removal(self):
        info = self.installed("original.py")
        unlisted = info / "notes.txt"
        unlisted.write_bytes(b"do not lose")
        with self.assertRaisesRegex(ValueError, "XY_LIGHT_INCOMPLETE"):
            module.publish(self.pending, self.current, info.name)
        self.assertEqual(unlisted.read_bytes(), b"do not lose")
        self.assertTrue(self.original.is_file())

    def test_removal_cannot_discard_unowned_directory_or_escape_profile(self):
        protected = self.root / "student.py"
        protected.write_bytes(b"value = 12\n")
        unknown = self.current / "student" / "work.py"
        unknown.parent.mkdir()
        unknown.write_bytes(b"value = 42\n")
        info = self.installed("../student.py", "student", str(protected))
        module.publish(self.pending, self.current, info.name)
        self.assertFalse(info.exists())
        self.assertEqual(self.original.read_bytes(), b"value = 7\n")
        self.assertEqual(protected.read_bytes(), b"value = 12\n")
        self.assertEqual(unknown.read_bytes(), b"value = 42\n")

    def test_locked_removal_restores_original_profile(self):
        info = self.installed("original.py")
        rename = Path.rename

        def locked(path, dest):
            if path == self.pending:
                raise PermissionError("locked")
            return rename(path, dest)

        with patch.object(Path, "rename", locked), self.assertRaises(PermissionError):
            module.publish(self.pending, self.current, info.name)
        self.assertTrue((info / "RECORD").exists())
        self.assertEqual(self.original.read_bytes(), b"value = 7\n")
        self.assertFalse(any(self.root.glob("*.previous")))

    def test_pip_launcher_record_only_matches_profile_bin(self):
        info = self.installed("../../bin/student.exe")
        external = self.root / "bin" / "student.exe"
        internal = self.current / "bin" / "student.exe"
        for file in (internal, external):
            file.parent.mkdir()
            file.write_bytes(b"fixture")
        module.publish(self.pending, self.current, info.name)
        self.assertFalse(internal.exists())
        self.assertEqual(external.read_bytes(), b"fixture")

    def test_inactive_dependency_is_not_a_blocker(self):
        info = self.installed("original.py")
        other = self.current / "paint-1.0.dist-info"
        other.mkdir()
        (other / "RECORD").write_bytes(b"paint-1.0.dist-info/METADATA,,\n")
        (other / "METADATA").write_bytes(
            b"Name: paint\nVersion: 1.0\nRequires-Dist: lesson; python_version < '2'\n")
        module.publish(self.pending, self.current, info.name)
        self.assertTrue((other / "METADATA").exists())
        self.assertFalse(self.original.exists())

    def test_locked_switch_rolls_back(self):
        rename = Path.rename

        def lock_incoming(path, dest):
            if path == self.pending:
                raise PermissionError("locked")
            return rename(path, dest)

        with patch.object(Path, "rename", lock_incoming), self.assertRaises(PermissionError):
            module.publish(self.pending, self.current)
        self.unchanged()
        self.assertTrue((self.pending / "extra.py").is_file())
        self.assertFalse(any(self.root.glob("*.previous")))

    def test_out_of_space_before_switch(self):
        with patch.object(module.os, "link", side_effect=OSError(errno.ENOTSUP, "no links")), \
                patch.object(module.shutil, "copy2", side_effect=OSError(errno.ENOSPC, "disk full")), \
                self.assertRaises(OSError) as exc:
            module.publish(self.pending, self.current)
        self.assertEqual(exc.exception.errno, errno.ENOSPC)
        self.unchanged()

    def test_no_hard_links_and_matching_namespace_stub(self):
        (self.pending / self.original.name).write_bytes(self.original.read_bytes())
        (self.current / "keep.py").write_bytes(b"answer = 42")
        with patch.object(module.os, "link", side_effect=OSError(errno.ENOTSUP, "no links")):
            module.publish(self.pending, self.current)
        self.assertEqual((self.current / "keep.py").read_bytes(), b"answer = 42")
        self.assertEqual(self.original.read_bytes(), b"value = 7\n")
        self.assertFalse(self.pending.exists())

    def test_record_paths_never_direct_deletion(self):
        protected = self.root / "work.py"
        protected.write_bytes(b"pupil")
        info = self.current / "math-1.0.dist-info"
        info.mkdir()
        (info / "RECORD").write_text(f"../work.py,,\n{protected},,\n", encoding="utf-8")
        updated = self.pending / "math-2.0.dist-info"
        updated.mkdir()
        (updated / "RECORD").write_bytes(b"")
        module.publish(self.pending, self.current)
        self.assertEqual(protected.read_bytes(), b"pupil")
        self.assertFalse(info.exists())

    def test_new_version_replaces_obsolete_subdirectory_with_file(self):
        data = self.current / "lesson" / "data"
        data.mkdir(parents=True)
        (data / "test.csv").write_bytes(b"1,2")
        old = self.current / "lesson-1.0.dist-info"
        old.mkdir()
        (old / "RECORD").write_bytes(b"lesson/data/test.csv,,\n")
        updated = self.pending / "lesson-1.1.dist-info"
        updated.mkdir()
        (updated / "RECORD").write_bytes(b"lesson/data,,\n")
        (self.pending / "lesson").mkdir()
        (self.pending / "lesson" / "data").write_bytes(b"new")
        module.publish(self.pending, self.current)
        self.assertEqual(data.read_bytes(), b"new")
        self.assertFalse(old.exists())


if __name__ == "__main__":
    unittest.main()
