"""Build a Linux x86_64 Debian package from the clean Light application tree.

Release archives are treated as data. No post-install scripts, compiler, host
Python packages or privileged shell are required to assemble the .deb.
"""
import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import tarfile
import tempfile
import urllib.request
import zipfile
from itertools import chain
from kumir_distribution import linux_dependencies, linux_resources

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
TMP = ROOT / "tmp/linux-light"
ELECTRON = "45.8.2"
CODIUM = "1.143.17232"
ENGINE = f"electron-v{ELECTRON}-linux-x64.zip"
MODULES = f"VSCodium-linux-x64-{CODIUM}.tar.gz"
# The optional offline source contains these exact, already verified inputs.
# Never reuse a previous runtime after changing either upstream version.
OFFLINE_RUNTIME = ("45.8.2", "1.143.17232", "5de9c1399cd61ec2636a3539881575c8d7cbe19137b383d707fa44cc1ac1fcd5")
PINS = {
    ENGINE: (f"https://github.com/electron/electron/releases/download/v{ELECTRON}/{ENGINE}",
             "fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3"),
    MODULES: (f"https://github.com/VSCodium/vscodium/releases/download/{CODIUM}/{MODULES}",
              "ca1895aa040bd91a09c709d79eac7862d8c1aa0237fdc25b503deeb8bcd87efd"),
}
# The distribution's own JS bindings travel with each Node-API library.
# Module aliases retain the names imported by the pinned Xynapse workbench.
PORTS = {
    "@vscode/spdlog": "@vscode/spdlog",
    "mkdirp": "@vscode/spdlog/node_modules/mkdirp",
    "@vscode/sqlite3": "@vscode/sqlite3",
    "@parcel/watcher": "@vscode/watcher",
    "node-pty": "node-pty",
    "native-is-elevated": "native-is-elevated",
    "@vscodium/native-keymap": "native-keymap",
    "@vscode/native-watchdog": "native-watchdog",
    "@vscodium/policy-watcher": "@vscode/policy-watcher",
    "kerberos": "kerberos",
}
SKIP = tuple(PORTS.values()) + (
    "@esbuild/win32-x64", "@vscode/windows-ca-certs", "@vscode/windows-mutex",
    "@vscode/windows-process-tree", "@vscode/windows-registry", "windows-foreground-love",
)
LIBS = (
    "libc6 (>= 2.36)", "libstdc++6", "libasound2t64 | libasound2",
    "libatk-bridge2.0-0t64 | libatk-bridge2.0-0", "libatk1.0-0t64 | libatk1.0-0",
    "libatspi2.0-0t64 | libatspi2.0-0", "libcairo2", "libcups2t64 | libcups2",
    "libdbus-1-3", "libdrm2", "libexpat1", "libgbm1", "libglib2.0-0t64 | libglib2.0-0",
    "libgtk-3-0t64 | libgtk-3-0", "libkrb5-3", "libgssapi-krb5-2", "libnspr4", "libnss3",
    "libpango-1.0-0", "libsecret-1-0", "libx11-6", "libxcb1", "libxcomposite1",
    "libxdamage1", "libxext6", "libxfixes3", "libxkbcommon0", "libxkbfile1",
    "libxrandr2", "libxss1", "libxtst6", "xdg-utils", "ca-certificates",
    "fonts-dejavu-core", "python3 (>= 3.11)", "python3-pip", "python3-tk",
    "g++", "clang-format",
)
APP = "opt/xynapse-light/"
ROOT_APP = APP + "resources/app/"
DESKTOP = """[Desktop Entry]
Name=Xynapse Light
Comment=Write and run programs
Comment[ru]=Писать и запускать программы
Exec=/usr/bin/xynapse-light %F
Icon=xynapse-light
Type=Application
Terminal=false
StartupNotify=true
StartupWMClass=Xynapse Light
Categories=Development;Education;IDE;
Keywords=Python;JavaScript;TypeScript;HTML;SQL;C++;
"""
LAUNCH = """#!/bin/sh
unset ELECTRON_RUN_AS_NODE
# Set the editor language only. Student processes keep the system locale.
for arg in "$@"; do
    case "$arg" in
        --locale|--locale=*) exec /opt/xynapse-light/xynapse-light "$@" ;;
        --) break ;;
    esac
done
exec /opt/xynapse-light/xynapse-light --locale=ru "$@"
"""


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch(cache, name):
    url, expected = PINS[name]
    file = cache / name
    if not file.exists():
        part = file.with_suffix(file.suffix + ".part")
        with urllib.request.urlopen(url, timeout=100) as download, part.open("wb") as target:
            shutil.copyfileobj(download, target, 1024 * 1024)
        if digest(part) != expected:
            raise ValueError(f"Incorrect SHA-256 for {part.name}")
        part.replace(file)
    if digest(file) != expected:
        raise ValueError(f"Incorrect SHA-256 for {file.name}")
    return file


