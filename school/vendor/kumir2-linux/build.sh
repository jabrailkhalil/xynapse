#!/bin/bash
# Rebuild the KuMir 2 component inside Debian 13 amd64. This does not install
# into /opt on the build system. Supply an empty output directory as argument 1.
set -euo pipefail
umask 022
export LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC QT_SELECT=qt5 SOURCE_DATE_EPOCH=1794506442
inputs=$(cd -- "$(dirname -- "$0")" && pwd)
output=$(realpath -m -- "$1")
mkdir -p -- "$output"
test "$(dpkg --print-architecture)" = amd64
test ! -e "$output/data.tar.gz" && test ! -e "$output/control.tar.gz" || exit 3
prefix=/opt/xynapse-light/resources/app/school/kumir2
cd "$inputs"
echo "6d952d93ca9ced80acb6527802bfbeb40a47b583ece9e41af4c677bea03a8c81  kumir2.orig.tar.gz" | sha256sum --check -
work=$(mktemp -d -t xy-kumir2.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
if [[ -n "${XY_KUMIR_REPACK:-}" ]]; then
    # Repack an already verified build without recompiling. Used in maintainer CI.
    src=$XY_KUMIR_REPACK/src
    build=$XY_KUMIR_REPACK/build
else
    src=$work/src
    build=$work/build
    mkdir src
    tar -xzf "$inputs/kumir2.orig.tar.gz" --strip-components=1 -C src
    for name in quiet-run robot-fil utf8-source; do
        patch -d src -p1 --batch < "$inputs/$name.patch"
    done
    cmake -S src -B build -G "Unix Makefiles" -DCMAKE_BUILD_TYPE=Release \
        -DUSE_QT=5 -DPROVIDED_VERSION_INFO=ON -DGIT_BRANCH=master -DGIT_TAG=unknown \
        -DGIT_HASH=8cb7757cb1e4 -DGIT_TIMESTAMP=$SOURCE_DATE_EPOCH \
        -DKUMIR2_DISABLED_SUBDIRS=llvmcodegenerator -DCMAKE_INSTALL_PREFIX=/opt/xynapse-kumir2
    cmake --build build --parallel "${JOBS:-3}"
fi
DESTDIR="$work/stage" cmake --install "$build" > install.log
mkdir -p "data$prefix" control
dest=$work/data$prefix
cp -a "stage/opt/xynapse-kumir2/." "$dest/"
# SDK metadata may contain the initial installation prefix. Runtime loaders use $ORIGIN.
find "$dest/lib/cmake" -type f -name '*.cmake' -exec sed -i "s|/opt/xynapse-kumir2|$prefix|g" {} +
mkdir "$dest/source"
cp "$inputs"/{kumir2.orig.tar.gz,*.patch,build.sh,README.md,verify.py} "$dest/source/"
cp "$src"/{LICENSE.md,LICENSE.RU.md,LICENSE_RU.rtf,debian/copyright} "$dest/source/"
cp "$src/src/3rdparty/boost-1.54.0/LICENSE_1_0.txt" "$dest/source/BOOST-LICENSE.txt"
cp "$src/artwork/userdocs_graphics/fonts/LICENSE" "$dest/source/FONT-LICENSE.txt"
# Keep versioned desktop files inside the component. They do not claim global MIME types.
test -z "$(find data -type l -print -quit)"
test -z "$(find data -type f -links +1 -print -quit)"
test -x "$dest/bin/kumir2-classic"
test -x "$dest/bin/kumir2-run"
test -s "$dest/share/kumir2/courses/practicum/practicum.kurs.xml"
find data -type d -exec chmod 0755 {} +
chmod 0644 "$dest/source/"*
chmod 0755 "$dest/source/build.sh"
python3 "$dest/source/verify.py" "$dest"
size=$(du -sk data | cut -f1)
cat >control/control <<META
Package: xynapse-kumir2-embedded
Version: 2.1.0~git20261112.8cb7757+xy1
Architecture: amd64
Maintainer: Xynapse Light contributors (embedded component)
Section: devel
Priority: optional
Installed-Size: $size
Depends: libc6 (>= 2.34), libgcc-s1 (>= 4.0), libqt5core5t64 (>= 5.15.1), libqt5gui5t64 (>= 5.15.1) | libqt5gui5-gles (>= 5.15.1), libqt5script5 (>= 5.6.0~beta), libqt5svg5 (>= 5.15.1), libqt5widgets5t64 (>= 5.15.1), libqt5x11extras5 (>= 5.6.0), libqt5xml5t64 (>= 5.15.1), libstdc++6 (>= 13.1), libx11-6, qttranslations5-l10n
Homepage: https://github.com/a-a-maly/kumir2
Description: KuMir 2 component for Xynapse Light
 Russian educational programming environment, compiler, virtual machine,
 Robot, additional actors, Russian reference documentation and practicum.
META
( cd data && find opt -type f -print0 | LC_ALL=C sort -z | xargs -0 md5sum ) >control/md5sums
for part in control data; do
    tar --sort=name --hard-dereference --owner=0 --group=0 --numeric-owner --format=gnu \
        --mtime="@$SOURCE_DATE_EPOCH" -C "$part" -cf - . | gzip -n -6 >"$output/$part.tar.gz"
done
( cd "$output" && sha256sum data.tar.gz control.tar.gz > SHA256SUMS && cat SHA256SUMS )
