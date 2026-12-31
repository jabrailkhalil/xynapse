# Xynapse Light

A classroom editor for Windows x64 and [Debian 13 x86-64](LINUX.md). Light 1.108.10 keeps the original Orbit start screen, file explorer and search. Each language button creates a blank document. Hover over the editor controls to see their names and shortcuts.

[Download Light 1.108.10](https://github.com/jabrailkhalil/xynapse/releases/tag/light-v1.108.10) · [Classroom guide](guide.html) · [Local test results](VALIDATION.md) · [Full Xynapse IDE](https://github.com/jabrailkhalil/xynapse/releases/latest)

![The first launch of Xynapse Light in the Orbit theme](preview.png)

[Text size example from 1.108.8](editor.png) · [Run menu](run-menu.png) · [Python step and variables](steps.png) · [Python in the classroom](CLASSROOM.md) · [Install on Linux](LINUX.md)

## Start coding

1. On Windows, install the setup package for the current user, or extract **the entire portable ZIP** into a writable folder and run `XynapseLight.exe`.
2. On **Начало**, choose a language or click **Открыть файл**. Type your program. Click **Запустить** or press **Ctrl+F5** to save and run. Use the small arrow next to **Запустить** to show the program output or stop the running program. The terminal opens below the code. **Shift+F5** stops the program.
3. Use **Ctrl+N**, **Ctrl+O** and **Ctrl+S** to create, open and save a file. **Ctrl+Shift+S** chooses its location. **Ctrl+Alt+H** returns to the start screen.

Click **Терминал** beside **Начало** at the bottom of the window, use **Запустить → Открыть терминал**, or press **Ctrl+Backquote** (**Ctrl+Ё**). The command prompt opens on demand. A saved program opens it in the file's directory. A blank draft uses its project folder. Use the same button to return to the shell after running a program. **Shift+F5** stops the program and leaves the shell alone. Type `exit` to end the shell.

Windows starts Command Prompt with the bundled Python and C++ tools on its own PATH. Try `python main.py` after saving. Debian starts Bash and uses `python3 main.py`. Both can import libraries installed from the Run menu. The prompt runs commands with the current account's normal permissions in a trusted local window. It does not grant administrator privileges.

**Ctrl+wheel** zooms the entire window, including the menus and output. Use **−** and **+** above the editor to change just the code by ten percentage points at a time. Click the percentage to return to the configured font size. The text size is saved in the current profile.

Open a local program and press **Запустить** or **Ctrl+F5**. The first click saves any changes and runs the program. Opening a file by itself never sends it to the runner.

Light names new programs `main.py`, `main.js`, `main.ts`, `main.cpp`, `query.sql` or `index.html`. If a name is taken, Light uses a number such as `main-2.py`. Existing files keep their names.

Click the language name above the editor to return to the last open file in another language or start an empty draft. Switching keeps any edits in their original tab. Changing the language never converts the program.

Use the tab’s close button or **Ctrl+W** to close a file. Closing the last code tab returns to **Начало** in the same window. Choose **Последний файл** to reopen the last saved file. Cancel a close prompt to keep the draft. Choosing **Не сохранять** discards the edits. The Windows close button exits the application. When reopening the same profile, Light can restore a draft after a normal window exit. Save a file before switching computers or profiles.

On Windows, all six runtimes work offline without accounts or API keys. The Debian package installs the required system dependencies through APT. The school tools ship as a built-in component. Xynapse Assistant, BVC, Continue and their profile setup are excluded from the Light binaries. The full edition remains available separately.

| Track | Included locally | Classroom scope |
| --- | --- | --- |
| Python | CPython 3.14.11 | Standard library, input, sibling modules, syntax checking and localized diagnostics. Includes turtle, Tkinter, Tk 9.0.5 and pip 26.3 on Windows. |
| JavaScript | Node.js 24.24.0 inside Electron | Console programs with UTF-8 input. |
| TypeScript | Node.js type stripping | Erasable types. The run command performs no type check. |
| C++17 | LLVM-MinGW, Clang 23.1.8, libc++, clang-format | One translation unit plus local headers. Shift+Alt+F formats the file. The convenience header `bits/stdc++.h` covers common standard headers. On Windows, Run requests UTF-8 for filenames in the compiled program. The Windows kit includes core Win32 headers and omits the full Windows SDK and GNU-specific libraries. |
| SQL | SQLite 3.50.4 | A fresh in-memory database for each run. Include the setup SQL with the query. |
| HTML + CSS | HTML and CSS editing | Opens the HTML file in the default browser. Save and refresh to view edits. |

## Python tools

Open the arrow next to **Запустить**. The first click on the main button still saves and runs the program.

| Task | Control |
| --- | --- |
| Pause on the first line and step through the saved file | **Запустить по шагам** or **F6**. Press **F6** again or press **Enter** in the paused terminal. |
| Inspect the current variables | **Переменные** or **F7** during a session. The values appear next to the highlighted line and in the terminal. |
| Finish without stopping on each line | **Продолжить до конца**. Press **Shift+F5** to stop. |
| Try an expression | **Консоль Python**. The session keeps variables until restart. A regular Run starts a fresh process. |
| Draw a picture | Use `import turtle` in a normal program. End with `turtle.done()` to keep the drawing visible. |
| Add a library | **Установить библиотеку…** accepts a PyPI project name, an exact version such as `colorama==0.4.6`, or a local wheel. |

The installer accepts compatible wheels. Place dependency wheels beside the main wheel for offline use. The files go in the current user's Light storage. A new run or console restart picks them up. Students sharing one portable data directory share its libraries. Install only packages you trust. Source builds and packages that require executing .pth startup scripts are outside this workflow.

The Run menu prepares packages in a temporary directory before switching the profile to the new set. This preserves sibling modules when two packages share a Python namespace. Keep free space for the staged update, especially on removable drives. A cancelled download or a broken wheel leaves the current libraries in place.

## For school IT

Windows needs about 692 MB per extracted copy plus room for profiles, work and temporary files. Use the installer for managed computers or a separate portable copy per student. Keep the portable `data` folder next to the executable. Moving the entire directory preserves that profile. Copy student work before replacing a portable distribution.

The first save or run of a draft uses a trusted local project folder, if open. Otherwise, Light uses `Documents\Xynapse Light` under the user's home, or `data\Projects` in Portable. The application stores recent files locally. Use separate Windows accounts or separate portable profiles to keep each student's history private.

When Windows opens a single supported local program without a project, Light uses the trust setting for empty windows. The editor does not add the file or its parent to the list of trusted locations. The shortcut skips remote URIs, symbolic links, files with a Windows zone marker and explicit restrictions. A local file with no zone marker can still come from someone else. The editor cannot establish authorship. Check the source before running it.

For a restricted project, **Управление доверием** opens the standard workspace controls. Review the project before granting trust and run the program again yourself.

Run student code under a standard Windows account. The runner executes trusted local programs with that account's permissions. Workspace Trust helps prevent accidental execution. It provides no sandbox for untrusted submissions. A school may restrict running compiled programs from the temporary directory or launching an unsigned installer. Pilot C++ compilation, file saving and the browser on a managed machine before deployment.

For an unattended install under the current user, run the following command from a folder containing the verified installer.

```powershell
.\XynapseLightSetup-x64-1.108.10.exe /CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART
```

The installer also accepts Inno Setup's `/ALLUSERS` switch for an administrator-managed install. It leaves PATH and file associations alone. Light uses its own profile, registration and executable. Automatic product updates, extension checks, experiments and editor telemetry are disabled by default. The keyboard and button reference is available as `Guide.html` beside the executable.

## Build and verify

Build tools require a Windows x64 development machine with Python 3.12+, Node.js, npm and PowerShell 7.4+. The build overlays the verified [Xynapse 1.108.1 binary distribution](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.1). It reuses the supplied Electron binary. Start without a `tmp/next` staging directory. Run from the repository root.

```powershell
Push-Location school
npm ci --ignore-scripts --no-audit --no-fund
Pop-Location
python -B school/build.py
```

The [build script](build.py) pins SHA-256 digests for the base editor, [embedded Python](https://www.python.org/downloads/release/python-31411/), [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215), [Microsoft's MIT-licensed Russian translation](https://github.com/microsoft/vscode-loc/tree/1f1da543fbfa92484caffb835b13294d66878457) and [additional notices](notices.json). The workbench overlay checks each modification against the known build. Translation keys are matched by module, key and placeholders. Missing translations fall back to the source language. Existing licenses remain in the distribution.

Use `--base PATH` for the official full portable ZIP. To reuse a verified Light 1.108.1 ZIP with its offline runtimes, run the following commands. Use a fresh stage when changing the base or runtimes.

```powershell
python -B school/build.py --mode stage --light out/Xynapse-Light-1.108.1/Xynapse-Light-portable-win32-x64-1.108.1.zip
python -B school/build.py --mode package
```

From the [pinned Russian translation](ru-extensions.json), the school edition packages 21 extension translations and seven runtime bundles. See the [localization license](Localization-LICENSE.md). The [localization script](localization.py) checks placeholders for package labels and [workbench overrides](ru-core.json) before packaging. The bundled resources work offline. Native interpreter output, names of programming languages and some third-party messages may appear in English.

The [runtime builder](python_runtime.py) checks the official CPython archive hashes before extracting Tcl/Tk, turtle and pip. [Module filters](light_modules.py) limit both Windows build paths to the same set of 25 extensions. The compiler retains libc++, compiler intrinsics, the headers in [cpp-headers.txt](cpp-headers.txt) and the libraries linked by the classroom compiler. Refreshing existing editor scripts does not add missing runtime files. Build a fresh stage after a module or header change.

The [edition script](edition.py) registers [native file actions](file-actions.js). [Additional styles](file-actions.css) cover the Run button and text size controls. The [start screen](extension/home.js) uses the original artwork. Add `--refresh` to the staging command to reapply it during development. The installer, portable archive, guide and SHA-256 checksums go in `out/Xynapse-Light-1.108.10`.

See [validation](VALIDATION.md) for reproduction commands, scope and limitations.
