"""Bundle the standalone KuMir distribution without registering it on the host."""
import hashlib
from pathlib import Path
import shutil
import tarfile
import re

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = ROOT / "tmp/kumir-origin-win/official-rc11"
LINUX = ROOT / "tmp/kumir-origin-linux"
WINDOWS_MANIFEST = "c29421ac76bf91d3c1cba09b44f749a2ee128caf085c2d6acd4562a4eefec691"
LINUX_BASE = "opt/xynapse-light/resources/app/school/kumir2/"


def verify_windows(root):
    files = []
    for p in root.rglob("*"):
        if p.is_symlink() or p.is_junction():
            raise ValueError(f"Unexpected link {p}")
        if p.is_file():
            files.append(p.relative_to(root).as_posix())
    manifest = hashlib.sha256()
    for name in sorted(files):
        with (root / name).open("rb") as f:
            checksum = hashlib.file_digest(f, "sha256").hexdigest()
        manifest.update(f"{checksum}  {name}\n".encode())
    if manifest.hexdigest() != WINDOWS_MANIFEST:
        raise ValueError(f"Expected the complete verified KuMir 2.1.0-rc11 tree in {root}")


def install_windows(stage):
    target = stage / "resources/app/school/kumir2"
    if not target.exists():
        verify_windows(WINDOWS)
        shutil.copytree(WINDOWS, target)
    verify_windows(target)
    notices = Path(__file__).parent / "vendor/kumir2"
    shutil.copytree(notices, target.with_name("kumir2-notices"), dirs_exist_ok=True)


def archive_digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def linux_dependencies():
    control = LINUX / "control.tar.gz"
    if archive_digest(control) != LINUX_CONTROL:
        raise ValueError("Unexpected KuMir dependency list")
    with tarfile.open(control, "r:gz") as tar:
        member, = [p for p in tar if p.name.removeprefix("./") == "control" and p.isfile()]
        lines = tar.extractfile(member).read().decode().splitlines()
    dependencies, = [line.removeprefix("Depends: ") for line in lines if line.startswith("Depends: ")]
    if not re.fullmatch(r"[a-zA-Z0-9-][a-zA-Z0-9.+:~()=|>, -]+", dependencies):
        raise ValueError("Invalid Debian dependencies")
    return dependencies


def linux_resources():
    payload = LINUX / "data.tar.gz"
    if archive_digest(payload) != LINUX_DATA:
        raise ValueError("Unexpected KuMir runtime for Linux")
    with tarfile.open(payload, "r:gz") as tar:
        required = {LINUX_BASE + "bin/kumir2-" + name for name in ("bc", "run", "classic", "teacher")}
        for info in tar:
            if info.isdir():
                continue
            name = info.name.removeprefix("./")
            if not info.isfile() or not name.startswith(LINUX_BASE) or ".." in name.split("/"):
                raise ValueError(f"Unexpected companion file {name}")
            required.discard(name)
            yield name, tar.extractfile(info).read(), 0o755 if info.mode & 0o111 else 0o644
        if required:
            raise ValueError(f"Incomplete companion {required}")


LINUX_CONTROL = "68161a361cd833a3aa98c0bb4b0ce3a118f98b1030689caa5273fb74fef21a5c"
LINUX_DATA = "b2148099fb7d24b3e69b7d312fa034a4a6aa56d44008689af99bb5d606ee20c8"
