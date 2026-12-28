import { describe, expect, it } from "vitest";
import { auditDotConfig, parseDotConfig } from "../src/index.js";

const board = 'CONFIG_TARGET_BOARD="demo"';
const size = "CONFIG_TARGET_ROOTFS_PARTSIZE=";
const warningSize = "small-rootfs-with-heavy-packages";
const translation = "luci-missing-i18n-zh";
const apps = ["luci-app-one", "luci-app-two-part"];

function packages(...names: string[]): string {
  return names.map(name => "CONFIG_PACKAGE_" + name + "=y").join("\n");
}

function series(prefix: string, count: number): string {
  return packages(...Array.from({ length: count }, (_, i) => prefix + i));
}

function ids(...rows: string[]): string[] {
  return auditDotConfig([board, ...rows].join("\n")).findings.map(f => f.id);
}

describe("auditDotConfig", () => {
  it("requires an active board even when architecture and image options are present", () => {
    for (const input of ["", 'CONFIG_ARCH="x86_64"', "CONFIG_TARGET_ROOTFS_EXT4FS=y", "# CONFIG_TARGET_demo is not set"]) {
      expect(auditDotConfig(input)).toMatchObject({
        locale: "zh-CN", score: 80, findings: [{ id: "missing-target-definition", severity: "error" }]
      });
    }
    expect(auditDotConfig("CONFIG_TARGET_demo_arm_DEVICE_router=y")).toMatchObject({ score: 100, findings: [] });
  });

  it("reports duplicate keys once and evaluates the final definition", () => {
    const parsed = parseDotConfig([
      board, "CONFIG_DEBUG=y", "CONFIG_PACKAGE_echo=y", "# CONFIG_DEBUG is not set", "CONFIG_PACKAGE_echo=m"
    ].join("\n"));
    const result = auditDotConfig(parsed);
    expect(result.findings).toMatchObject([{
      id: "duplicate-config-keys", severity: "warning", relatedKeys: ["CONFIG_DEBUG", "CONFIG_PACKAGE_echo"]
    }]);
    expect(result.score).toBe(90);
    expect(result.targetSummary).toEqual({ target: "demo" });
    expect(result.packageStats).toMatchObject({ totalEnabled: 0, modular: 1 });
  });

  it.each([["firewall", "firewall4"], ["dnsmasq", "dnsmasq-full"]])("checks both members of the %s pair", (a, b) => {
    expect(ids(packages(a, b))).toEqual(["firewall-coexistence-conflict"]);
    expect(ids(packages(a), "CONFIG_PACKAGE_" + b + "=m")).toEqual([]);
    expect(ids(packages(b))).toEqual([]);
  });

  it("groups both conflicts without applying a second penalty", () => {
    const result = auditDotConfig(board + "\n" + packages("firewall", "firewall4", "dnsmasq", "dnsmasq-full"));
    expect(result.score).toBe(90);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.relatedKeys).toHaveLength(4);
  });

  it("flags all three built-in TLS libraries without penalizing the score", () => {
    const two = packages("libopenssl", "libwolfssl");
    expect(ids(two)).toEqual([]);
    expect(ids(two, "CONFIG_PACKAGE_libmbedtls=m")).toEqual([]);
    const result = auditDotConfig([board, two, packages("libmbedtls")].join("\n"));
    expect(result.findings).toMatchObject([{ id: "ssl-library-bloat", severity: "info" }]);
    expect(result.score).toBe(100);
  });

  it("only suggests missing Chinese translations for the affected apps", () => {
    const base = packages(...apps, "luci-i18n-base-zh-cn", "luci-i18n-one-zh-cn");
    const result = auditDotConfig([board, base].join("\n"));
    expect(result.findings).toMatchObject([{
      id: translation, relatedKeys: ["CONFIG_PACKAGE_luci-i18n-two-part-zh-cn"]
    }]);
    expect(result.findings[0]?.suggestions.join(" ")).toContain("luci-i18n-two-part-zh-cn");
    expect(ids(packages("luci", ...apps, "luci-i18n-one-zh-cn"))).toEqual([translation]);
    expect(ids(base, packages("luci-i18n-two-part-zh-cn"))).toEqual([]);
  });

  it("skips English, other languages, module-only translations and a single LuCI app", () => {
    const english = packages("luci", ...apps);
    expect(ids(english)).toEqual([]);
    expect(ids(english, packages("luci-i18n-base-fr", "luci-i18n-base-zh-tw"))).toEqual([]);
    expect(ids(english, "CONFIG_PACKAGE_luci-i18n-base-zh-cn=m")).toEqual([]);
    expect(ids(packages("luci-app-one", "luci-i18n-base-zh-cn"))).toEqual([]);
    expect(ids(packages(...apps, "luci-i18n-one-zh-cn"))).toEqual([]);
  });

  it("accepts zh_Hans as an independent signal and checks only missing translations", () => {
    const lang = "CONFIG_LUCI_LANG_zh_Hans=y";
    expect(ids(lang, packages(...apps))).toEqual([translation]);
    expect(ids(lang, packages("luci", ...apps))).toEqual([translation]);
    const partial = [board, lang, packages(...apps, "luci-i18n-one-zh-cn")].join("\n");
    expect(auditDotConfig(partial).findings).toMatchObject([
      { id: translation, relatedKeys: ["CONFIG_PACKAGE_luci-i18n-two-part-zh-cn"] }
    ]);
    expect(auditDotConfig(partial + "\n" + packages("luci-i18n-two-part-zh-cn")).findings).toEqual([]);
    expect(ids(lang, packages("luci-app-one"))).toEqual([]);
  });

  it("ignores disabled, modular, superseded and non-Chinese language selections", () => {
    const suite = packages("luci", ...apps);
    const flag = "CONFIG_LUCI_LANG_zh_Hans=";
    for (const setting of [flag + "n", flag + "m", 'CONFIG_LUCI_LANG_zh_Hans="y"', "CONFIG_LUCI_LANG_en=y"]) {
      expect(ids(suite, setting)).toEqual([]);
    }
    expect(ids(suite, flag + "y", flag + "n")).toEqual(["duplicate-config-keys"]);
  });

  it.each([0, -1, -32])("ignores invalid rootfs size %i for both warning conditions", mb => {
    expect(ids(size + mb, packages("dockerd"))).toEqual([]);
    expect(ids(size + mb, series("sample-", 40))).toEqual([]);
  });

  it("still checks the smallest positive rootfs size", () => {
    expect(ids(size + "1", packages("python3"))).toEqual([warningSize]);
  });

  it.each(["dockerd", "samba4-server", "python3"])("checks the 32 MB boundary for %s", name => {
    expect(ids(size + "32", packages(name))).toEqual([warningSize]);
    expect(ids(size + "33", packages(name))).toEqual([]);
    expect(ids(packages(name))).toEqual([]);
    expect(ids(size + "16", "CONFIG_PACKAGE_" + name + "=m")).toEqual([]);
  });

  it("distinguishes 39 built-ins and a module from 40 built-ins", () => {
    expect(ids(size + "32", series("demo-", 39), "CONFIG_PACKAGE_extra=m")).toEqual([]);
    expect(ids(size + "32", series("demo-", 40))).toEqual([warningSize]);
    expect(ids(size + "33", series("demo-", 40))).toEqual([]);
  });

  it.each(["CONFIG_DEBUG", "CONFIG_NO_STRIP"])("checks %s only when enabled", key => {
    expect(ids(key + "=y")).toEqual(["debug-symbols-enabled"]);
    expect(ids("# " + key + " is not set")).toEqual([]);
    expect(ids(key + "=m")).toEqual([]);
  });

  it("checks the LuCI app count at 20 and separates built-ins from modules", () => {
    expect(ids(series("luci-app-test", 19), "CONFIG_PACKAGE_luci-app-extra=m")).toEqual([]);
    const input = [board, series("luci-app-test", 20), packages("luci-theme-demo", "luci-i18n-test-fr", "kmod-demo", "extra"),
      "CONFIG_PACKAGE_luci-app-extra=m", "# CONFIG_PACKAGE_off is not set"].join("\n");
    const result = auditDotConfig(input);
    expect(result.packageStats).toEqual({
      totalEnabled: 24, luciApps: 20, luciThemes: 1, luciI18n: 1, kmods: 1, modular: 1, other: 1
    });
    expect(result.findings).toMatchObject([{ id: "excessive-luci-apps", severity: "info" }]);
    expect(result.score).toBe(100);
  });

  it("localizes every finding and applies each error and warning penalty once", () => {
    const raw = [
      "CONFIG_DEBUG=y", "CONFIG_DEBUG=y", "CONFIG_NO_STRIP=y", size + "16", series("luci-app-demo", 20),
      packages("dnsmasq", "dnsmasq-full", "libopenssl", "libwolfssl", "libmbedtls", "luci-i18n-base-zh-cn", "dockerd")
    ].join("\n");
    const zh = auditDotConfig(raw);
    const en = auditDotConfig(parseDotConfig(raw), { locale: "en-US" });
    expect(en.locale).toBe("en-US");
    expect(zh.score).toBe(40);
    expect(en.score).toBe(zh.score);
    expect(zh.findings.map(f => [f.id, f.severity])).toEqual([
      ["missing-target-definition", "error"], ["duplicate-config-keys", "warning"],
      ["firewall-coexistence-conflict", "warning"], ["ssl-library-bloat", "info"], [translation, "info"],
      [warningSize, "warning"], ["debug-symbols-enabled", "warning"], ["excessive-luci-apps", "info"]
    ]);
    expect(en.findings.map(f => f.id)).toEqual(zh.findings.map(f => f.id));
    for (const [index, finding] of en.findings.entries()) {
      const chinese = zh.findings[index]!;
      expect(finding.relatedKeys).toEqual(chinese.relatedKeys);
      expect(finding.relatedKeys.length).toBeGreaterThan(0);
      expect(finding.suggestions.length).toBeGreaterThan(0);
      for (const field of ["title", "summary", "suggestions"] as const) {
        expect(String(chinese[field])).toMatch(/[\u4e00-\u9fff]/);
        expect(String(finding[field])).toMatch(/[A-Za-z]/);
        expect(String(finding[field])).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }
  });
});
