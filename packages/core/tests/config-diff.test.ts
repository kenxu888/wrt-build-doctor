import { describe, expect, it } from "vitest";
import { diffDotConfigs, parseDotConfig } from "../src/index.js";

describe("diffDotConfigs", () => {
  it("equates n with unset and counts package removal or re-enabling once", () => {
    const off = "CONFIG_PACKAGE_foo=n";
    expect(diffDotConfigs(off, "# CONFIG_PACKAGE_foo is not set", { includeUnsetToMissing: true }).hasChanges).toBe(false);
    expect(diffDotConfigs(off, "").hasChanges).toBe(false);
    expect(diffDotConfigs("", off, { includeUnsetToMissing: true }).changes).toMatchObject([
      { changeType: "added", after: { kind: "unset" } }
    ]);
    expect(diffDotConfigs("CONFIG_PACKAGE_foo=y", off).packageDelta.removed).toEqual(["foo"]);
    expect(diffDotConfigs(off, "CONFIG_PACKAGE_foo=m").packageDelta.added).toEqual(["foo"]);
  });

  it("compares explicit DEVICE_ profiles with device selectors by normalized name", () => {
    const explicit = 'CONFIG_TARGET_BOARD="demo"\nCONFIG_TARGET_SUBTARGET="arm"\nCONFIG_TARGET_PROFILE="DEVICE_demo_router"';
    const selector = "CONFIG_TARGET_demo_arm_DEVICE_demo_router=y";
    const report = diffDotConfigs(explicit, parseDotConfig(selector));
    expect(report.beforeTarget).toEqual(report.afterTarget);
    expect(report.targetChanged).toBe(false);
    expect(report.hasChanges).toBe(true);
    expect(diffDotConfigs(explicit, "CONFIG_TARGET_demo_arm_DEVICE_other=y").targetChanged).toBe(true);
  });

  it("keeps all filesystem options in the image filter", () => {
    const raw = "CONFIG_TARGET_INITRAMFS_FORCE=y\nCONFIG_TARGET_SQUASHFS_XZ=y\nCONFIG_TARGET_EXT4_BLOCKSIZE=4096";
    expect(diffDotConfigs("", raw, { categories: ["image"] }).counts.total).toBe(3);
    expect(diffDotConfigs("", raw, { categories: ["target"] }).hasChanges).toBe(false);
  });

  it("treats missing and unset as equivalent unless requested, without inventing package changes", () => {
    const before = "# CONFIG_PACKAGE_old is not set";
    const after = "# CONFIG_PACKAGE_new is not set";
    expect(diffDotConfigs(before, after)).toMatchObject({ hasChanges: false, changes: [], counts: { total: 0 } });
    const literal = diffDotConfigs(before, after, { includeUnsetToMissing: true });
    expect(literal.changes.map(item => [item.key, item.changeType])).toEqual([
      ["CONFIG_PACKAGE_new", "added"], ["CONFIG_PACKAGE_old", "removed"]
    ]);
    expect(literal.changes[0]?.before).toBeUndefined();
    expect(literal.changes[1]?.after).toBeUndefined();
    expect(literal.packageDelta).toEqual({ added: [], removed: [], toModule: [], toBuiltIn: [] });
    expect(diffDotConfigs(before, before, { includeUnsetToMissing: true }).hasChanges).toBe(false);
  });

  it("accounts for selected packages, both mode directions, explicit unsets and missing keys", () => {
    const before = [
      "CONFIG_PACKAGE_z=y", "CONFIG_PACKAGE_luci-app-demo=m", "CONFIG_PACKAGE_gone=m",
      "CONFIG_PACKAGE_alpha=y", "# CONFIG_PACKAGE_kmod-new is not set", "CONFIG_SIZE=100"
    ].join("\n");
    const after = [
      "CONFIG_PACKAGE_z=m", "CONFIG_PACKAGE_luci-app-demo=y", "# CONFIG_PACKAGE_alpha is not set",
      "CONFIG_PACKAGE_kmod-new=m", "CONFIG_PACKAGE_beta=y", "CONFIG_SIZE=50"
    ].join("\n");
    const report = diffDotConfigs(before, parseDotConfig(after));
    expect(report.hasChanges).toBe(true);
    expect(report.counts).toEqual({ added: 2, removed: 2, modeChanged: 2, changed: 1, total: 7 });
    expect(report.packageDelta).toEqual({
      added: ["beta", "kmod-new"], removed: ["alpha", "gone"], toModule: ["z"], toBuiltIn: ["luci-app-demo"]
    });
    expect(report.changes[0]).toMatchObject({
      category: "luci", key: "CONFIG_PACKAGE_luci-app-demo", packageName: "luci-app-demo",
      changeType: "mode-changed", before: { value: "m" }, after: { value: true }
    });
    expect(report.changes[1]).toMatchObject({ changeType: "added", before: { kind: "unset" }, after: { kind: "tristate-m" } });
    expect(diffDotConfigs(parseDotConfig(before), after)).toEqual(report);
    expect(diffDotConfigs(parseDotConfig(before), parseDotConfig(after))).toEqual(report);
  });

  it("compares normalized values and kinds, including empty strings, zero, hex and quoted m", () => {
    const before = ['CONFIG_A="m"', "CONFIG_B=y", 'CONFIG_C="abc"', "CONFIG_D=0xff", "CONFIG_E=001",
      "CONFIG_F=0", "# CONFIG_G is not set", "CONFIG_H=0x1"].join("\n");
    const after = ["CONFIG_A=m", 'CONFIG_B="m"', 'CONFIG_C=""', "CONFIG_D=0x10", "CONFIG_E=1",
      '# CONFIG_F is not set', 'CONFIG_G=""', 'CONFIG_H="0x1"'].join("\n");
    const report = diffDotConfigs(before, after);
    expect(report.counts).toEqual({ added: 1, removed: 1, modeChanged: 0, changed: 5, total: 7 });
    expect(report.changes.map(c => c.key)).not.toContain("CONFIG_E");
    expect(diffDotConfigs("CONFIG_NUM=5\nCONFIG_NUM=6", "# comment\nCONFIG_NUM=6").hasChanges).toBe(false);
  });

  it("orders all categories by priority, then compares keys lexically within each category", () => {
    const symbols = ["Z", "KERNEL_X", "FEED_X", "GCC_VERSION", "PACKAGE_x", "PACKAGE_kmod-x",
      "PACKAGE_luci-app-z", "TARGET_ROOTFS_EXT4FS", "TARGET_x86", "A", "PACKAGE_luci-app-a"];
    const raw = symbols.map(name => "CONFIG_" + name + "=y").join("\n");
    const report = diffDotConfigs("", raw);
    expect(report.changes.map(c => c.category)).toEqual([
      "target", "image", "luci", "luci", "kmod", "package", "kernel", "toolchain", "feed", "other", "other"
    ]);
    expect(report.changes.slice(2, 4).map(c => c.key)).toEqual(["CONFIG_PACKAGE_luci-app-a", "CONFIG_PACKAGE_luci-app-z"]);
    expect(report.changes.slice(-2).map(c => c.key)).toEqual(["CONFIG_A", "CONFIG_Z"]);
    const filtered = diffDotConfigs("", raw, { categories: ["package", "image"] });
    expect(filtered.changes.map(c => c.category)).toEqual(["image", "package"]);
    expect(filtered.packageDelta.added).toEqual(["x"]);
    expect(filtered.counts).toEqual({ added: 2, removed: 0, modeChanged: 0, changed: 0, total: 2 });
    expect(filtered.targetChanged).toBe(true);
    expect(diffDotConfigs("", raw, { categories: [] })).toMatchObject({ hasChanges: false, counts: { total: 0 } });
  });

  it("compares effective targets independently of their representation", () => {
    const board = 'CONFIG_TARGET_BOARD="x86"\nCONFIG_TARGET_SUBTARGET="64"';
    expect(diffDotConfigs(board, "CONFIG_TARGET_x86_64=y").targetChanged).toBe(false);
    expect(diffDotConfigs(board, 'CONFIG_TARGET_BOARD="mediatek"')).toMatchObject({
      beforeTarget: { target: "x86", subtarget: "64" }, afterTarget: { target: "mediatek" }, targetChanged: true
    });
    expect(diffDotConfigs(board, board + "\nCONFIG_TARGET_ROOTFS_PARTSIZE=32").targetChanged).toBe(false);
  });

  it.each([
    ["CONFIG_TARGET_x86_64=y", "CONFIG_TARGET_x86_generic=y"],
    ["CONFIG_TARGET_x86_64_DEVICE_a=y", "CONFIG_TARGET_x86_64_DEVICE_b=y"],
    ['CONFIG_ARCH="arm"', 'CONFIG_ARCH="aarch64"'],
    ["CONFIG_USE_MUSL=y", "CONFIG_USE_GLIBC=y"]
  ])("detects changes in target details for %s", (before, after) => {
    expect(diffDotConfigs(before, after).targetChanged).toBe(true);
  });
});
