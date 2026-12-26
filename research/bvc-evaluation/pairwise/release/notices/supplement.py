"""Recheck source declarations and later upstream notices for Assistant 1.1.4."""
import hashlib
import json
import tarfile


# Each Git manifest must be byte-identical to package.json from verified npm
# tarballs. In particular, Monaco's npm gitHead precedes its version bump.
MANIFESTS = {
    "adf-to-md@1.2.1": (
        "julianlam/adf-to-md", "084319f91180156bd5ddacf5d352e226188b49c7"),
    "boolbase@1.0.0": (
        "fb55/boolbase", "9837d5bf4f30390ac6384a6bc605ca2d69ade4bf"),
    "dbinfoz@0.14.0": (
        "ThinkThinkAI/dbinfoz", "7da29375a977e8ca546ec3b7ab638b2b84f6e8ad"),
    "jinja-js@0.1.8": (
        "sstur/jinja-js", "82b2116899e847c69598457e6096fd236a05db26"),
    "monaco-vscode-textmate-theme-converter@0.1.7": (
        "Nishkalkashyap/monaco-vscode-textmate-theme-converter", "f486f37ff045e028576b4566b55a0ede84ef964f"),
    "node-html-markdown@1.3.0": (
        "crosstype/node-html-markdown", "06a5501523c474f7ae708640d98e4aeabcd67e9b"),
    "seti-file-icons@0.0.8": (
        "leap0x7b/seti-file-icons", "bb0da588292c355619a4517299e30b4efa58a564"),
    "svg-builder@2.0.0": (
        "JoeChapman/svg-builder", "cb060a141e5fbb84dce34c700b45a6ef9f6862c6"),
    "tree-sitter-ql@1.0.0": (
        "tree-sitter/tree-sitter-ql", "1f9af7fe99cff88d0ea263a0716d0c7e050cac4c"),
}

# Commit introducing the license, SHA-256 of codeload archive and license path.
NOTICES = {
    "boolbase": (
        "be0bcd8a4e917a0a5895e95b523fbbed05a64871",
        "9cd10a06ef91bbe0ef8b592e2df45fdb6822c22b695fff2abc5b976c8a4e6f68", "LICENSE"),
    "jinja-js": (
        "c1e4785071da85e2f349a56b4d042f30ea3d0322",
        "98baf4297a1f044d1db0ee94ac5d7eec4595ee9dc4d029fbfc4e0ba193481c4a", "license.txt"),
    "monaco-vscode-textmate-theme-converter": (
        "60cce3fceb2f7a424461b51c6521fc754edf5c83",
        "1333705587af33626e85a8b6e364b296e9d4a38ead673273ff6c532d0af1d31c", "LICENSE"),
    "tree-sitter-ql": (
        "76ee7b9d9b096ca288f67ad0486ea762f9c941b1",
        "350af06e4f497c71e039c79f35de69c26667573810b2a0be8b6ff12f2a73916e", "LICENSE"),
}


def files(path, commit=None):
    """Read pinned source archives in memory without extraction or execution."""
    with tarfile.open(path, "r:gz") as archive:
        if commit and archive.pax_headers.get("comment") != commit:
            raise ValueError(f"Unexpected Git archive revision for {path.name}")
        return {member.name.split("/", 1)[1]: archive.extractfile(member).read()
                for member in archive if member.isfile()}


def supplement(catalog):
    cache = catalog.cache
    for ident, (repo, revision) in MANIFESTS.items():
        name, version = ident.split("@")
        entry = catalog.entries[ident]
        key = ("grammar-" if name == "tree-sitter-ql" else "pkg-") + name + ".tgz"
        # compare_archives and grammar_packages already checked npm integrity.
        source = cache.entries[key]
        npm = files(cache.directory / key)
        manifest = json.loads(npm["package.json"])
        if (manifest["name"], manifest["version"], manifest["license"]) != (name, version, entry.declared):
            raise ValueError("Unexpected npm declaration for " + ident)
        digest = hashlib.sha256(npm["package.json"]).hexdigest()
        url = f"https://raw.githubusercontent.com/{repo}/{revision}/package.json"
        cache.get("upstream-" + name + ".json", url, digest)
        entry.sources.update([source["url"], url])
        entry.notes.add("Verified package archive SHA-256 " + source["sha256"])
        entry.notes.add("Matching npm and upstream package.json SHA-256 " + digest)
        if name not in NOTICES:
            continue

        commit, pin, path = NOTICES[name]
        archive_url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
        upstream = files(cache.get("upstream-" + name + ".tgz", archive_url, pin), commit)
        notice = upstream[path]
        entry.sources.update([archive_url, f"https://raw.githubusercontent.com/{repo}/{commit}/{path}"])
        entry.notes.add("Upstream archive SHA-256 " + pin)
        entry.notes.add("Original upstream notice SHA-256 " + hashlib.sha256(notice).hexdigest())
        entry.notes.discard("Package declaration only. Original grant or copyright notice not located.")
        catalog.gaps.discard(ident + " has no verified package-specific grant in the checked sources.")
        upstream_version = json.loads(upstream["package.json"])["version"]
        if name == "boolbase":
            if upstream_version != version or npm["index.js"] != upstream["index.js"]:
                raise ValueError("Review boolbase implementation and version")
            entry.sources.add("https://github.com/fb55/boolbase/issues/3#issuecomment-719655921")
            label = "Upstream ISC license added after publication. The 1.0.0 index.js files match."
        elif name == "monaco-vscode-textmate-theme-converter":
            if len(npm) != 20 or not npm.items() <= upstream.items():
                raise ValueError("Review the Monaco converter source match")
            label = "Upstream MIT license added after publication. All 20 npm files match."
        elif name == "jinja-js":
            if npm["package.json"] != upstream["package.json"] or npm["lib/jinja.js"] == upstream["lib/jinja.js"]:
                raise ValueError("Review the Jinja source comparison")
            entry.sources.add("https://github.com/sstur/jinja-js/issues/11#issuecomment-159486063")
            label = "Later BSD-2-Clause text for reference. Same 0.1.8 manifest, different lib/jinja.js."
            catalog.gaps.add(ident + " declares BSD. The later upstream text accompanies changed code.")
        elif name == "tree-sitter-ql":
            if upstream_version != "0.22.5" or npm["grammar.js"] == upstream["grammar.js"]:
                raise ValueError("Review the QL grammar comparison")
            entry.sources.add("https://github.com/tree-sitter/tree-sitter-ql/issues/13#issuecomment-2098230464")
            label = "Later MIT text for reference. It accompanies the 0.22.5 grammar, which differs from 1.0.0."
        catalog.doc(entry, label, notice)
