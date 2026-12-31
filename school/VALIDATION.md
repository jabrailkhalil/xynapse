# Xynapse Light · local verification

## 1.108.10 · classroom reliability

These are local builds for Windows x64 and [Debian 13 amd64](LINUX.md#local-results-for-110810). The application and installer use the student's Windows account. Debian needs a system installation before students can start the editor.

### Final Windows results

The [individual GUI checks](test/classroom-results.json) cover 396 passing assertions in 42 launches on Windows 10 Pro x64. These are counts of checks across profiles. Some exercise the same behaviour in different distributions.

| How the editor launched | Launches | Assertions |
| --- | ---: | ---: |
| Installed executable with disposable desktop profiles | 23 | 209 |
| Installed executable with isolated portable profiles | 15 | 145 |
| Executable extracted from the final ZIP, with automatic profile discovery | 4 | 42 |
| Total | 42 | 396 |

Both the installed and ZIP builds recovered the exact unsaved UTF-8 Python program after a forced process exit. The test waited for a complete backup before ending the editor. Edits made since the last backup can still be lost.

The 40 document, execution and package tests, 8 Python session tests and 5 publication and rollback tests passed as a standard user. The terminal fixture checked input, process termination and cleanup. After the uninstaller ran, both sample files retained their original hashes. The temporary Windows accounts and their test profiles were removed.

The main Windows suite and its children ran on two logical processors. The separate clean-install smoke test ran before applying that limit. The sample with the most private committed memory for the editor processes measured 1,796 MiB across 11 processes. This was the largest of 284 samples collected at approximately two-second intervals while the editor was active. External interpreters and compilers were excluded. Windows RAM was uncapped. This measurement cannot establish the minimum physical memory for a school PC.

### Windows package checks

* The installer refused to write over a portable directory containing a pupil's program. The test then performed a clean current-user installation, opened Python, closed the untouched tab and uninstalled the editor. It installed 1.108.9, created a UTF-8 work sample, upgraded to 1.108.10 and compared its SHA-256 digest. The same check ran after uninstall.
* The installer used silent mode with shortcuts disabled. The UI checks used new profiles, an editor PATH containing Windows directories, an unreachable proxy and Chromium offline mode. The host retained its network connection.
* The ZIP test extracted the full distribution into a new directory containing spaces and Cyrillic. It let the application discover the adjacent `data` folder, without `--user-data-dir`, `--extensions-dir` or `VSCODE_PORTABLE`. The broader portable profile checks used an installed executable and a fresh `VSCODE_PORTABLE` directory.
* The first candidate passed 380 UI assertions across 38 launches. The final candidate changed three of the 5,761 Windows application files after the first run. The changes covered local Python package installation and C++ compilation.
* The final installed application and the ZIP each matched all 5,761 staged files by SHA-256. The application files total 692,046,114 bytes. All six workbench integrity checks passed.

| Final download | Bytes | SHA-256 |
| --- | ---: | --- |
| Windows installer | 195,215,630 | `06898a0a9382698907289092a06ba16a549b2330540c144a3356106828185259` |
| Portable ZIP | 266,176,499 | `8083d96d84a4483944a622266596793553e5d9e75eb89d9828b70ceea89c0983` |
| Debian package | 156,749,924 | `3554bde7999774d742440d6c51a430a99b3de6ca300904be302a836de9909148` |

### Specific failures covered

| Area | Regression exercise |
| --- | --- |
| Documents | Close the more recent of two Python tabs, switch back from JavaScript and recover the other open file. Cancel a pending run if its source was closed. Preserve a new draft when the intended path cannot be written. |
| Python | Paste two answers to successive `input()` calls while stepping. Finish printing 100,000 Cyrillic characters before announcing the next paused line. |
| Libraries | Install two wheels that share a namespace. Replace one distribution while retaining the other. Reject conflicting files and invalid archives. Cancel pip or simulate disk exhaustion and a locked directory during publication. |
| Offline installation | Supply a local wheel with a transitive direct HTTP dependency. The test endpoint received zero requests. The offline path still resolves adjacent wheels. The test applies to the IDE's local wheel command. The terminal runs the student's own commands. |
| C++ | Read and write files with Cyrillic and Chinese names using ordinary streams, including a build path with a literal percent sign. The compiled Windows program requests UTF-8 through its own manifest. |
| JavaScript and TypeScript | Run mixed-case Windows extensions using the bundled runtime. Read and print Cyrillic input. |
| SQL | Report the failing statement after line and block comments. Show a readable error for a NUL in a query. |
| HTML and CSS | Verify the URI handed to the browser API. Open an offline fixture in isolated Chromium, check Unicode, local styles, a JavaScript click and a CSS refresh. |

Separate checks ran 15 console examples, 3 HTML examples, the local guide and 25 browser wheel events. Windows hardware, management policies, browser associations, abrupt power loss and antivirus behaviour vary between schools. The Windows builds are unsigned. The editor runs trusted student programs with the signed-in user's permissions.

In the Windows pseudo-terminal stress test, some emoji appeared as replacement characters in the input echo, although the program received the original text. Forced terminal shutdown sometimes emitted an `AttachConsole failed` message from the terminal library after the child exited. No test program was left running.

### Debian 13

The [Linux report](LINUX.md#local-results-for-110810) covers clean installation, upgrade and an offline desktop session with two virtual CPUs, 2 GiB of RAM and the Chromium sandbox active. Selecting the wheel in the Russian GTK dialog and clicking **Установить** worked. Entering a full path with Ctrl+L and Enter in that dialog was inconsistent in the automated test. The built-in file picker accepted the full path.

## 1.108.9 · interactive terminal

The [Windows terminal checks](test/terminal-results.json) cover 78 assertions across eight launches of the installed editor using normal and portable profiles. The installer, application tests and uninstaller ran as a temporary standard Windows user. The desktop test processes used two logical CPUs. The test account and its Windows profile were removed afterwards.

The Start screen and a blank draft opened a real command prompt on demand. Python and g++ worked with only Windows directories on the original PATH. Switching to the prompt while Python waited for input preserved the running program. Stopping that program preserved the prompt. After exit, Ctrl+Backquote started a fresh session. The shell imported a wheel installed through the library menu. The restricted workspace rejected both the shell and Run.

The 22 document and runner tests, 8 Python session tests, Tk drawing and isolated wheel checks passed. The [Linux check](LINUX.md#local-results-for-11089) used a separate Debian 13 container. A single version label in the bundled guide was corrected after the GUI runs. All other application files matched their tested versions.

To reproduce the focused Windows suite, use the commands at the bottom with the 1.108.9 packages and add `-TerminalOnly` to `standard.ps1`. The broader 305-check matrix below belongs to 1.108.8.

## 1.108.8 · previous release

The Windows installer, portable ZIP and Debian package are local builds. The [desktop results](test/results.json) list the individual checks, including repeated checks on different profiles. See [Debian checks and installation](LINUX.md) for the separate Linux run.

### Windows 10 Pro x64, build 19045

The current-user installer ran under a temporary local Windows account. The test verified that the account had no administrator role. The test process and the programs it launched were assigned two logical processors. This test did not cap Windows memory. The installer used its silent mode with shortcuts disabled. The uninstaller ran under the same account. The test account and its Windows profile were removed afterwards.

The Windows UI run used Playwright 1.56.1, a system-only editor PATH, a loopback proxy and Chromium offline mode. It left the host network connected. Both profile types used the installed binaries. The portable tests set `VSCODE_PORTABLE` to an empty writable directory and checked where files and settings were saved. All 5,758 application files in the installation and the separate ZIP matched the stage by SHA-256. The ZIP contains an empty `data` directory.

### 305 checks across 33 editor launches

| Scenario | Desktop | Portable profile |
| --- | ---: | ---: |
| Python stepping, variables, input, continue, console, restart and stop | 12 | 12 |
| Install a local wheel through the menu, import it and draw with Turtle | 9 | 9 |
| Whole-window zoom, editor font controls and Russian labels | 9 | 9 |
| Text size persistence and reset on restart | 3 | 3 |
| Open a Python file with a Cyrillic name and run it twice | 8 | 8 |
| New window, edited main.py, Ctrl+F5 and a fresh Python draft | 6 | 6 |
| Explicit restriction on empty windows | 5 | — |
| Windows Internet zone marker on a standalone file | — | 5 |
| First launch, untouched draft and exit | 6 | — |
| Run menu, terminal visibility, stop and repeat | 7 | — |
| Cancel, save or discard changes and return to Start in the same window | 16 | 16 |
| Restart after saving from the close prompt | 5 | 5 |
| Exit with unsaved Python code | 6 | 6 |
| Restore the unsaved draft | 3 | 3 |
| Controls, tooltips, shortcuts, languages, open, save and run | 24 | 24 |
| Blank tabs, file name collisions, narrow windows and dialog cancellation | 17 | 17 |
| Restore the last saved file | 5 | 5 |
| Start screen, keyboard, input, diagnostics, formatting and themes | 24 | — |
| Untrusted project blocks execution | 4 | — |
| First run without opening a folder | 8 | — |

The checks include widths from 640 to 1440 pixels. The full portable run used software rendering. Other runs used system graphics. The single-file and restricted-mode scenarios kept Workspace Trust enabled. The general project fixture and the separate terminal fixture used a test-only trust override for their generated code. No launch shortcut in the distribution uses it.

### Runtime checks

* All 22 document and runner tests and all 8 Python session tests passed. The Python checks include multiline console input, user-defined objects, error display, stopping and importing local modules.
* The terminal fixture exercised UTF-8 input, errors, infinite loops, Stop, changing programs, temporary C++ files and late document requests. It verified that both `untitled:Untitled-875109` and `untitled:/Untitled-875110` stay clean when a provider requests them after the tab has gone.
* Tk 9.0.5 drew a square. A generated wheel installed in an isolated profile, imported on the next run and remained absent in a second profile. The offline exercise used a workbench picker. A separate online check fetched the compatible `colorama==0.4.6` wheel from PyPI into disposable storage.
* Separate checks with standard permissions covered 15 console examples, 3 HTML examples, the offline guide and 25 browser wheel events. Test examples are excluded from the editor.

### Issues found during testing

The first compact compiler package lacked some transitive headers from `windows.h`. The updated list includes the missing headers. Regression tests compile a Win32 console program and threaded C++17 code.

On two logical processors, discarding a JavaScript draft could leave an empty dirty tab. A late TypeScript request could add a leading slash to the draft URI. The test reproduced this on the earlier build. The editor now recognizes both generated forms and preserves ordinary file paths. The exit test also waits for the window to close on its own and reports blocking dialogs. It sends no input after the exit shortcut.

Two desktop scenarios required a fresh run of the same installer. On the first attempt the automated browser reported an 879-pixel Start frame inside a 1,318-pixel editor. The driver now waits for the frame to load, checks that the two sizes agree and verifies the pointer is over Python before clicking once. In the relaunch test Chromium logged that it could not write its automation port file. The driver now verifies and clears that specific stale file before relaunching the temporary profile. The results list identifies the repeated scenarios.

A separate diagnostic launch with two independent copies of the same version running concurrently completed the discard check but logged `Error mutex already exists`. The basic matrix launches one profile at a time. This observation concerns simultaneous independent instances, including test tools that run a second copy in the same Windows session.

## Size and test limits

| Windows edition | 1.108.7 | 1.108.8 |
| --- | ---: | ---: |
| Extracted application, bytes | 892,708,893 | 692,027,831 |
| Portable ZIP, bytes | 298,941,653 | 266,169,185 |
| Built-in extensions | 91 | 25 |
| Electron locale files | 55 | 2 |

The extracted application is 22.5% smaller. This measures file sizes. The editor starts the Python console, debugger and package installer on demand.

During the main two-processor Windows run, 236 samples taken about two seconds apart recorded up to 1,581 MiB of private committed memory for the installed XynapseLight.exe processes combined. The largest sample covered 11 processes. Sampling included startup, editing, multiple languages and shutdown. It excluded external Python and compiler processes. This metric differs from physical RAM in use. It cannot establish a minimum RAM requirement or guarantee performance on an old computer.

The Windows package is unsigned. School software policies may block execution from temporary folders. Physical school PCs, a managed deployment, installer upgrades, browser associations, crash recovery and power loss were outside this test. Draft recovery was tested after a normal exit. Windows includes a C++ console toolkit and supports compatible Python wheels. Classroom programs run with the student's permissions.

## Reproduce

Follow the [staging instructions](README.md#build-and-verify). Keep the clean stage in `tmp/next` until the package verification is complete. Use a standard Windows account, a writable checkout, PowerShell 7.4+, Node, Python and a local Playwright installation with Chromium. Adjust the installed directory if necessary. Run the tests sequentially. Desktop profiles and reports are created in `tmp/qa`.

```powershell
$install = "$env:LOCALAPPDATA\Programs\Xynapse Light"
$code = Join-Path $install 'XynapseLight.exe'
$pw = (Resolve-Path .\node_modules\playwright).Path
python -B school/test/verify.py "$install"
$zip = 'out/Xynapse-Light-1.108.10/Xynapse-Light-portable-win32-x64-1.108.10.zip'
python -B school/test/verify.py --portable $zip
.\school\test\standard.ps1 -Code $code -Playwright $pw -TwoCpus -Archive $zip -CrashRecovery
python -B school/test/matrix.py tmp/qa --archive --crash
node school/test/lessons.cjs $code $pw
node school/test/wheel.cjs $code $pw
$env:XY_TEST_PLAYWRIGHT = $pw
node --test school/test/html.test.cjs
```

Use an empty `tmp/qa` folder for the matrix. The `-CrashRecovery` test waits for a verified local backup, terminates only the test process tree and reopens its disposable profile. Omit that switch and `--crash` to skip it. The separate pre-upgrade launch uses `simple.ps1 -Factory -UseSystemGraphics`. Pass `--fresh` to the matrix when including that extra run.
