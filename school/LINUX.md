# Xynapse Light for Debian 13

This package targets Debian 13 on x86-64 desktops. The editor runs in a student account. A school administrator installs it once for all users.

## Install

Place the package and its SHA-256 file in the same folder and run the commands below.

```sh
sha256sum -c xynapse-light_1.108.12_amd64.deb.sha256
sudo apt install ./xynapse-light_1.108.12_amd64.deb
```

APT supplies the desktop libraries, Python 3, Tk, pip, g++ and clang-format. A network connection or a local Debian mirror may be needed for installation. The installed files occupy about 412 MB before system dependencies and student data.

Start **Xynapse Light** from the desktop application menu or run `xynapse-light` in a student account. The application opens HTML documents with the default browser. Ensure the school image includes one. Programs execute with the permissions of that account. The Chromium sandbox protects the editor's renderer. Student code can still read and write files accessible to the student.

Linux uses the system Python and C++ toolchain. The bundled KuMir 2 compiler, VM and desktop editors use Debian Qt 5. The quick actor panel also uses system Python. JavaScript and TypeScript use the Node runtime in Electron. The **Установить библиотеку** command installs Python wheels in the student's own profile. To work offline, provide the wheel and any dependency wheels for the installed Python version and CPU architecture in the same folder.

The Linux launcher selects Russian for Electron dialogs by default. It leaves the keyboard layout and the student's locale environment in place. An explicit `--locale` option takes precedence. The Light extension's own labels are in Russian.

## KuMir 2

