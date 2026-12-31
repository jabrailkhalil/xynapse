"""Build Xynapse Light for Windows x64. Usage and source provenance are in README.md."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import shutil
import subprocess
from urllib.request import urlretrieve
from zipfile import ZIP_DEFLATED, ZipFile

from toolchain import install_cpp
from kumir_distribution import install_windows, verify_windows
from light_modules import keep_file
from python_runtime import prepare
from edition import apply, previous
from workbench import APP_ID, configure, read

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
TMP = ROOT / "tmp"
STAGE = TMP / "next"
VERSION = read(HERE / "package.json")["version"]
OUT = ROOT / "out" / f"Xynapse-Light-{VERSION}"
BASE = "Xynapse-portable-win32-x64-1.108.1.zip"
PYTHON = "python-3.14.11-embed-amd64.zip"
LLVM = "llvm-mingw-20261215-ucrt-x86_64.zip"
LOC = "https://raw.githubusercontent.com/microsoft/vscode-loc/1f1da543fbfa92484caffb835b13294d66878457/"
PORTABLE = f"Xynapse-Light-portable-win32-x64-{VERSION}.zip"
SETUP = f"XynapseLightSetup-x64-{VERSION}.exe"
INPUTS = {
    BASE: (f"https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/{BASE}",
           "4ce87ade3799a22f63f04dcef0aecebbb9c43e39c04b975c87de7bd19c05082f"),
    PYTHON: (f"https://www.python.org/ftp/python/3.14.11/{PYTHON}",
             "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"),
    LLVM: (f"https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/{LLVM}",
           "3a8a99a53ba23f48e8f9c41214e3170a97aeb1b0b7d9dd2eb4e2c514669a2797"),
    "ru.json": (LOC + "i18n/vscode-language-pack-ru/translations/main.i18n.json",
                "5fb02ef9546f3cd93a682aada94c6095d3668481059fe0bb360922817500fbbc"),
    "ru-license.md": (LOC + "LICENSE.md",
                      "d8428ce0697ff754457dbebb25ff82da1a7f95b281f4fef4cc0cd2fa4586a144"),
}
NOTICES = read(HERE / "notices.json")
INPUTS.update(NOTICES)


def digest(file):
    h = sha256()
    with file.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            h.update(block)
    return h.hexdigest()


def fetch(name, local=None):
    url, expected = INPUTS[name]
    file = local or (TMP / name)
    if not file.exists() and not local:
        print(f"Downloading {name}", flush=True)
        part = file.with_suffix(file.suffix + ".part")
        urlretrieve(url, part)
        if digest(part) != expected:
            raise ValueError(f"Bad download: {name}")
        part.replace(file)
    if digest(file) != expected:
        raise ValueError(f"Incorrect SHA-256 for {file}")
    return file


def stage(base):
    if STAGE.exists():
        raise FileExistsError(f"Use an empty staging directory. Move {STAGE} first.")
    TMP.mkdir(exist_ok=True)
    inputs = {n: fetch(n, base if n == BASE else None) for n in INPUTS}
    app = STAGE / "resources/app"
    print("Unpacking verified base without the full-edition plugin", flush=True)
    with ZipFile(inputs[BASE]) as z:
        for info in z.infolist():
            if not info.is_dir() and keep_file(info.filename) and not info.filename.startswith("data/"):
                z.extract(info, STAGE)
    configure(app, inputs["ru.json"])
    for suffix in ["", ".cmd"]:
        old = STAGE / "bin" / ("xynapse" + suffix)
        text = old.read_text("utf-8").replace("Xynapse.exe", "XynapseLight.exe")
        text = text.replace('NAME="Xynapse"', 'NAME="XynapseLight"').replace('"xynapse"', '"xynapse-light"')
        text = text.replace(".xynapse-server", ".xynapse-light-server")
        new = old.with_name("xynapse-light" + suffix)
        new.write_text(text, encoding="utf-8", newline="\r\n" if suffix else "\n")
        old.unlink()
    manifest = STAGE / "Xynapse.VisualElementsManifest.xml"
    xml = manifest.read_text("utf-8").replace("Code - OSS", "Xynapse Light")
    manifest.rename(STAGE / "XynapseLight.VisualElementsManifest.xml").write_text(xml, encoding="utf-8")
    exe = (STAGE / "Xynapse.exe").rename(STAGE / "XynapseLight.exe")
    edit = HERE / "node_modules/rcedit/bin/rcedit-x64.exe"
    subprocess.run([edit, exe, "--set-version-string", "FileDescription", "Xynapse Light",
                    "--set-version-string", "ProductName", "Xynapse Light",
                    "--set-version-string", "InternalName", "XynapseLight",
                    "--set-version-string", "OriginalFilename", exe.name], check=True)

    print("Installing bundled runtimes", flush=True)
    with ZipFile(inputs[PYTHON]) as z:
        z.extractall(app / "school/python")
    install_cpp(inputs[LLVM], app / "school/cpp")
    extras(app, inputs)
    shutil.copyfile(inputs["ru-license.md"], app / "school/Localization-LICENSE.md")
    shutil.copyfile(HERE / "NOTICE", STAGE / "NOTICE")
    prepare(STAGE)
    install_editor()
    apply(STAGE, VERSION)
    for js in (app / "out/main.js", app / "out/vs/workbench/workbench.desktop.main.js"):
        subprocess.run(["node", "--check", js], check=True)
    print(f"Ready at {exe}", flush=True)


def extras(app, inputs):
    cpp = app / "school/cpp"
    (cpp / "include/bits").mkdir(exist_ok=True, parents=True)
    shutil.copyfile(HERE / "umbrella.h", cpp / "include/bits/stdc++.h")
    notices = cpp / "notices"
    notices.mkdir(exist_ok=True)
    for name in NOTICES:
        shutil.copyfile(inputs[name], notices / name)
    with ZipFile(inputs[LLVM]) as z:
        (notices / "libffi-LICENSE.txt").write_bytes(z.read(Path(LLVM).stem + "/python/share/libffi/LICENSE.txt"))


def install_editor():
    install_windows(STAGE)
    target = STAGE / "resources/app/extensions/xynapse-school"
    target.mkdir(parents=True, exist_ok=True)
    for file in sorted((HERE / "extension").iterdir()):
        if not file.is_file() or file.suffix not in {".js", ".css", ".py", ".json"}:
            continue
        if file.suffix == ".js":
            subprocess.run(["node", "--check", file], check=True)
        if file.suffix == ".json":
            read(file)
        shutil.copyfile(file, target / file.name)
    shutil.copyfile(HERE / "guide.html", STAGE / "Guide.html")
    practice = HERE / "practice"
    with ZipFile(STAGE / "Kumir-Practice.zip", "w", ZIP_DEFLATED) as z:
        for p in sorted(practice.rglob("*")):
            if p.is_file() and (p == practice / "index.html" or p.suffix in (".kum", ".fil")):
                if p.suffix == ".kum" and not p.read_bytes().startswith(b"\xef\xbb\xbf"):
                    raise ValueError(f"Missing KuMir encoding marker in {p}")
                z.write(p, p.relative_to(practice))
        if len(z.namelist()) != 19:
            raise ValueError("Incomplete KuMir practice files")


def portable():
    with ZipFile(OUT / PORTABLE, "w", ZIP_DEFLATED, compresslevel=6) as z:
        z.mkdir("data/")
        for file in sorted(STAGE.rglob("*")):
            if file.is_file():
                z.write(file, file.relative_to(STAGE))
    print("Portable ready", flush=True)


def installer():
    wizard = TMP / "wizard"
    wizard.mkdir(exist_ok=True)
    text = (ROOT / "vscode/build/win32/wizard.ps1").read_text("utf-8")
    text = text.replace("'Xynapse'", "'Xynapse Light'").replace("'Segoe UI', 22,", "'Segoe UI', 18,")
    (wizard / "draw.ps1").write_text(text, encoding="utf-8")
    subprocess.run(["pwsh", "-NoProfile", "-File", wizard / "draw.ps1", "-Destination", wizard], check=True)
    iscc = HERE / "node_modules/innosetup/bin/ISCC.exe"
    subprocess.run([iscc, "/Q", f"/DLightVersion={VERSION}", f"/DAppGUID={APP_ID}", f"/O{OUT}",
                    f"/F{Path(SETUP).stem}", HERE / "light.iss"], check=True)
    print("Installer ready", flush=True)


def package():
    verify_windows(STAGE / "resources/app/school/kumir2")
    if f"Версия {VERSION}<" not in (HERE / "guide.html").read_text("utf-8"):
        raise ValueError("Update the version in the classroom guide before packaging.")
    if (STAGE / "Guide.html").read_bytes() != (HERE / "guide.html").read_bytes():
        raise ValueError("Refresh the classroom guide in the stage before packaging.")
    if (STAGE / "data").exists() or (STAGE / "resources/app/extensions/xynapse-assistant").exists():
        raise ValueError("Dirty staging area")
    school = STAGE / "resources/app/extensions/xynapse-school"
    if any((school / old).exists() for old in ("lessons.js", "helpers.js")) or any(school.glob("*.code-snippets")):
        raise ValueError("Outdated school module. Start from a clean stage.")
    if read(school / "package.json")["version"] != VERSION or read(STAGE / "resources/app/product.json")["version"] != VERSION:
        raise ValueError("Staged build has a different version.")
    OUT.mkdir(exist_ok=True, parents=True)
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(lambda job: job(), (portable, installer)))
    for name in ("Guide.html", "Kumir-Practice.zip"):
        shutil.copyfile(STAGE / name, OUT / name)
    checks = "".join(f"{digest(OUT / name)}  {name}\n" for name in [SETUP, PORTABLE, "Guide.html", "Kumir-Practice.zip"])
    (OUT / "SHA256SUMS.txt").write_text(checks, encoding="utf-8", newline="\n")
    print(checks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, help="Local copy of the exact official portable ZIP")
    parser.add_argument("--light", type=Path, help="Verified Light 1.108.1 portable ZIP in place of the full base")
    parser.add_argument("--refresh", action="store_true", help="Refresh only the UI on an existing developer stage")
    parser.add_argument("--mode", choices=["all", "stage", "package", "editor"], default="all")
    args = parser.parse_args()
    if args.light and args.mode in ("all", "stage"):
        previous(args.light, STAGE, args.refresh)
        shutil.copyfile(HERE / "NOTICE", STAGE / "NOTICE")
        prepare(STAGE)
        install_editor()
        apply(STAGE, VERSION)
    elif args.mode in ("all", "stage"):
        stage(args.base)
    if args.mode == "editor":
        install_editor()
    if args.mode in ("all", "package"):
        package()
