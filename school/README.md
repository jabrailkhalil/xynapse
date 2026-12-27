# Xynapse Light

A classroom edition of Xynapse for Windows x64. Pick one of six tracks and start with a working file. The lessons and most of the editor interface are in Russian.

[Download Light](https://github.com/jabrailkhalil/xynapse/releases/tag/light-v1.108.1) · [Classroom guide](guide.html) · [Test results](VALIDATION.md) · [Full Xynapse IDE](https://github.com/jabrailkhalil/xynapse/releases/latest)

![The first launch of Xynapse Light in the Orbit theme](preview.png)

## First lesson

1. Install the setup package for the current user, or extract **the entire portable ZIP** into a writable folder and run `XynapseLight.exe`.
2. Select **Python → Привет, космос!**. Pick a folder or accept the suggested one. Each new copy gets a unique filename.
3. Press **Ctrl+F5** or the play button to save and run. Change the name and run it again. **Shift+F5** stops the current program. **Ctrl+Alt+H** returns to the lessons.

The first run needs no account, API key, downloads or system runtimes. The school tools ship as a built-in component. Xynapse Assistant, BVC, Continue and their profile setup are excluded from the Light binaries. The full edition remains available separately.

| Track | Included locally | Classroom scope |
| --- | --- | --- |
| Python | CPython 3.14.11 | Standard library, input, sibling modules, syntax check and Russian error hints. The embedded runtime omits pip and Tkinter. |
| JavaScript | Node.js 24.24.0 inside Electron | Console programs with UTF-8 input. |
| TypeScript | Node.js type stripping | Erasable types. The run command performs no type check. |
| C++17 | LLVM-MinGW, Clang 23.1.8, libc++, clang-format | One translation unit plus local headers. Shift+Alt+F formats the file. The convenience header `bits/stdc++.h` covers common standard headers. GNU-specific libraries are outside its scope. |
| SQL | SQLite 3.50.4 | A fresh in-memory database for each run. Include the setup SQL with the query. |
| HTML + CSS | Three self-contained examples | Opens the HTML file in the default browser. Save and refresh to view edits. |

## For school IT

Allow about 1 GB per extracted copy plus room for profiles, work and temporary files. Use the installer for managed computers or a separate portable copy per student. Keep the portable `data` folder next to the executable. Moving the entire directory preserves that profile. Copy student work before replacing a portable distribution.

The default lesson directory is `Documents\Xynapse Light` under the user's home, or `data\Projects` in Portable. Opening a local project first saves lesson copies there. The application stores recent files locally. Separate Windows accounts or separate portable profiles prevent students sharing the same history.

Run student code under a standard Windows account. The runner executes trusted local programs with that account's permissions. Workspace Trust helps prevent accidental execution. It provides no sandbox for untrusted submissions. A school may restrict running compiled programs from the temporary directory or launching an unsigned installer. Pilot the C++ lesson, file saving and the browser on a managed machine before deployment.

For an unattended install under the current user, run the following command from a folder containing the verified installer.

```powershell
.\XynapseLightSetup-x64-1.108.1.exe /CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART
```

The installer also accepts Inno Setup's `/ALLUSERS` switch for an administrator-managed install. It leaves PATH and file associations alone. Light uses its own profile, registration and executable. Automatic product updates, extension checks, experiments and editor telemetry are disabled by default. Schedule manual updates using the Light release tag. The classroom guide is available through the question mark on the home screen and as `Guide.html` beside the executable.

## Build and verify

Build tools require a Windows x64 development machine with Python 3.12+, Node.js, npm and PowerShell 7.4+. The build overlays the verified [Xynapse 1.108.1 binary distribution](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.1). It does not rebuild Electron from source. Use an empty `tmp/light` staging path. Run from the repository root.

```powershell
Push-Location school
npm ci --ignore-scripts --no-audit --no-fund
Pop-Location
python -B school/build.py
```

The [build script](build.py) pins SHA-256 digests for the base editor, [embedded Python](https://www.python.org/downloads/release/python-31411/), [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215), [Microsoft's MIT-licensed Russian translation](https://github.com/microsoft/vscode-loc/tree/1f1da543fbfa92484caffb835b13294d66878457) and [additional notices](notices.json). The workbench overlay checks each modification against the known build. Translation keys are matched by module, key and placeholders. Missing translations fall back to the source language. Existing licenses remain in the distribution.

Use `--base PATH` for a local copy of the exact official portable ZIP. `--mode stage` creates a testable distribution. `--mode lessons` refreshes the school module and guide during development. `--mode package` packages the existing stage. Release artifacts and SHA-256 checksums go in `out/Xynapse-Light-1.108.1`.

See [validation](VALIDATION.md) for reproduction commands, scope and limitations.
