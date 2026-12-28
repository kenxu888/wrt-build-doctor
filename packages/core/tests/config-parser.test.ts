import { describe, expect, it } from "vitest";
import { parseDotConfig } from "../src/index.js";

describe("parseDotConfig", () => {
  it("reads every value kind, keeps raw spelling and counts physical lines", () => {
    const raw = String.raw`"the \"demo\" path C:\\test\\file"`;
    const result = parseDotConfig("\uFEFFCONFIG_ON=y\r\n# header\rCONFIG_MOD=m\n\n" +
      "# CONFIG_OFF is not set\r\nCONFIG_LABEL=" + raw + "\rCONFIG_COUNT=-123\n" +
      "CONFIG_OFFSET=0x1A0f\nCONFIG_EMPTY=\"\"\nCONFIG_ZERO=0\n");
    expect(result.totalLines).toBe(10);
    expect(Object.values(result.entries).map(e => [e.key, e.kind, e.rawValue, e.value, e.lineNumber])).toEqual([
      ["CONFIG_ON", "tristate-y", "y", true, 1],
      ["CONFIG_MOD", "tristate-m", "m", "m", 3],
      ["CONFIG_OFF", "unset", "not-set", false, 5],
      ["CONFIG_LABEL", "string", raw, 'the "demo" path C:\\test\\file', 6],
      ["CONFIG_COUNT", "number", "-123", -123, 7],
      ["CONFIG_OFFSET", "hex", "0x1A0f", "0x1A0f", 8],
      ["CONFIG_EMPTY", "string", '""', "", 9],
      ["CONFIG_ZERO", "number", "0", 0, 10]
    ]);
    expect(result.duplicates).toEqual([]);
  });

  it("ignores comments and malformed lines without overwriting a valid definition", () => {
    const input = [
      "  CONFIG_VALID = 12345  ", "CONFIG_VALID=broken", "CONFIG_HEX=0xP", "CONFIG_FLOAT=1.5",
      "COMMENT=y", '# CONFIG_FOO="test"', "CONFIG_NO=", 'CONFIG_X="unfinished', "# CONFIG_BAR is not set later",
      'CONFIG_Y="value" junk', 'CONFIG_LITERAL="a=b # inside"'
    ];
    const result = parseDotConfig(input.join("\n"));
    expect(result.orderedKeys).toEqual(["CONFIG_VALID", "CONFIG_LITERAL"]);
    expect(result.entries.CONFIG_VALID?.value).toBe(12345);
    expect(result.entries.CONFIG_LITERAL?.value).toBe("a=b # inside");
    expect(result.duplicates).toEqual([]);
    expect(parseDotConfig("").totalLines).toBe(0);
    expect(parseDotConfig("\uFEFF\r\n\n").totalLines).toBe(2);
  });

  it("keeps first-seen order, all duplicate lines and only the final effective value", () => {
    const parsed = parseDotConfig([
      "CONFIG_PACKAGE_echo=m", "CONFIG_COUNT=1", "CONFIG_PACKAGE_echo=y", "# filler", "CONFIG_OTHER=y",
      "# CONFIG_PACKAGE_echo is not set", "CONFIG_COUNT=42", "CONFIG_COUNT=42"
    ].join("\n"));
    expect(parsed.orderedKeys).toEqual(["CONFIG_PACKAGE_echo", "CONFIG_COUNT", "CONFIG_OTHER"]);
    expect(parsed.duplicates).toEqual([
      { key: "CONFIG_PACKAGE_echo", lineNumbers: [1, 3, 6], finalValue: false },
      { key: "CONFIG_COUNT", lineNumbers: [2, 7, 8], finalValue: 42 }
    ]);
    expect(parsed.entries.CONFIG_PACKAGE_echo).toMatchObject({ lineNumber: 6, kind: "unset", packageName: "echo" });
    expect(parsed.packageGroups.otherPackages).toEqual([]);
    expect(parsed.packageGroups.modularPackages).toEqual([]);
  });

  it.each(["y", "m"])("lets explicit n override %s and removes the package from every group", mode => {
    const result = parseDotConfig("CONFIG_PACKAGE_foo=" + mode + "\n# appended\nCONFIG_PACKAGE_foo=n");
    expect(result.entries.CONFIG_PACKAGE_foo).toMatchObject({
      kind: "unset", rawValue: "n", value: false, lineNumber: 3, packageName: "foo"
    });
    expect(result.orderedKeys).toEqual(["CONFIG_PACKAGE_foo"]);
    expect(result.duplicates).toEqual([{ key: "CONFIG_PACKAGE_foo", lineNumbers: [1, 3], finalValue: false }]);
    expect(Object.values(result.packageGroups).flat()).toEqual([]);
  });

  it("allows re-enabling an explicit n and preserves quoted n as a string", () => {
    const result = parseDotConfig('CONFIG_PACKAGE_foo=n\nCONFIG_PACKAGE_foo=y\nCONFIG_LABEL="n"');
    expect(result.packageGroups.otherPackages).toEqual(["foo"]);
    expect(result.duplicates).toEqual([{ key: "CONFIG_PACKAGE_foo", lineNumbers: [1, 2], finalValue: true }]);
    expect(result.entries.CONFIG_LABEL).toMatchObject({ kind: "string", value: "n" });
  });

  it("classifies filesystem options as images without consuming similarly named target selectors", () => {
    const result = parseDotConfig([
      "CONFIG_TARGET_INITRAMFS_COMPRESSION_XZ=y", "CONFIG_TARGET_SQUASHFS_BLOCK_SIZE=256",
      "CONFIG_TARGET_EXT4_JOURNAL=n", "CONFIG_TARGET_EXT4EXTRA=y"
    ].join("\n"));
    expect(result.orderedKeys.map(key => result.entries[key]?.category)).toEqual(["image", "image", "image", "target"]);
    expect(result.targetSummary).toEqual({});
  });

  it.each([
    ["DEVICE_demo_router", "demo_router"], ["demo_router", "demo_router"],
    ["demo_DEVICE_router", "demo_DEVICE_router"], ["DEVICE_DEVICE_router", "DEVICE_router"]
  ])("strips only the leading DEVICE_ from the profile %s", (raw, expected) => {
    const result = parseDotConfig('CONFIG_TARGET_PROFILE="' + raw + '"\nCONFIG_TARGET_BOARD="DEVICE_example"');
    expect(result.targetSummary).toEqual({ target: "DEVICE_example", profile: expected });
    expect(result.entries.CONFIG_TARGET_PROFILE?.value).toBe(raw);
  });

  const categories = {
    target: ["TARGET_BOARD", "TARGET_SUBTARGET", "TARGET_x86_64", "ARCH"],
    image: ["TARGET_ROOTFS_PARTSIZE", "TARGET_IMAGES_GZIP", "GRUB_EFI", "VMDK_IMAGES", "ISO_IMAGES"],
    luci: ["PACKAGE_luci-app-demo", "PACKAGE_luci-base", "LUCI_LANG_zh_Hans"],
    kmod: ["PACKAGE_kmod-example"],
    package: ["PACKAGE_luci", "PACKAGE_libstdc++", "PACKAGE_libdemo1.2"],
    kernel: ["KERNEL_DEBUG", "LINUX_6_6"],
    toolchain: ["TOOLCHAINOPTS", "TOOLCHAIN_PATH", "GCC_VERSION", "LIBC", "LIBC_USE", "USE_MUSL", "USE_GLIBC", "USE_UCLIBC"],
    feed: ["FEED_demo"],
    other: ["DEBUG", "ARCHIVE", "USE_MUSL_EXTRA"]
  };
  it.each(Object.entries(categories))("classifies %s symbols", (category, symbols) => {
    const config = parseDotConfig(symbols.map(s => "CONFIG_" + s + "=y").join("\n"));
    for (const symbol of symbols) {
      const entry = config.entries["CONFIG_" + symbol];
      expect(entry?.category).toBe(category);
      expect(entry?.packageName).toBe(symbol.startsWith("PACKAGE_") ? symbol.slice(8) : undefined);
    }
  });

  it("uses explicit platform strings and a matching device regardless of selection order", () => {
    const result = parseDotConfig([
      "CONFIG_TARGET_x86_64_DEVICE_other=y", "CONFIG_TARGET_mediatek_filogic_DEVICE_demo_router=y",
      "CONFIG_TARGET_x86=y", 'CONFIG_TARGET_BOARD="mediatek"', 'CONFIG_TARGET_SUBTARGET="filogic"',
      'CONFIG_ARCH="aarch64"', "CONFIG_USE_GLIBC=y", 'CONFIG_LIBC="musl"'
    ].join("\n"));
    expect(result.targetSummary).toEqual({
      target: "mediatek", subtarget: "filogic", profile: "demo_router", arch: "aarch64", libc: "musl"
    });
  });

  it("infers platform selectors and preserves underscores in the profile", () => {
    const device = "CONFIG_TARGET_mediatek_filogic_DEVICE_demo_router_v2=y";
    const expected = { target: "mediatek", subtarget: "filogic", profile: "demo_router_v2" };
    expect(parseDotConfig(device).targetSummary).toEqual(expected);
    expect(parseDotConfig([device, "CONFIG_TARGET_mediatek=y", "CONFIG_TARGET_mediatek_filogic=y"].join("\n"))
      .targetSummary).toEqual(expected);
    expect(parseDotConfig("CONFIG_TARGET_x86_64=y").targetSummary).toEqual({ target: "x86", subtarget: "64" });
    expect(parseDotConfig('CONFIG_TARGET_BOARD="armsr"\nCONFIG_TARGET_armsr_armv8=y').targetSummary)
      .toEqual({ target: "armsr", subtarget: "armv8" });
  });

  it.each(["MUSL", "GLIBC", "UCLIBC"])("extracts the %s selector", libc => {
    expect(parseDotConfig("CONFIG_USE_" + libc + "=y").targetSummary).toEqual({ libc: libc.toLowerCase() });
  });

  it("rejects feature flags and inactive or overridden boards as platform evidence", () => {
    expect(parseDotConfig([
      "CONFIG_TARGET_ROOTFS_SQUASHFS=y", "CONFIG_TARGET_IMAGES_GZIP=y", "CONFIG_TARGET_MULTI_PROFILE=y",
      "CONFIG_TARGET_x86=y", "# CONFIG_TARGET_x86 is not set", "CONFIG_TARGET_demo=m", "CONFIG_USE_MUSL=m"
    ].join("\n")).targetSummary).toEqual({});
  });

  it("sorts disjoint package groups after resolving duplicate definitions", () => {
    const result = parseDotConfig([
      "zeta=y", "luci-app-z=y", "luci-app-a=y", "luci-theme-light=y", "luci-i18n-a-zh-cn=y",
      "kmod-test=y", "luci-app-z=y", "luci-base=y", "alpha=y", "kmod-test=m", "kmod-abc=y",
      "luci-theme-dark=m", "sample=m", "sample=y", 'string="m"', "numeric=1"
    ].map(row => "CONFIG_PACKAGE_" + row).join("\n"));
    expect(result.packageGroups).toEqual({
      luciApps: ["luci-app-a", "luci-app-z"], luciThemes: ["luci-theme-light"],
      luciI18n: ["luci-i18n-a-zh-cn"], kmods: ["kmod-abc"], otherPackages: ["alpha", "luci-base", "sample", "zeta"],
      modularPackages: ["kmod-test", "luci-theme-dark"]
    });
  });
});
