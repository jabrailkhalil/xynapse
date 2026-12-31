#!/bin/bash
# Run inside a fresh, disposable Debian 13 container with no host mounts.
# Copy this script, linux_gui.py, linux_runtime.py, packages.test.cjs and light.deb into /tmp.
set -euo pipefail
[[ -f /.dockerenv && $EUID = 0 && $(dpkg --print-architecture) = amd64 ]]
[[ $(cut -d. -f1 /etc/debian_version) = 13 ]]
cd /tmp
test "$(dpkg-deb -f light.deb Package)" = xynapse-light
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends /tmp/light.deb
useradd -m -s /bin/bash -u 1000 student
runuser -u student -- bash -c 'mkdir -p "$HOME/Класс 7 А & Б" && echo "print(42)" >"$HOME/Класс 7 А & Б/сохранено.py"'
apt-get install -y --reinstall --no-install-recommends /tmp/light.deb
runuser -u student -- grep -qxF 'print(42)' '/home/student/Класс 7 А & Б/сохранено.py'
test "$(dpkg-query -W -f '${Version}' xynapse-light)" = "$(dpkg-deb -f light.deb Version)"
dpkg --verify xynapse-light
test "$(stat -c '%u:%a' /opt/xynapse-light/chrome-sandbox)" = 0:4755
echo 'OK reinstall and student file'
apt-get install -y --no-install-recommends xvfb xauth xdotool openbox dbus-x11 python3-websocket ca-certificates \
    qemu-system-x86 linux-image-amd64 initramfs-tools e2fsprogs busybox-static cpio kmod zstd
runuser -u student -- xvfb-run -a /usr/bin/python3 -I -B -u /tmp/linux_runtime.py
runuser -u student -- /usr/bin/python3 -I -B /opt/xynapse-light/resources/app/school/kumir2/source/verify.py

# Test the files inside the actual DEB with its own Node runtime.
vm=$(mktemp -d)
chmod 755 "$vm"
mkdir "$vm/test"
cp packages.test.cjs "$vm/test/"
ln -s /opt/xynapse-light/resources/app/extensions/xynapse-school "$vm/extension"
runuser -u student -- env ELECTRON_RUN_AS_NODE=1 XY_TEST_PYTHON=/usr/bin/python3 \
    /opt/xynapse-light/xynapse-light "$vm/test/packages.test.cjs"

# Copy the installed filesystem into a private image without loop devices,
# privileged containers, shared host directories or a guest network adapter.
tree=$vm/root
mkdir -p "$tree"/{dev,proc,sys,tmp,run,root}
chmod 1777 "$tree/tmp"
tar -C / --exclude=usr/lib/modules --exclude=var/lib/apt/lists -cf - bin lib lib64 sbin etc home usr var opt \
    | tar -C "$tree" -xf -
cp linux_gui.py linux_runtime.py "$tree/"
if [[ ${XY_TEST_SIMPLE_DIALOG:-0} = 1 ]]; then
    touch "$tree/simple-dialog"
fi
cat >"$tree/test-init" <<'GUEST'
#!/bin/bash
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LANG=C.UTF-8
trap 'echo "XY_GUEST_FAILED"; busybox poweroff -f' EXIT
mountpoint -q /proc || mount -t proc proc /proc
mountpoint -q /sys || mount -t sysfs sys /sys
mountpoint -q /dev || mount -t devtmpfs dev /dev
mkdir -p /dev/{pts,shm} /run/user/1000
mountpoint -q /dev/pts || mount -t devpts -o gid=5,mode=620 devpts /dev/pts
mountpoint -q /dev/shm || mount -t tmpfs -o mode=1777 tmpfs /dev/shm
mount --bind /opt /opt
mount -o remount,bind,ro /opt
chown student /run/user/1000
chmod 700 /run/user/1000
hostname classroom
busybox ip link set lo up
cd /home/student
echo "XY_GUEST_READY $(uname -r) $(nproc) CPUs"
grep MemTotal /proc/meminfo
if [[ -f /simple-dialog ]]; then export XY_TEST_SIMPLE_DIALOG=1; fi
runuser -u student -- env HOME=/home/student XDG_RUNTIME_DIR=/run/user/1000 GSETTINGS_BACKEND=memory \
    xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
    dbus-run-session -- bash -c 'openbox >/tmp/openbox.log 2>&1 & exec /usr/bin/python3 -I -B -u /linux_gui.py'
echo XY_GUEST_PASSED
trap - EXIT
busybox poweroff -f
GUEST
chmod 755 "$tree/test-init"
truncate -s 4G "$vm/root.img"
mke2fs -q -t ext4 -m 0 -d "$tree" "$vm/root.img"
kernel=$(ls /boot/vmlinuz-* | sort -V | tail -1)
initrd=/boot/initrd.img-$(basename "$kernel" | cut -d- -f2-)
test -f "$initrd"
timeout 620 qemu-system-x86_64 -accel tcg,thread=multi -cpu max -smp 2 -m 2048 \
    -nodefaults -display none -serial stdio -no-reboot -nic none -device virtio-rng-pci \
    -kernel "$kernel" -initrd "$initrd" -drive file="$vm/root.img",if=virtio,format=raw,snapshot=on \
    -append 'root=/dev/vda rw quiet noresume console=ttyS0 init=/test-init panic=2' </dev/null | tee "$vm/result"
grep -q '^XY_GUEST_PASSED' "$vm/result"