def safe(name):
    if (str(PurePosixPath(name)) != name or name.startswith("/") or "\\" in name
            or ".." in name.split("/") or ":" in name or "\x00" in name):
        raise ValueError(f"Unsafe archive member {name!r}")
    return name


def native_files(archive):
    """Read the selected packages only, including their unpacked ELF files."""
    prefix = "resources/app/node_modules.asar"
    asar = None
    unpacked = {}
    with tarfile.open(archive, "r|gz") as source:
        for entry in source:
            if not entry.isfile():
                continue
            name = entry.name.removeprefix("./")
            if name == prefix:
                asar = source.extractfile(entry).read()
            elif name.startswith(prefix + ".unpacked/"):
                key = safe(name[len(prefix + ".unpacked/"):])
                if key.startswith(tuple(p + "/" for p in PORTS) + ("@vscode/ripgrep-universal/",)):
                    unpacked[key] = source.extractfile(entry).read()
    if not asar:
        raise ValueError("Missing native library manifest")
    data_start = 8 + struct.unpack_from("<I", asar, 4)[0]
    size = struct.unpack_from("<I", asar, 12)[0]
    header = json.loads(asar[16:16 + size])

    def items(path, spec):
        if "files" in spec:
            for name, child in spec["files"].items():
                yield from items(safe(path + "/" + name), child)
        else:
            if spec.get("unpacked"):
                content = unpacked[path]
            else:
                start = data_start + int(spec["offset"])
                content = asar[start:start + spec["size"]]
            if len(content) != spec["size"]:
                raise ValueError(f"Incomplete ASAR entry {path}")
            yield path, content

    for source, target in PORTS.items():
        spec = header
        for part in source.split("/"):
            spec = spec["files"][part]
        license_found = False
        has_binding = False
        for name, content in items(source, spec):
            tail = name[len(source) + 1:]
            if any(part in tail.split("/") for part in ("obj.target", "scripts", "azure-pipelines", "tst")):
                continue
            if tail in ("install.js", "checksum.txt", "mise.toml"):
                continue
            if tail.endswith(".node"):
                if not content.startswith(b"\x7fELF\x02\x01") or b"napi_register_module_v1" not in content:
                    raise ValueError(f"Expected a Linux x64 Node-API module at {name}")
                has_binding = True
            if tail.upper().startswith("LICENSE"):
                license_found = True
            yield target + "/" + tail, content
        if not license_found or (source != "mkdirp" and not has_binding):
            raise ValueError(f"Missing license or binary in {source}")
    rg = unpacked["@vscode/ripgrep-universal/bin/linux-x64/rg"]
    if not rg.startswith(b"\x7fELF\x02\x01"):
        raise ValueError("Missing Linux search tool")
    yield "@vscode/ripgrep/bin/rg", rg


