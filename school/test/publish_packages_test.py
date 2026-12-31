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