The package includes a build of [KuMir 2 at 8cb7757cb1e4](https://github.com/a-a-maly/kumir2/tree/8cb7757cb1e4231920dcd3640054e17fda8a2047). Three local patches silence debug tracing, read unmarked UTF-8 sources and correct Robot field boundaries and Cyrillic labels. The full editors require X11 or XWayland. The application installs its own private executables. It leaves any existing system KuMir installation intact.

Read `/opt/xynapse-light/resources/app/school/kumir2/source/README.md` for source, licenses and the build recipe. Run `python3 -I -B /opt/xynapse-light/resources/app/school/kumir2/source/verify.py` under a graphical session to check the installed component. It tests the compiler, diagnostics, program input, fields and course references.

## Build

The [component recipe](vendor/kumir2-linux/README.md) is also in the repository. Download the pinned source archive linked there as `kumir2.orig.tar.gz` beside `build.sh` on Debian. The script checks its SHA-256 before extraction. Run the build as an ordinary user.

Place the verified KuMir component archives `data.tar.gz` and `control.tar.gz` under `tmp/kumir-origin-linux`. The packaging script pins both digests in [kumir_distribution.py](kumir_distribution.py). When rebuilding the component with the included recipe, expect paths and tool versions to affect checksums. Verify the outputs before updating those pins.

Run the [Windows staging procedure](README.md#build-and-verify) through the stage step. Keep the clean stage at `tmp/next` and run the following command at the repository root with Python 3.12 or newer.

```sh
python -B school/linux.py
```

The output goes to `tmp/linux-light`. The builder verifies the SHA-256 digests of the [Electron 45.8.2 Linux x64 release](https://github.com/electron/electron/releases/tag/v45.8.2) and the [VSCodium 1.143.17232 Linux x64 release](https://github.com/VSCodium/vscodium/releases/tag/1.143.17232). It uses the Xynapse workbench and common extensions, the matching Electron engine and selected Linux Node-API modules with their JavaScript bindings and licenses. The distribution includes the Linux ripgrep binary, a module list and source URLs in `/opt/xynapse-light/NOTICE`.

The package installs a launcher, a desktop entry, an icon and the application under `/opt/xynapse-light`. It includes Electron's sandbox helper with its normal root-owned setuid mode. It contains no package installation hooks. Windows executables, compilers, user profiles and personal files are excluded.

For an offline rebuild, supply the original Linux package from 1.108.9. The builder checks its pinned SHA-256 digest and the upstream versions. It reads only Electron, native modules and ripgrep from that package. The editor, extensions, guides and metadata come from the current clean stage.

```sh
python -B school/linux.py --offline-runtime out/Xynapse-Light-1.108.9/xynapse-light_1.108.9_amd64.deb
```

## Validate

Run these checks as an ordinary account after installation, from a checkout of this repository. On an existing graphical desktop omit `xvfb-run -a`. Headless systems need the Debian `xvfb` and `xauth` packages for this test.

```sh
xvfb-run -a python3 -I -B school/test/linux_runtime.py
```

The test exercises native libraries, ripgrep, an interactive terminal, offline wheel installation and recovery, Python, JavaScript, TypeScript, SQLite, C++17 and a Tk turtle drawing. It checks errors in all five console languages, a stepped loop, intermediate and final variables, separate streams for debugger commands and multiline input, and a stateful Python console. The temporary folder includes spaces and Cyrillic characters.

## Reproduce the offline desktop test

Run the following Bash commands from the repository root on an x86-64 Docker host. The disposable container needs network access for Debian packages. The QEMU guest has no network interface except loopback. It boots a stock Debian kernel with two virtual CPUs, 2 GiB of RAM, a read-only application tree and a virtual 1280 × 800 Openbox desktop. The IDE runs as a regular student. No host paths or privileged container options are needed.

```sh
(
  set -eu
  package=out/Xynapse-Light-1.108.12/xynapse-light_1.108.12_amd64.deb
  (cd "$(dirname "$package")" && sha256sum -c "$(basename "$package").sha256")
  id=$(docker run --rm -d --memory=5g --cpus=3 debian:13-slim sleep 2400)
  trap 'docker stop --timeout 2 "$id" >/dev/null' EXIT
  docker cp "$package" "$id:/tmp/light.deb"
  for file in linux_runtime.py linux_gui.py linux_vm.sh packages.test.cjs; do
    docker cp "school/test/$file" "$id:/tmp/$file"
  done
  docker exec "$id" bash /tmp/linux_vm.sh
)
```

Look for `XY_GUEST_PASSED`. The test uses the installed launcher, Chromium's local debugging protocol and normal keyboard and mouse events. These test options only exist in the disposable VM. Software emulation tests functionality under constrained resources. It cannot predict startup speed on school hardware.

For the additional [Robot comparison](test/linux-kumir.cjs), install Node 20 or later on the test machine and run `xvfb-run -a node school/test/linux-kumir.cjs` as a regular user from a writable checkout. This compares the full exported field and coordinates on 24 cases. The Windows rc11 command line lacks the field export option used here.

To compare the native GTK file chooser with the editor's built-in dialog, repeat the test in a fresh container and replace the final command with `docker exec -e XY_TEST_SIMPLE_DIALOG=1 "$id" bash /tmp/linux_vm.sh`. This option changes only the disposable student's profile.

## Local results for 1.108.12

The final package installed and reinstalled on Debian 13 amd64. An offline desktop guest with two virtual CPUs and 2 GiB of RAM ran Light as UID 1000. It ran a console program and a Robot exercise, opened the bundled classic editor with the active source and field, and released the temporary field on exit. The terminal, interactive input, local wheel upgrade and renderer sandbox checks passed. See the [test report](test/light-112.md) for scope and known differences.

## Local results for 1.108.11

Debian 13 amd64 installed the package from scratch and reinstalled it. Upgrading from 1.108.9 also preserved a student file. Python 3.13.5, g++ 14.2 and Electron's Node runtime passed the checks above under UID 1000. The installed library helper installed a local wheel, upgraded it, reinstalled it, rejected a damaged archive and retained both the working version and unrelated files. The shell and Python runner imported the installed library. The debugger received three control commands while the program read two lines of input and returned the expected answer.

All five library tests passed with the installed extension. They cover simultaneous installations, shared package directories, dependency wheels, conflicting and identical files, cancellation, a missing interpreter and damaged packages. The direct-URL dependency fixture recorded zero HTTP requests in offline mode. All 3,295 files in the Debian payload were root-owned. The packaged school extension matched the clean stage byte for byte.

The final package also passed a complete offline session on the virtual Openbox desktop. The stock launcher opened `main.py` in a lesson folder with spaces, Cyrillic characters and an ampersand. The kernel reported seccomp filtering and `NoNewPrivs` for the renderer. The integrated Bash prompt started in the lesson folder, found g++, kept `LANG=C.UTF-8` and printed the decimal value `1.5`. A local wheel installed with pip was available to the next Python run. Switching to Bash during `input()` preserved both sessions. Returning to the program and entering 33 produced `Ответ 42 75`. After exit, Ctrl+Backquote started a fresh shell. The original source was unchanged.

Choosing a wheel in the lesson folder and clicking **Установить** in the Russian GTK dialog upgraded it. The next shell imported the new version and returned 611. A separate run using the built-in file dialog also passed when given the full path. In the GTK automation, typing the path via Ctrl+L and pressing Enter closed the window without starting the install. This keyboard route remains unverified on a physical desktop. For reproducible school setups select the listed wheel and click **Установить**, or enable `files.simpleDialog.enable` for the built-in path picker. The package keeps the native file chooser by default.

The virtual machine has no external network adapter. Its logs included an unavailable MAC address, missing desktop services on minimal images and a transient graphics context error. The functional checks completed. Physical school PCs, their desktop policies, default browser integration for HTML, other distributions and ARM hardware were outside this test.

## Local results for 1.108.9

APT installed the package in an isolated Debian 13 container. The standard test account (UID 1000) exercised the installed shell provider with a real pseudo-terminal. Bash started in the project directory, found g++ and loaded a wheel from the profile. The native modules, five console languages, Turtle, Python stepping and console tests passed.

Docker prevented Chromium from creating nested namespaces. For a separate graphical check the disposable container had no network or host mounts. Only its test process ran with the Chromium sandbox disabled. The distributed launcher retains the sandbox. Under Xvfb a click on **Терминал** opened Bash from Start. Python returned 42 and UID 1000, the current folder was the student's Light projects directory and g++ reported version 14. After exit, Ctrl+Backquote opened another working prompt. A sandboxed graphical launch on a physical Debian desktop remains unverified for this version.

## Local results for 1.108.8

The package installed and reinstalled on Debian 13 amd64. All runtime checks above passed as a standard user. A separate offline QEMU guest used two virtual CPUs, 2 GiB of RAM, a virtual X display, a read-only application tree and a fresh student account with UID 1000. Chromium retained its sandbox. The following actions ran through the editor window.

1. Open a file containing `a = 42` and `print("LINUX_STUDENT", a)`. Click **Запустить** and read `LINUX_STUDENT 42` in the terminal.
2. Select **Запустить по шагам** from the Run menu. The debugger stopped at line 1. Select **Переменные** and **Следующий шаг** to see `a = 42`. Choose **Продолжить до конца**.
3. Open **Консоль Python**. Entering `6*9` returned `54`.
4. Open **Установить библиотеку**. Both PyPI and a local wheel were available. The runtime test installed a local wheel. No external package was requested.
5. From a saved Python program, open and close a blank JavaScript tab. Close the program with **Ctrl+W**. From Start, create and close an empty Python tab, then edit a JavaScript draft. Immediately close it and choose **Не сохранять**. After 2.2 seconds only **Начало** remained, with no pending edits or dialogs. The original Python file was unchanged.

The first guest logged an unavailable MAC address and a transient graphics context failure. On a fresh guest with the final package, the application tests passed and the virtual display reported a transient graphics context failure. The window and terminal remained responsive. This was a functional test. Software emulation does not establish speed on physical school PCs. Other distributions, ARM, managed school desktops and default browser associations were outside the test.