def checked_tree(stage):
    app = stage / "resources/app"
    if (stage / "data").exists() or stage.is_symlink() or (app / "extensions/xynapse-assistant").exists():
        raise ValueError("Use a clean Light staging tree, never a user profile")
    product = json.loads((app / "product.json").read_text("utf-8"))
    package = json.loads((app / "package.json").read_text("utf-8"))
    module = json.loads((app / "extensions/xynapse-school/package.json").read_text("utf-8"))
    school = app / "extensions/xynapse-school"
    if "publish_packages.py" in (school / "packages.js").read_text("utf-8") and not (school / "publish_packages.py").is_file():
        raise ValueError("Missing Linux library installation helper")
    if product["applicationName"] != "xynapse-light" or package["devDependencies"]["electron"] != ELECTRON:
        raise ValueError("Unexpected editor or Electron release")
    if not product["version"] == package["version"] == module["version"]:
        raise ValueError("Inconsistent editor version")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", product["version"]):
        raise ValueError("Unexpected distribution version")
    for name, value in product["checksums"].items():
        actual = base64.b64encode(bytes.fromhex(digest(app / "out" / safe(name)))).decode().rstrip("=")
        if value != actual:
            raise ValueError(f"Workbench checksum mismatch: {name}")
    defaults = product["configurationDefaults"]
    defaults["window.titleBarStyle"] = "custom"
    defaults["terminal.integrated.shellIntegration.enabled"] = False
    defaults["editor.fontFamily"] = defaults["terminal.integrated.fontFamily"] = "'DejaVu Sans Mono', monospace"
    return app, product


def portable_resources(app):
    # Read only common, distributable application files. The Windows build's
    # compiler, Python, data directory and launchers must never cross over.
    for name in ("package.json", "LICENSE.txt", "ThirdPartyNotices.txt", "node_modules.asar",
                 "school/Localization-LICENSE.md"):
        yield name, app / name
    for folder in ("out", "extensions", "node_modules"):
        for file in sorted((app / folder).rglob("*")):
            if file.is_symlink() or file.is_junction():
                raise ValueError(f"Unexpected link {file}")
            if not file.is_file():
                continue
            name = safe(file.relative_to(app).as_posix())
            if name.startswith(tuple("node_modules/" + mod + "/" for mod in SKIP)):
                continue
            if file.suffix.lower() in (".node", ".exe", ".dll", ".bat", ".cmd", ".pdb", ".lib", ".msi"):
                continue
            if set(name.split("/")) & {".git", ".env", "__pycache__", "xynapse-assistant"}:
                raise ValueError(f"Unwanted file {name}")
            yield name, file


def offline_runtime(previous):
    """Read only the Linux runtime from the pinned 1.108.9 package as data."""
    if OFFLINE_RUNTIME != (ELECTRON, CODIUM, digest(previous)):
        raise ValueError("Offline runtime must be the pinned Linux x64 package for 1.108.9")
    modules = ROOT_APP + "node_modules/"
    prefixes = tuple(modules + name + "/" for name in PORTS.values())
    with previous.open("rb") as stream:
        if stream.read(8) != b"!<arch>\n":
            raise ValueError("Not a Debian archive")
        while header := stream.read(60):
            size = int(header[48:58])
            if header[:16].strip() == b"data.tar.gz":
                break
            stream.seek(size + size % 2, 1)
        else:
            raise ValueError("Missing Debian data archive")
        with tarfile.open(fileobj=stream, mode="r|gz") as archive:
            for entry in archive:
                if not entry.isfile():
                    continue
                name = safe(entry.name.removeprefix("./"))
                engine = (name.startswith(APP) and not name.startswith(ROOT_APP)
                          and name[len(APP):] not in ("LICENSE", "Guide.html", "NOTICE"))
                if engine or name.startswith(prefixes) or name == modules + "@vscode/ripgrep/bin/rg":
                    yield name, archive.extractfile(entry).read(), entry.mode


