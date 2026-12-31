# KuMir 2 for Xynapse Light, Debian 13 amd64

This component is a local build from the [KuMir 2 source tree](https://github.com/a-a-maly/kumir2/tree/8cb7757cb1e4231920dcd3640054e17fda8a2047), commit `8cb7757cb1e4231920dcd3640054e17fda8a2047`. It is a snapshot of master with three small patches. It is not an official NIISI release. The upstream CMake project builds the bytecode compiler, VM, classic and tabbed editors, teacher edition, course editor, course checker, Robot, Turtle, Draw and additional actors. The optional experimental LLVM native-code generator is disabled upstream.

The installation root is `/opt/xynapse-light/resources/app/school/kumir2`. The compiled executables locate their libraries and resources relative to `bin/`. They require the Qt 5 runtime from Debian. No system binaries, aliases or file associations are replaced. A graphical session with X11 or XWayland is needed for the original desktop editors.

## Use

Run these examples from the folder containing your own `main.kum` and `field.fil`. Compile source locally before running it. Do not reuse bytecode from other versions. Only execute programs you trust. The full runtime supports file I/O.

```sh
K=/opt/xynapse-light/resources/app/school/kumir2
work=$(mktemp -d)
"$K/bin/kumir2-bc" --pipe --encoding=UTF-8 "--out=$work/main.kod" main.kum &&
  test -s "$work/main.kod" && "$K/bin/kumir2-run" --pipe "$work/main.kod"
```

For Robot programs use `kumir2-xrun` in place of `kumir2-run`. Pass `--field=` as a single argument before the bytecode. The optional `--robotdump=` file is the ending state.

```sh
"$K/bin/kumir2-xrun" --pipe "--field=$PWD/field.fil" "--robotdump=$work/result.fil" "$work/main.kod"
"$K/bin/kumir2-classic" --pipe "--field=$PWD/field.fil" "$PWD/main.kum"
```

The original desktop editors also support graphical actors that the console runner does not load. For the built-in exercises open `share/kumir2/courses/practicum/practicum.kurs.xml` from the Russian «Практикум» menu. The compiler can create a .kod file even after an error, so check its exit status before running anything.

## Corresponding source and changes

The full unmodified [source archive](https://codeload.github.com/a-a-maly/kumir2/tar.gz/8cb7757cb1e4231920dcd3640054e17fda8a2047) is included as `kumir2.orig.tar.gz`. Its checksum is pinned in `build.sh`. This directory contains the build steps and the following patches made on 2026-12-31.

- `quiet-run.patch` removes unconditional argument and per-instruction tracing from stderr in the release VM. Compiler and runtime errors remain visible.
- `robot-fil.patch` corrects the right-edge check, walls defined on a neighbouring cell, and Cyrillic labels in console .fil exports. It rejects out-of-bounds coordinates and reports failed field loads.
- `utf8-source.patch` reads UTF-8 source without a BOM in the original GUI and preserves support for legacy UTF-16 and Unicode byte order marks.

Upstream includes [LICENSE.RU.md](LICENSE.RU.md), [LICENSE.md](LICENSE.md), [LICENSE_RU.rtf](LICENSE_RU.rtf) and [copyright](copyright). The Russian terms refer to GNU GPL version 2 for source use. These local changes are provided under GNU GPL version 2. The bundled Boost 1.54 headers and artwork fonts have their own licenses in this directory. The PT Free Font license texts are in `share/kumir2/editor`. The component and its source are supplied without warranty.

## Rebuild and verify

In a clean Debian 13 amd64 build environment install the following dependencies. From this directory run the build as an ordinary user, specifying an empty output location. The build works offline once the dependencies are installed.

```sh
apt-get install --no-install-recommends g++ make cmake patch python3 qtbase5-dev qttools5-dev-tools qtscript5-dev libqt5svg5-dev libqt5x11extras5-dev qtmultimedia5-dev libx11-dev zlib1g-dev libboost-dev dpkg-dev gzip tar
JOBS=3 bash build.sh "$HOME/kumir2-output"
python3 -I -B verify.py
```

The build creates `data.tar.gz` with the full component tree, `control.tar.gz` with component dependency metadata and file checksums, and `SHA256SUMS`. The two archives are packaging inputs for Light. Build paths and toolchain versions may affect binary checksums. The offline verifier covers the installed resources, course references, encoding, compiler, standard input, diagnostics, and Robot execution with .fil import and export.
