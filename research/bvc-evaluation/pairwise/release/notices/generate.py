"""Build the Assistant attribution file without installing packages or running the IDE."""
from __future__ import annotations

import argparse
import base64
import collections
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import tarfile
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path, PurePosixPath

from pins import GRAMMAR_GIT, LEGACY_HELPERS, PUBLIC


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[4]
BASE = REPO / "plugins/continue-main"
EXT = BASE / "extensions/vscode"
GUI = BASE / "gui"
DEFAULT_WORK = REPO / "tmp/bvc-lab/notices"
FILE = "Assistant-ThirdParty.txt"
HOSTS = {"registry.npmjs.org", "github.com", "raw.githubusercontent.com",
         "release-assets.githubusercontent.com", "objects.githubusercontent.com",
         "api.nuget.org", "globalcdn.nuget.org", "codeload.github.com", "huggingface.co"}
DOC = re.compile(
    r"^(?:(?:mit-)?licen[cs]es?|notice|copyright(?:notice)?|unlicense|copying|"
    r"third[-_ ]?party(?:notices?|noticetext)?)(?:[._ -].*)?$", re.I
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_hash(path, algorithm="sha256"):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def text(data):
    return data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n").strip("\n")


def validate_url(url):
    parsed = urllib.parse.urlsplit(url)
    require(parsed.scheme == "https" and parsed.hostname in HOSTS and
            not parsed.username and not parsed.password and parsed.port in (None, 443),
            "Expected an approved, public HTTPS origin")


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Cache:
    """Verify every local copy before reading it, including previously fetched files."""

    def __init__(self, work, fetch):
        self.directory = work / "upstream"
        self.directory.mkdir(exist_ok=True, parents=True)
        self.fetch = fetch
        self.entries = {}

    def get(self, name, url, expected):
        validate_url(url)
        require(re.fullmatch(r"[a-zA-Z0-9._-]+", name), "Unexpected upstream filename")
        if "-" in expected:
            algorithm, encoded = expected.split("-", 1)
            digest = base64.b64decode(encoded, validate=True).hex()
        else:
            algorithm, digest = "sha256", expected
        require(algorithm in ("sha256", "sha384", "sha512"), "Expected SHA-2 pin for " + name)
        dest = self.directory / name
        if name in self.entries:
            require(self.entries[name]["expected"] == expected and self.entries[name]["url"] == url,
                    "Duplicate pin with different bytes or origin " + name)
            return dest
        if not dest.exists():
            if not self.fetch:
                raise FileNotFoundError("Missing pinned source " + name + ". Populate the cache with --fetch")
            print("Fetching", name, flush=True)
            opener = urllib.request.build_opener(Redirect())
            part = dest.with_suffix(dest.suffix + ".part")
            with opener.open(url, timeout=90) as response, part.open("wb") as stream:
                validate_url(response.geturl())
                while chunk := response.read(1024 * 1024):
                    stream.write(chunk)
                    require(stream.tell() <= 400 * 1024**2, "Overlarge download " + name)
            require(file_hash(part, algorithm) == digest, "Downloaded bytes differ for " + name)
            part.replace(dest)
        require(file_hash(dest, algorithm) == digest, "Pinned bytes differ for " + name)
        self.entries[name] = {"url": url, "expected": expected, "sha256": file_hash(dest)}
        return dest

    def pinned(self, name):
        return self.get(name, *PUBLIC[name])


@dataclass
class Entry:
    title: str
    declared: str
    roles: set[str] = field(default_factory=set)
    sources: set[str] = field(default_factory=set)
    notes: set[str] = field(default_factory=set)
    docs: dict[str, str] = field(default_factory=dict)

    def attach(self, label, content):
        clean = text(content)
        require(clean and "\0" not in clean, "Invalid license text for " + self.title)
        key = sha(clean.encode())
        self.docs[key] = label
        return key, clean


class Catalog:
    def __init__(self, archive, cache):
        self.archive = archive
        self.cache = cache
        self.entries = {}
        self.documents = {}
        self.components = {}
        self.packages = {}
        self.gaps = set()
        self.inputs = {"gui": {}, "extension": {}}
        self.extra = {}

    def record(self, name, declared, role):
        require(isinstance(declared, str), "Unexpected declaration for " + name)
        entry = self.entries.setdefault(name, Entry(name, declared))
        require(entry.declared == declared, "Conflicting declarations for " + name)
        entry.roles.add(role)
        return entry

    def doc(self, entry, label, content):
        key, clean = entry.attach(label, content)
        self.documents[key] = clean

    def published(self, entry, key):
        path = self.cache.pinned(key)
        entry.sources.add(PUBLIC[key][0])
        self.doc(entry, key, path.read_bytes())

    def packaged(self, path):
        return self.archive.read("extension/" + path)

    def verify_file(self, path, digest):
        require(sha(self.packaged(path)) == digest, "Packaged file mismatch " + path)
        self.components[path] = digest

    def output(self, work, verify_embedded):
        numbers = {hash_: f"T{index:04}" for index, hash_ in enumerate(sorted(self.documents), 1)}
        lines = [
            "Xynapse Assistant | JavaScript, WebAssembly and native dependencies",
            "",
            "This inventory covers the extension and webview bundles and selected packaged",
            "components. The Xynapse, BVC, Continue and Rust notices are supplied separately.",
            "Component declarations below are quoted from the identified sources where available.",
            "A declared license is not evidence that the publisher supplied a complete notice.",
            "The same text can be referenced by several entries. Line endings are normalized.",
            "Hashes identify the checked inputs. Archive signatures have not been verified.",
            "",
            "Scope and outstanding attributions",
            "",
        ]
        lines.extend("  " + item for item in sorted(self.gaps))
        lines.extend(["", "SHA-256 of selected installed files, relative to the extension root", ""])
        for path, digest in sorted(self.components.items()):
            if path in ("out/extension.js", "gui/assets/index.js", "gui/index.html") or (
                path.endswith((".dll", ".node", ".exe", ".wasm", ".onnx"))
            ):
                lines.append(digest + "  " + path)
        lines.extend(["", "Component index", ""])
        index = {}
        for name, rec in sorted(self.entries.items()):
            lines.extend([name, "  Applies to " + ", ".join(sorted(rec.roles)),
                          "  License declaration or source " + rec.declared])
            lines.extend("  " + link for link in sorted(rec.sources))
            lines.extend("  " + note for note in sorted(rec.notes))
            for key, label in sorted(rec.docs.items(), key=lambda p: p[1]):
                lines.append(f"  {numbers[key]}  {label}")
            lines.append("")
            index[name] = {"declared": rec.declared, "roles": sorted(rec.roles),
                           "documents": rec.docs, "sources": sorted(rec.sources),
                           "notes": sorted(rec.notes)}
        lines.extend(["Texts and notices", ""])
        for digest, number in numbers.items():
            lines.extend(["=" * 76, number + "  SHA-256 " + digest, "", self.documents[digest], ""])
        raw = ("\n".join(lines) + "\n").encode()
        # Never put the VSIX hash or a build location in the redistributable text.
        # This allows checking the finished archive which includes the file itself.
        require(str(REPO).encode() not in raw and REPO.as_posix().encode() not in raw,
                "Unexpected local path in an input document")
        if verify_embedded:
            require(self.packaged("licenses/" + FILE) == raw, "The embedded notice file is stale")
        proof = {"noticeSha256": sha(raw), "verifiedFiles": self.components,
                 "buildInputs": self.inputs, "packages": self.packages,
                 "components": index, "missing": sorted(self.gaps),
                 "upstream": self.cache.entries, "details": self.extra}
        proof_bytes = (json.dumps(proof, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode()
        for name, data in [("evidence.json", proof_bytes), (FILE, raw)]:
            target = work / name
            if target.is_file() and target.read_bytes() == data:
                continue
            part = work / (name + ".part")
            part.write_bytes(data)
            part.replace(target)
        print(f"Verified {len(self.components)} files, {len(self.packages)} npm installations, "
              f"{len(index)} entries, {len(numbers)} different texts")
        print(FILE, sha(raw), len(raw), "bytes")
        print("Review", len(self.gaps), "scope notes in evidence.json")


def capture(work):
    node = shutil.which("node")
    require(node, "Node 22.21.1 or compatible is required to capture the bundle graphs")
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT",
                                     "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS") if k in os.environ}
    env.update(TEMP=str(work), TMP=str(work), HOME=str(work), USERPROFILE=str(work),
               NODE_ENV="production", BROWSERSLIST_IGNORE_OLD_DATA="1")
    subprocess.run([node, "--permission", "--allow-fs-read=*", "--allow-fs-write=" + str(work),
                    "--allow-child-process", "--allow-addons", "--allow-worker",
                    "--disable-warning=SecurityWarning", str(HERE / "graphs.mjs"), str(work)],
                   cwd=work, env=env, check=True)


def package_root(path):
    parts = path.split("/")
    if "node_modules" in parts:
        pos = len(parts) - parts[::-1].index("node_modules")
        return "/".join(parts[:pos + (2 if parts[pos].startswith("@") else 1)])
    if path.startswith("core/vendor/modules/"):
        return "/".join(parts[:5])
    return None


def graphs(catalog, work):
    sites = collections.defaultdict(set)
    for name in ("extension", "gui"):
        outputs = read(work / (name + "-inputs.json"))
        if name == "extension":
            # Resolve linked packages identically in both builds. A source
            # set alone would miss differences in emitted class fields.
            path = "out/extension.js"
            meta = read(EXT / "build/meta.json")
            output = meta["outputs"][path]
            require((EXT / path).stat().st_size == output["bytes"], "Stale esbuild metadata")
            previous = set()
            for item, info in output["inputs"].items():
                if info["bytesInOutput"] == 0:
                    continue
                source = Path(os.path.abspath(EXT / item))
                rel = source.relative_to(BASE).as_posix()
                require(source.is_file() and source.stat().st_size == meta["inputs"][item]["bytes"],
                        "Recorded build input size changed " + rel)
                previous.add(rel)
            current = set(outputs[path]["sources"])
            require(previous == current, "Recorded and replayed extension inputs differ")
            catalog.extra["recordedExtension"] = {
                "metadataSha256": file_hash(EXT / "build/meta.json"),
                "matchedInputCount": len(current),
            }
            require(outputs[path]["sha256"] == file_hash(EXT / path),
                    "In-memory extension digest differs from the built file")
        prefix = "" if name == "extension" else "gui/"
        wanted = {"out/extension.js"} if name == "extension" else {
            path.removeprefix("extension/gui/") for path in catalog.archive.namelist()
            if path.startswith("extension/gui/assets/") and not path.endswith("/")
        } | {"index.html", "indexConsole.html"}
        require(set(outputs) == wanted, "Unexpected output files in " + name)
        all_sources = set()
        for path, ref in outputs.items():
            catalog.verify_file(prefix + path, ref["sha256"])
            all_sources.update(ref["sources"])
        for path in sorted(all_sources):
            source = BASE / path
            require(source.is_file() and source.resolve().is_relative_to(BASE), "Unknown bundle input")
            catalog.inputs[name][path] = file_hash(source)
            if folder := package_root(path):
                sites[folder].add(name)
    return sites


@lru_cache(maxsize=None)
def packages(directory):
    return read(BASE / directory / "package-lock.json")["packages"]


def metadata(folder):
    if folder.startswith("core/vendor/modules/"):
        anchor = "core/vendor"
        key = folder.replace("core/vendor/modules/", "node_modules/")
    else:
        anchor, tail = folder.split("/node_modules/", 1)
        key = "node_modules/" + tail
    pkg = read(BASE / folder / "package.json")
    lock = packages(anchor)[key]
    require(pkg["version"] == lock["version"] and lock.get("integrity"), "Lock mismatch " + folder)
    require(key.endswith("node_modules/" + pkg["name"]), "Package name mismatch " + folder)
    if pkg.get("license") and lock.get("license"):
        require(pkg["license"] == lock["license"], "License mismatch " + folder)
    return pkg, lock


def npm_tarball(catalog, folder):
    pkg, pin = metadata(folder)
    name = pkg["name"].replace("@", "").replace("/", "-")
    url = pin["resolved"]
    require(url.startswith("https://registry.npmjs.org/"), "Unpinned archive origin " + folder)
    return catalog.cache.get("pkg-" + name + ".tgz", url, pin["integrity"])

UPSTREAM_LICENSES = {
    "js-tiktoken@1.0.15": "js-tiktoken",
    "saxes@6.0.0": "saxes",
    "inline-style-parser@0.1.1": "inline-style-parser",
    "remark-parse@9.0.0": "remark-parse",
    "rehype-katex@7.0.1": "rehype-katex",
    "remark-math@6.0.0": "remark-math",
    "styled-components@5.3.11": "styled-components",
    **{f"onnxruntime-{part}@1.27.0": "onnxruntime-license" for part in ("node", "web", "common")},
}
NATIVE = {
    "onnxruntime-node": "core", "sqlite3": "core", "web-tree-sitter": "core",
    "tree-sitter-wasms": "core", "@lancedb/vectordb-win32-x64-msvc": "extensions/vscode",
    "workerpool": "extensions/vscode", "@vscode/ripgrep": "extensions/vscode",
}
CONTROLS = {
    "gui": ["react", "react-dom", "seti-file-icons", "katex", "mermaid"],
    "core": ["jsdom", "adf-to-md", "boolbase", "dbinfoz", "jinja-js", "node-html-markdown"],
    "extensions/vscode": ["svg-builder", "monaco-vscode-textmate-theme-converter"],
}


def provider_files(catalog, sites):
    """Match the actual packaged native modules, worker scripts and grammars to npm files."""
    groups = collections.defaultdict(dict)
    for name in sorted(catalog.archive.namelist()):
        if not name.startswith("extension/") or name.endswith("/"):
            continue
        file = name.removeprefix("extension/")
        if file.startswith("bin/napi-v6/win32/"):
            pkg, member = "onnxruntime-node", file
        elif file in {"out/build/Release/node_sqlite3.node", "out/Release/node_sqlite3.node"}:
            pkg, member = "sqlite3", "build/Release/node_sqlite3.node"
        elif file == "out/tree-sitter.wasm":
            pkg, member = "web-tree-sitter", "tree-sitter.wasm"
        elif file.startswith("out/tree-sitter-wasms/"):
            pkg, member = "tree-sitter-wasms", "out/" + PurePosixPath(file).name
        elif file.startswith("out/node_modules/"):
            rel = file.removeprefix("out/node_modules/")
            pkg = next((p for p in NATIVE if rel.startswith(p + "/")), None)
            require(pkg, "Unexpected packaged node module " + file)
            member = rel[len(pkg) + 1:]
        else:
            require(not file.endswith((".dll", ".node", ".wasm", ".exe")) or file == "bin/xynapse.exe",
                    "Unclassified binary " + file)
            continue
        folder = NATIVE[pkg] + "/node_modules/" + pkg
        sites[folder].add("packaged support files")
        groups[folder].setdefault(member, []).append(file)
    require(set(NATIVE) == {metadata(f)[0]["name"] for f in groups}, "Missing packaged module family")

    required = ["bin/napi-v6/win32/x64/" + f for f in (
        "onnxruntime_binding.node", "onnxruntime.dll", "DirectML.dll", "dxcompiler.dll", "dxil.dll"
    )] + ["out/Release/node_sqlite3.node", "out/build/Release/node_sqlite3.node",
          "out/node_modules/@vscode/ripgrep/bin/rg.exe", "out/tree-sitter.wasm",
          "out/node_modules/@lancedb/vectordb-win32-x64-msvc/index.node"]
    require(all("extension/" + name in catalog.archive.namelist() for name in required),
            "Missing required Windows x64 file")
    return groups


def from_readme(directory):
    # Seven packages in this build put the original MIT grant at the end of README.
    for path in directory.iterdir():
        if path.name.lower() not in ("readme.md", "readme") or not path.is_file():
            continue
        value = text(path.read_bytes())
        mark = value.lower().find("permission is hereby granted")
        if mark < 0:
            continue
        start = value.lower().rfind("copyright", 0, mark)
        end = re.search(r"OTHER\s+DEALINGS\s+IN\s+THE\s+SOFTWARE\.", value[mark:], re.I)
        if start >= 0 and end:
            return value[start:mark + end.end()].strip().encode()
    return None


def author_name(pkg):
    author = pkg.get("author") or ""
    if isinstance(author, dict):
        author = author.get("name", "")
    return re.split(r"[<(]", author)[0].strip()


def inventory(catalog, sites):
    # The CSS utility layer and Vite bootstrap also generate bytes without a
    # regular rendered module. Listing the tools separately avoids equating
    # their full dependency trees with the shipped implementation.
    for pkg, role in (("tailwindcss", "generated CSS"), ("vite", "generated module helpers")):
        sites["gui/node_modules/" + pkg].add(role)

    for folder, roles in sorted(sites.items()):
        root = BASE / folder
        pkg, pin = metadata(folder)
        ident = pkg["name"] + "@" + pkg["version"]
        rec = catalog.record(ident, pkg.get("license") or pin.get("license") or "See package text",
                             sorted(roles)[0])
        rec.roles.update(roles)
        rec.sources.add("https://www.npmjs.com/package/" + pkg["name"] + "/v/" + pkg["version"])
        rec.sources.add("npm integrity " + pin["integrity"])
        original = {}
        for file in sorted(root.iterdir()):
            if file.is_file() and DOC.match(file.name):
                data = file.read_bytes()
                catalog.doc(rec, file.name, data)
                original[file.name] = sha(data)
        catalog.packages[folder] = {
            "id": ident, "integrity": pin["integrity"], "packageJson": file_hash(root / "package.json"),
            "sourceFiles": original, "roles": sorted(roles),
        }
        if not rec.docs:
            source = UPSTREAM_LICENSES.get(ident)
            if pkg["name"].startswith("@tiptap/") and pkg["version"] == "2.27.3":
                source = "tiptap"
            if source:
                catalog.published(rec, source)
                if source == "inline-style-parser":
                    rec.notes.add("Original CSS parser license linked from the package README.")
            elif excerpt := from_readme(root):
                catalog.doc(rec, "Grant in the package README", excerpt)
        if rec.declared == "Apache-2.0" and not any(
            "terms and conditions for use" in catalog.documents[k].lower() for k in rec.docs
        ):
            catalog.doc(rec, "Shared Apache License 2.0 text", (BASE / "LICENSE").read_bytes())
            if not original:
                rec.notes.add("The npm declaration references Apache-2.0. No package-specific notice was found.")
        if not rec.docs:
            if author := author_name(pkg):
                rec.notes.add("Author named in package metadata: " + author)
            if ident == "dbinfoz@0.14.0":
                value = text((root / "README.md").read_bytes())
                credit = next(line for line in value.splitlines() if line.startswith("[MIT]("))
                rec.notes.add("Publisher README credit: " + credit)
            rec.notes.add("Package declaration only. Original grant or copyright notice not located.")
            catalog.gaps.add(ident + " has no verified package-specific grant in the checked sources.")

    for name in ("react", "react-dom", "sqlite3", "onnxruntime-node", "@vscode/ripgrep"):
        require(any(k.startswith(name + "@") for k in catalog.entries), "Required dependency missing " + name)


def compare_archives(catalog, groups):
    for location, names in CONTROLS.items():
        for pkg in names:
            folder = location + "/node_modules/" + pkg
            require(folder in catalog.packages, "Review the dependency control " + pkg)
            groups[folder] = {}
    groups["core/node_modules/jsdom"]["lib/jsdom/living/xhr/xhr-sync-worker.js"] = ["out/xhr-sync-worker.js"]

    for folder, members in sorted(groups.items()):
        desc = catalog.packages[folder]
        rec = catalog.entries[desc["id"]]
        archive = npm_tarball(catalog, folder)
        local = {"package.json": desc["packageJson"], **desc["sourceFiles"]}
        for hashes in catalog.inputs.values():
            for path, digest in hashes.items():
                if path.startswith(folder + "/") and package_root(path) == folder:
                    local[path[len(folder) + 1:]] = digest
        pending = set(members) | set(local)
        # These two postinstall binaries have their own release archives.
        pending.discard("bin/rg.exe")
        pending.discard("build/Release/node_sqlite3.node")
        with tarfile.open(archive, "r:gz") as tar:
            for item in tar:
                if not item.isfile() or not item.name.startswith("package/"):
                    continue
                path = item.name.removeprefix("package/")
                if path not in pending:
                    continue
                pending.remove(path)
                digest = hashlib.file_digest(tar.extractfile(item), "sha256").hexdigest()
                if path in local:
                    require(digest == local[path], "Local file differs from npm " + folder + "/" + path)
                for component in members.get(path, []):
                    catalog.verify_file(component, digest)
        require(not pending, "Missing npm entries for " + folder + " " + str(sorted(pending)[:3]))
        desc["archiveSha256"] = file_hash(archive)
        rec.notes.add("Verified package archive SHA-256 " + desc["archiveSha256"])

    with zipfile.ZipFile(catalog.cache.pinned("ripgrep-prebuilt.zip")) as rg:
        catalog.verify_file("out/node_modules/@vscode/ripgrep/bin/rg.exe", sha(rg.read("rg.exe")))
    rip = catalog.record("ripgrep v13.0.0-10, Windows x64 build", "Upstream MIT or Unlicense",
                         "packaged executable")
    rip.sources.add(PUBLIC["ripgrep-prebuilt.zip"][0])
    for key in ("rg-COPYING", "rg-LICENSE-MIT", "rg-unlicense"):
        catalog.published(rip, key)

    with tarfile.open(catalog.cache.pinned("sqlite3-napi6.tar.gz"), "r:gz") as sql:
        digest = sha(sql.extractfile("build/Release/node_sqlite3.node").read())
        for component in ("out/build/Release/node_sqlite3.node", "out/Release/node_sqlite3.node"):
            catalog.verify_file(component, digest)
    sqlite = catalog.entries["sqlite3@6.0.1"]
    sqlite.sources.add(PUBLIC["sqlite3-napi6.tar.gz"][0])
    sqlite.notes.add("Both bundled node_sqlite3.node files match the Windows x64 N-API release.")
    onnx = catalog.entries["onnxruntime-node@1.27.0"]
    catalog.published(onnx, "onnxruntime-notices")

def sections(binary):
    # NuGet and npm copies can have different certificate tables. Compare all
    # raw PE sections for provenance, independent of the full npm digest.
    offset = struct.unpack_from("<I", binary, 60)[0]
    require(binary[offset:offset + 6] == b"PE\0\0\x64\x86", "Expected Windows x64")
    count = struct.unpack_from("<H", binary, offset + 6)[0]
    header = offset + 24 + struct.unpack_from("<H", binary, offset + 20)[0]
    records = []
    for pos in range(header, header + 40 * count, 40):
        name = binary[pos:pos + 8].split(b"\0")[0].decode("ascii")
        length, start = struct.unpack_from("<II", binary, pos + 16)
        require(start + length <= len(binary), "Invalid PE range")
        records.append([name, sha(binary[start:start + length])])
    require(records and any(k == ".text" for k, _ in records), "No code section")
    return records


def microsoft(catalog):
    comparison = {}
    packages = [
        ("directml.nupkg", "Microsoft.AI.DirectML 1.15.4",
         ["bin/x64-win/DirectML.dll"], ["LICENSE.txt", "LICENSE-CODE.txt", "ThirdPartyNotices.txt"]),
        ("dxcompiler.nupkg", "Microsoft.Direct3D.DXC 1.8.2502.8",
         ["build/native/bin/x64/dxcompiler.dll", "build/native/bin/x64/dxil.dll"],
         ["LICENSE-MS.txt", "LICENSE-LLVM.txt", "LICENCE-MIT.txt", "distributable_files.txt"]),
    ]
    for key, title, binaries, texts in packages:
        rec = catalog.record(title, "Microsoft package terms and accompanying notices", "ONNX dependencies")
        rec.sources.add(PUBLIC[key][0])
        rec.notes.add("All x64 PE sections match. The complete files match the pinned ONNX npm archive.")
        rec.notes.add("The NuGet files themselves differ from the npm copies. Code-specific terms "
                      "are included as published and do not replace the binary license.")
        with zipfile.ZipFile(catalog.cache.pinned(key)) as package:
            for path in texts:
                catalog.doc(rec, path, package.read(path))
            for path in binaries:
                packaged = "bin/napi-v6/win32/x64/" + PurePosixPath(path).name
                actual, upstream = catalog.packaged(packaged), package.read(path)
                require(sections(actual) == sections(upstream), "Different PE sections " + path)
                comparison[packaged] = {"nugetSha256": sha(upstream), "peSections": sections(actual)}
    catalog.extra["nuget"] = comparison


def grammar_packages(catalog):
    """Read the exact importer and package pins for the published WASM builder."""
    lock = text(catalog.cache.pinned("tree-versions.yaml").read_bytes())
    build = text(catalog.cache.pinned("tree-build.ts").read_bytes())
    require('subPath: "tsx"' in build, "Review the TypeScript parser mapping")
    pkg = read(BASE / "core/node_modules/tree-sitter-wasms/package.json")
    require(pkg["version"] == "0.1.12", "Review tree-sitter-wasms source revision")
    available = {PurePosixPath(path).stem.replace("_", "-") for path in catalog.components
                 if path.startswith("out/tree-sitter-wasms/")}
    require(len(available) == 35, "Review the list of grammar binaries")
    versions = {}
    for name in sorted(pkg["devDependencies"]):
        leaf = name.split("/")[-1]
        if leaf not in available:
            continue
        importer = (r"^      '?" + re.escape(name) +
                    r"'?:\n        specifier: [^\n]+\n        version: ([^\n(]+)")
        matches = re.findall(importer, lock, re.M)
        require(len(matches) == 1, "Missing importer " + name)
        version = matches[0]
        if version.startswith("https://codeload.github.com/"):
            url, digest = version, GRAMMAR_GIT[name]
        else:
            require(re.fullmatch(r"\d+\.\d+\.\d+", version), "Unexpected version " + name)
            url = f"https://registry.npmjs.org/{name}/-/{leaf}-{version}.tgz"
            pat = (r"^  '?" + re.escape(name + "@" + version) +
                   r"'?:\n    resolution: \{integrity: ([^}]+)\}")
            match = re.search(pat, lock, re.M)
            require(match, "Missing grammar integrity " + name)
            digest = match[1]
        key = "grammar-" + name.replace("@", "").replace("/", "-") + ".tgz"
        archive = catalog.cache.get(key, url, digest)
        with tarfile.open(archive, "r:gz") as pkgfile:
            files = {m.name.split("/")[-1]: m for m in pkgfile
                     if m.isfile() and m.name.count("/") == 1}
            meta = json.loads(pkgfile.extractfile(files["package.json"]).read())
            require(meta["name"] == name, "Wrong grammar " + name)
            if name not in GRAMMAR_GIT:
                require(meta["version"] == version, "Wrong version for " + name)
            rec = catalog.record(name + "@" + meta["version"], meta["license"], "parser grammar")
            rec.sources.add(url)
            for path, member in sorted(files.items()):
                if DOC.match(path):
                    catalog.doc(rec, path, pkgfile.extractfile(member).read())
            if not rec.docs:
                catalog.gaps.add(name + " has an npm declaration without a bundled grant.")
                rec.notes.add("No original grant found in this grammar package.")
        versions[leaf] = version
    require(available - set(versions) == {"tree-sitter-tsx"}, "Unexpected grammar mapping")
    catalog.extra["grammarInputs"] = versions
    catalog.gaps.add("Grammar sources follow the tree-sitter-wasms 0.1.12 build lock. "
                     "The 35 WASM binaries match npm. They were not rebuilt from grammar sources.")


def syntax_assets(catalog):
    identified = {}
    for file in sorted((EXT / "textmate-syntaxes").iterdir()):
        if not file.is_file():
            continue
        path = "textmate-syntaxes/" + file.name
        data = catalog.packaged(path)
        require(data.replace(b"\r\n", b"\n") == file.read_bytes().replace(b"\r\n", b"\n"),
                "Different local syntax " + path)
        for prefix in ("", "gui/"):
            catalog.verify_file(prefix + path, sha(data))
        refs = re.findall(rb"https://github.com/([\w-]+/[\w.-]+)/commit/([0-9a-f]{40})", data)
        for slug, revision in refs:
            repo = slug.decode("ascii")
            commit = revision.decode("ascii")
            keys = [name for name in PUBLIC if name.startswith("syntax-" + commit + "-")]
            if not keys:
                continue
            rec = catalog.record("TextMate source " + repo + " at " + commit[:12],
                                 "See pinned upstream source text", "syntax definitions")
            rec.notes.add("Referenced in " + path)
            identified[file.name] = repo + "@" + commit
            for key in keys:
                url, _ = PUBLIC[key]
                require("/" + repo + "/" + commit + "/" in url, "Different repository " + repo)
                rec.sources.add(url)
                data = catalog.cache.pinned(key).read_bytes()
                if key.endswith("README.mdown"):
                    raw = text(data)
                    data = raw[raw.index("# License"):].encode()
                catalog.doc(rec, key.split("-", 2)[2], data)
    files = {path.split("/")[-1] for path in catalog.components if path.startswith("textmate-syntaxes/")}
    require(len(files) == 48, "Review TextMate inputs")
    catalog.extra["syntaxReferences"] = identified
    catalog.extra["unassignedSyntax"] = sorted(files - set(identified))
    catalog.gaps.add(f"TextMate source notices follow explicit commit links in {len(identified)} "
                     f"of {len(files)} distinct definitions. The remaining files lack verified "
                     "per-file attribution here.")


def extras(catalog):
    for path, digest in LEGACY_HELPERS.items():
        catalog.verify_file(path, digest)
    helper = catalog.packaged("out/llamaTokenizer.mjs")
    grant = re.search(rb"/\*[^/]*?MIT LICENSE.*?\*/", helper, re.S)
    require(grant and b"Permission is hereby granted" in grant[0], "Review tokenizer attribution")
    rec = catalog.record("llamaTokenizer.mjs", "Embedded MIT notice", "tokenizer helper")
    catalog.doc(rec, "Original file header", grant[0])
    for name, files in [
        ("Inter", ["LICENSE.txt"]), ("JetBrainsMono", ["OFL.txt", "AUTHORS.txt"]),
    ]:
        rec = catalog.record(name, "See font license", "webview font")
        for path in sorted((GUI / "public/fonts" / name).iterdir()):
            if path.is_file():
                catalog.verify_file("gui/fonts/" + name + "/" + path.name, file_hash(path))
                if path.name in files:
                    catalog.doc(rec, path.name, path.read_bytes())
        require(len(rec.docs) == len(files), "Incomplete font notices " + name)

    rec = catalog.record("Seti UI", "Upstream license (reference version v1.11.0)", "icon source")
    catalog.published(rec, "seti-ui")
    catalog.gaps.add("seti-file-icons credits Seti UI. The precise upstream icon revision is unknown.")
    source = "models/all-MiniLM-L6-v2/onnx/model_quantized.onnx"
    digest = "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1"
    catalog.verify_file(source, digest)
    rec = catalog.record("Xenova/all-MiniLM-L6-v2", "apache-2.0 in both model cards",
                         "packaged ONNX embedding weights")
    for key in ("xenova-card", "sentence-card"):
        require(re.search(r"^license:\s*apache-2\.0\s*$",
                          text(catalog.cache.pinned(key).read_bytes()), re.M), "Unexpected model license")
        rec.sources.add(PUBLIC[key][0])
    rec.notes.add("Quantized weights at the pinned Xenova revision, SHA-256 " + digest)
    rec.sources.add("https://huggingface.co/api/models/Xenova/all-MiniLM-L6-v2/revision/"
                    "751bff37182d3f1213fa05d7196b954e230abad9?blobs=true")
    catalog.doc(rec, "Shared Apache License 2.0 text", (BASE / "LICENSE").read_bytes())
    catalog.gaps.add("The model provenance check identifies the quantized weights. "
                     "It does not identify a single revision for every tokenizer or config file.")
    catalog.gaps.add("Provider logos, query files and inherited scripts require separate "
                     "review. See also gui/logos/SOURCES.md and notices inside the packaged files.")
    catalog.gaps.add("This file is not a full inventory of dependencies statically linked inside "
                     "third-party binaries or already bundled into third-party JavaScript.")
    catalog.gaps.add("Separate files cover Xynapse, BVC, Continue and the Xynapse Rust runtime.")
    for kind in ("MIT", "ISC"):
        rec = catalog.record("SPDX reference wording for " + kind, "SPDX License List v3.26.0",
                             "reference only")
        rec.notes.add("Use this example to read the terms of a metadata-only declaration. "
                      "Any sample names or placeholders belong to the SPDX reference. "
                      "They establish no package-specific attribution.")
        catalog.published(rec, "spdx-" + kind.lower())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vsix", required=True, type=Path)
    parser.add_argument("--work", default=DEFAULT_WORK, type=Path)
    parser.add_argument("--fetch", action="store_true", help="Download missing pinned inputs over HTTPS")
    parser.add_argument("--reuse-graphs", action="store_true", help="Reuse a previous in-memory build capture")
    parser.add_argument("--verify-embedded", action="store_true",
                        help="Require extension/licenses/Assistant-ThirdParty.txt to match exactly")
    args = parser.parse_args()
    work = args.work.resolve()
    require(not work.is_relative_to(BASE), "Use a scratch directory outside the package workspace")
    work.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.vsix) as archive:
        manifest = json.loads(archive.read("extension/package.json"))
        require(manifest["name"] == "xynapse-assistant" and manifest["version"] in ("1.1.2", "1.1.3", "1.1.4", "1.1.5"),
                "Expected a supported Windows Assistant package")
        require(len(set(archive.namelist())) == len(archive.namelist()), "Duplicate VSIX members")
        if args.verify_embedded:
            require("extension/licenses/" + FILE in archive.namelist(),
                    "The candidate does not include extension/licenses/" + FILE)
        if not args.reuse_graphs:
            capture(work)
        catalog = Catalog(archive, Cache(work, args.fetch))
        sites = graphs(catalog, work)
        groups = provider_files(catalog, sites)
        inventory(catalog, sites)
        compare_archives(catalog, groups)
        microsoft(catalog)
        grammar_packages(catalog)
        syntax_assets(catalog)
        extras(catalog)
        if manifest["version"] in ("1.1.4", "1.1.5"):
            from supplement import supplement
            supplement(catalog)
        catalog.output(work, args.verify_embedded)


if __name__ == "__main__":
    main()