def release_runtime(cache):
    engine, modules = fetch(cache, ENGINE), fetch(cache, MODULES)
    with zipfile.ZipFile(engine) as source:
        for entry in source.infolist():
            if entry.is_dir():
                continue
            name = safe(entry.filename)
            if name.startswith("resources/") or (name.startswith("locales/") and name not in ("locales/en-US.pak", "locales/ru.pak")):
                continue
            if name == "electron":
                name = "xynapse-light"
            if name == "LICENSE":
                name = "LICENSE.electron.txt"
            executable = (entry.external_attr >> 16) & 0o111
            mode = 0o755 if executable else 0o644
            if name == "chrome-sandbox":
                mode = 0o4755
            yield APP + name, source.read(entry), mode
    for name, content in native_files(modules):
        yield ROOT_APP + "node_modules/" + name, content, 0o755 if name.endswith("/rg") else 0o644


def resources(stage, app, product, runtime):
    # Keep entry order identical for online and offline builds.
    bindings = []
    for name, content, mode in runtime:
        if name.startswith(ROOT_APP):
            bindings.append((name, content, mode))
        else:
            yield name, content, mode
    for name, file in portable_resources(app):
        if name == "out/main.js":
            # The original shell requests a V8 flag removed in Electron 45.
            code = file.read_text("utf-8")
            flag = '  if (process.platform === "linux") {\n    jsFlags.push("--nodecommit_pooled_pages");\n  }\n'
            if code.count(flag) != 1:
                raise ValueError("Unexpected Linux V8 flags")
            yield ROOT_APP + name, code.replace(flag, "").encode(), 0o644
        else:
            yield ROOT_APP + name, file, 0o755 if file.suffix == ".sh" else 0o644
    yield from bindings
    icon = app / "resources/win32/code_150x150.png"
    yield ROOT_APP + "resources/linux/code.png", icon, 0o644
    yield ROOT_APP + "product.json", (json.dumps(product, ensure_ascii=False, indent=2) + "\n").encode(), 0o644
    yield APP + "LICENSE", stage / "LICENSE", 0o644
    yield APP + "Guide.html", stage / "Guide.html", 0o644
    yield APP + "Kumir-Practice.zip", stage / "Kumir-Practice.zip", 0o644
    notice = (
        "Xynapse Light for Linux\n"
        "Copyright (c) 2026 Dzhabrail Khalilov. MIT license, see LICENSE.\n"
        "Includes Code - OSS, see resources/app/LICENSE.txt and resources/app/ThirdPartyNotices.txt.\n"
        "See resources/app/school/Localization-LICENSE.md for the Microsoft localization packs.\n"
        "KuMir 2 and the Debian patches, licenses and source are in resources/app/school/kumir2/source/.\n"
        "Electron: LICENSE.electron.txt and LICENSES.chromium.html.\n"
        "Linux Node-API modules and ripgrep are redistributed from VSCodium. Their license files\n"
        "remain with their packages in resources/app/node_modules. Python, Tk and the C++ toolchain\n"
        "are supplied separately through the operating system package manager.\n\n"
        "Source and SHA-256 for Linux build inputs\n" +
        "".join(f"{url}\n{value}\n" for url, value in PINS.values()) + "\n" +
        "".join(f"{name} -> {target}\n" for name, target in PORTS.items()) +
        "@vscode/ripgrep-universal/bin/linux-x64/rg -> @vscode/ripgrep/bin/rg\n"
    ).encode()
    attribution = "Indent guides in extensions/xynapse-school/"
    notice += ("\n" + attribution + (stage / "NOTICE").read_text("utf-8").split(attribution, 1)[1]).encode()
    yield APP + "NOTICE", notice, 0o644
    yield "usr/share/doc/xynapse-light/copyright", (stage / "LICENSE").read_bytes() + b"\n" + notice, 0o644
    yield "usr/bin/xynapse-light", LAUNCH.encode(), 0o755
    yield "usr/share/applications/xynapse-light.desktop", DESKTOP.encode(), 0o644
    yield "usr/share/pixmaps/xynapse-light.png", icon, 0o644


