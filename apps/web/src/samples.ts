const patchLog = [
  "TARGET=mediatek SUBTARGET=filogic ARCH=aarch64",
  "make -j8 package/network/mesh-view/prepare",
  "Applying 120-link-state.patch to mesh-view",
  "patching file src/link.c",
  "\x1b[31mHunk #1 FAILED at 64.\x1b[0m",
  "1 out of 1 hunk FAILED -- saving rejects to file src/link.c.rej",
  "make[3]: *** [Makefile:48: package/network/mesh-view/prepare] Error 1",
  ...Array.from({ length: 40 }, () => "make[2]: *** [include/toplevel.mk:21: world] Error 2")
].map((line, i) => "2026-01-08T13:12:" + String(i).padStart(2, "0") + ".000Z " + line).join("\n");

export const logSamples = {
  patch: patchLog,
  header: [
    "TARGET=x86 SUBTARGET=64 ARCH=x86_64",
    "make -j4 package/utils/link-meter/compile",
    "Build contact ci@example.invalid on 192.168.10.20",
    "Compiling /home/builder/openwrt/package/utils/link-meter/src/main.c",
    "/home/builder/openwrt/src/main.c:8:10: fatal error: meter.h: No such file or directory",
    "compilation terminated.",
    "make[3]: *** [Makefile:72: package/utils/link-meter/compile] Error 1"
  ].join("\n"),
  image: [
    "TARGET=ath79 SUBTARGET=generic ARCH=mips",
    "make -j2 target/install",
    "Building squashfs for ridge-mini",
    "Image ridge-mini-squashfs.bin is too big: 8960 KiB exceeds 8192 KiB",
    "make[2]: *** [Makefile:88: install] Error 2"
  ].join("\n"),
  disk: [
    "TARGET=rockchip SUBTARGET=armv8 ARCH=aarch64",
    "make -j6 package/utils/route-panel/compile",
    "Writing objects to build_dir/target-aarch64/route-panel",
    "assembler: error: cannot write route.o: No space left on device",
    "make[3]: *** [Makefile:39: package/utils/route-panel/compile] Error 1"
  ].join("\n")
};

const compact = [
  'CONFIG_TARGET_BOARD="mediatek"',
  'CONFIG_TARGET_SUBTARGET="filogic"',
  'CONFIG_TARGET_PROFILE="DEVICE_ridge-mini"',
  'CONFIG_ARCH="aarch64"',
  'CONFIG_LIBC="musl"',
  "CONFIG_TARGET_ROOTFS_PARTSIZE=24",
  "CONFIG_PACKAGE_firewall4=y",
  "CONFIG_PACKAGE_dnsmasq=y",
  "CONFIG_PACKAGE_luci-app-firewall=y",
  "CONFIG_PACKAGE_luci-theme-bootstrap=y",
  "CONFIG_PACKAGE_luci-i18n-firewall-zh-cn=y",
  "CONFIG_PACKAGE_kmod-usb-core=y",
  "CONFIG_PACKAGE_tcpdump=m"
].join("\n");

export const auditSamples = {
  conflict: [
    compact,
    "CONFIG_PACKAGE_firewall=y",
    "CONFIG_PACKAGE_dnsmasq-full=y",
    "CONFIG_PACKAGE_dockerd=y",
    "CONFIG_PACKAGE_luci-app-dockerman=y",
    "CONFIG_PACKAGE_luci-i18n-base-zh-cn=y",
    "CONFIG_DEBUG=y"
  ].join("\n"),
  healthy: compact
};

export const diffSample = {
  before: [
    compact,
    "CONFIG_GCC_VERSION_13=y",
    "# CONFIG_EXPERIMENTAL is not set"
  ].join("\n"),
  after: [
    'CONFIG_TARGET_BOARD="rockchip"',
    'CONFIG_TARGET_SUBTARGET="armv8"',
    'CONFIG_TARGET_PROFILE="DEVICE_ridge-plus"',
    'CONFIG_ARCH="aarch64"',
    'CONFIG_LIBC="musl"',
    "CONFIG_TARGET_ROOTFS_PARTSIZE=128",
    "CONFIG_PACKAGE_firewall4=y",
    "CONFIG_PACKAGE_dnsmasq-full=y",
    "CONFIG_PACKAGE_luci-app-firewall=y",
    "CONFIG_PACKAGE_luci-app-statistics=y",
    "CONFIG_PACKAGE_luci-theme-bootstrap=y",
    "CONFIG_PACKAGE_luci-i18n-firewall-zh-cn=y",
    "CONFIG_PACKAGE_kmod-usb-core=m",
    "CONFIG_PACKAGE_tcpdump=y",
    "CONFIG_KERNEL_CGROUPS=y",
    "CONFIG_GCC_VERSION_14=y",
    "CONFIG_FEED_telephony=y",
    "CONFIG_DEBUG=y"
  ].join("\n")
};