def pack_tar(stream, entries):
    known = set()
    folders = set()
    total = 0
    with gzip.GzipFile(fileobj=stream, mode="wb", filename="", mtime=0, compresslevel=5) as gz:
        with tarfile.open(fileobj=gz, mode="w|", format=tarfile.GNU_FORMAT) as archive:
            for name, data, mode in entries:
                if name in known:
                    raise ValueError(f"Duplicate entry {name}")
                known.add(safe(name))
                for parent in reversed(PurePosixPath(name).parents):
                    if parent == PurePosixPath(".") or parent in folders:
                        continue
                    folders.add(parent)
                    folder = tarfile.TarInfo("./" + str(parent))
                    folder.type = tarfile.DIRTYPE
                    folder.uname = folder.gname = "root"
                    folder.mode = 0o755
                    archive.addfile(folder)
                info = tarfile.TarInfo("./" + name)
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = "root"
                info.mode = mode
                if isinstance(data, Path):
                    info.size = data.stat().st_size
                    with data.open("rb") as source:
                        archive.addfile(info, source)
                else:
                    info.size = len(data)
                    archive.addfile(info, io.BytesIO(data))
                total += info.size
    return total, len(known)


def ar_member(out, name, stream):
    size = stream.tell()
    stream.seek(0)
    header = f"{name:<16}{0:<12}{0:<6}{0:<6}{'100644':<8}{size:<10}" + chr(96) + "\n"
    if len(header) != 60:
        raise ValueError("Invalid ar member size")
    out.write(header.encode("ascii"))
    shutil.copyfileobj(stream, out, 1024 * 1024)
    if size % 2:
        out.write(b"\n")


def build(stage, output, cache, previous=None):
    app, product = checked_tree(stage)
    if not previous:
        cache.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    runtime = offline_runtime(previous) if previous else release_runtime(cache)
    version = product["version"]
    deb = output / f"xynapse-light_{version}_amd64.deb"
    if previous and deb.resolve() == previous.resolve():
        raise ValueError("Keep the pinned offline source separate from build output")
    control = io.BytesIO()
    release = io.BytesIO()
    release.write(b"2.0\n")
    with tempfile.TemporaryFile(dir=output if previous else cache) as data:
        size, count = pack_tar(data, chain(resources(stage, app, product, runtime), linux_resources()))
        meta = f"""Package: xynapse-light
Version: {version}
Architecture: amd64
Maintainer: Xynapse Light <jabrailkhalil@users.noreply.github.com>
Section: devel
Priority: optional
Installed-Size: {(size + 1023) // 1024}
Depends: {', '.join(LIBS)}, {linux_dependencies()}
Homepage: https://github.com/jabrailkhalil/xynapse
Description: Xynapse Light school programming editor
 Edit and run Python, KuMir 2, JavaScript, TypeScript, SQL, HTML and C++ programs.
"""
        pack_tar(control, [("control", meta.encode(), 0o644)])
        part = deb.with_suffix(".deb.part")
        with part.open("wb") as target:
            target.write(b"!<arch>\n")
            ar_member(target, "debian-binary", release)
            ar_member(target, "control.tar.gz", control)
            ar_member(target, "data.tar.gz", data)
        part.replace(deb)
    result = f"{digest(deb)}  {deb.name}\n"
    print(f"{count} files, {size} bytes installed, package {deb.stat().st_size} bytes\n{result}", flush=True)
    deb.with_suffix(".deb.sha256").write_text(result, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--stage", type=Path, default=ROOT / "tmp/next")
    cli.add_argument("--output", type=Path, default=TMP)
    cli.add_argument("--cache", type=Path, default=TMP)
    cli.add_argument("--offline-runtime", type=Path, help="Reuse Linux runtime from the pinned 1.108.9 DEB without downloading")
    args = cli.parse_args()
    build(args.stage.resolve(), args.output.resolve(), args.cache.resolve(), args.offline_runtime)
