import { describe, expect, it } from "vitest";
import {
  auditDotConfig, diffDotConfigs, formatConfigAuditMarkdown, formatConfigAuditText,
  formatConfigDiffMarkdown, formatConfigDiffText
} from "../src/index.js";

const diff = diffDotConfigs(
  'CONFIG_TARGET_BOARD="demo"\nCONFIG_PACKAGE_alpha=y\nCONFIG_OLD=0\n# CONFIG_OFF is not set',
  'CONFIG_TARGET_BOARD="next"\nCONFIG_PACKAGE_alpha=m\nCONFIG_OFF=y\nCONFIG_Z=0xf'
);

describe("config diff formatters", () => {
  it("renders a bilingual Markdown table with platform changes, totals and raw values", () => {
    const zh = formatConfigDiffMarkdown(diff);
    expect(zh).toContain("## OpenWrt .config 差异");
    expect(zh).toContain("目标配置已变化");
    expect(zh).toContain("变更总数 5");
    expect(zh).toContain('| `CONFIG_TARGET_BOARD` | 值变更 | `"demo"` | `"next"` |');
    expect(zh).toContain("| `CONFIG_PACKAGE_alpha` | 模式切换 | `y` | `m` |");
    expect(zh).toContain("| `CONFIG_OFF` | 新增 | 未启用 | `y` |");
    const en = formatConfigDiffMarkdown(diff, { locale: "en-US" });
    expect(en).toContain("## OpenWrt .config diff");
    expect(en).toContain("| Category | Key | Change | Before | After |");
    expect(en).toContain("Added 2 · Removed 1 · Mode changed 1 · Value changed 1");
    expect(en).toContain("| `CONFIG_OLD` | Removed | `0` | Missing |");
    expect(en).toContain("| `CONFIG_Z` | Added | Missing | `0xf` |");
  });

  it("uses plain text in both languages", () => {
    const zh = formatConfigDiffText(diff);
    const en = formatConfigDiffText(diff, { locale: "en-US" });
    expect(zh).toContain("CONFIG_PACKAGE_alpha  模式切换  y → m");
    expect(en).toContain("Target configuration changed");
    expect(en).toContain("CONFIG_OFF  Added  Not set → y");
    expect(en).toContain('CONFIG_TARGET_BOARD  Value changed  "demo" → "next"');
    for (const text of [zh, en]) expect(text).not.toMatch(/##|`|\| ---/);
  });

  it.each([formatConfigDiffMarkdown, formatConfigDiffText])("limits rows and retains full counts in %s", format => {
    const short = format(diff, { maxItems: 1 });
    expect(short).toContain("CONFIG_TARGET_BOARD");
    expect(short).not.toContain("CONFIG_PACKAGE_alpha");
    expect(short).toContain("已省略的变更数 4");
    expect(short).toContain("变更总数 5");
    const empty = format(diff, { locale: "en-US", maxItems: 0 });
    expect(empty).toContain("Changes omitted 5");
    expect(empty).not.toContain("CONFIG_");
    expect(empty).not.toContain("No changes");
    expect(format(diff, { maxItems: -2 })).not.toContain("CONFIG_");
    expect(format(diff, { maxItems: 5 })).not.toContain("省略");
    expect(diff.changes).toHaveLength(5);
  });

  it.each([formatConfigDiffMarkdown, formatConfigDiffText])("summarizes all package groups before rows in %s", format => {
    const report = diffDotConfigs(
      "CONFIG_PACKAGE_old=y\nCONFIG_PACKAGE_driver=y\nCONFIG_PACKAGE_client=m",
      "CONFIG_PACKAGE_new=m\nCONFIG_PACKAGE_driver=m\nCONFIG_PACKAGE_client=y"
    );
    const zh = format(report);
    const en = format(report, { locale: "en-US" });
    for (const [heading, output] of [["软件包变化", zh], ["Package changes", en]] as const) {
      expect(output).toContain(heading);
      expect(output.indexOf(heading)).toBeLessThan(output.indexOf("CONFIG_PACKAGE_"));
    }
    for (const [cn, english, name] of [
      ["新增包", "Added packages", "new"], ["移除包", "Removed packages", "old"],
      ["改为模块", "To module", "driver"], ["改为内置", "To built-in", "client"]
    ] as const) {
      const display = format === formatConfigDiffMarkdown ? "`" + name + "`" : name;
      expect(zh).toContain(cn + " (1)  " + display);
      expect(en).toContain(english + " (1)  " + display);
    }
    if (format === formatConfigDiffMarkdown) {
      expect(en.indexOf("To built-in")).toBeLessThan(en.indexOf("| Category |"));
    }
  });

  it.each([formatConfigDiffMarkdown, formatConfigDiffText])("keeps package previews short and skips empty groups in %s", format => {
    const raw = ["delta", "gamma", "alpha", "beta"].map(name => "CONFIG_PACKAGE_" + name + "=y").join("\n");
    const preview = format(diffDotConfigs("", raw), { maxItems: 0 });
    expect(preview).toContain("新增包 (4)");
    expect(preview).toContain("alpha");
    expect(preview).toContain("… (+1)");
    expect(preview).not.toMatch(/gamma|移除包|改为模块|改为内置|CONFIG_/);
    expect(preview).toContain("已省略的变更数 4");
    const noPackages = diffDotConfigs("", "CONFIG_DEBUG=y");
    expect(format(noPackages)).not.toContain("软件包变化");
    expect(format(noPackages, { locale: "en-US" })).not.toContain("Package changes");
  });

  it.each([formatConfigDiffMarkdown, formatConfigDiffText])("normalizes non-finite and fractional row limits in %s", format => {
    for (const maxItems of [NaN, Infinity, -Infinity]) {
      expect(format(diff, { maxItems })).toBe(format(diff));
    }
    expect(format(diff, { maxItems: 1.9 })).toBe(format(diff, { maxItems: 1 }));
    expect(format(diff, { maxItems: 0.9 })).toBe(format(diff, { maxItems: 0 }));
    expect(format(diff, { maxItems: -1.9 })).toBe(format(diff, { maxItems: 0 }));
  });

  it("distinguishes an empty filtered diff from an unchanged platform", () => {
    const filtered = diffDotConfigs("CONFIG_TARGET_x86=y", "CONFIG_TARGET_armsr=y", { categories: ["luci"] });
    expect(filtered.hasChanges).toBe(false);
    expect(filtered.targetChanged).toBe(true);
    expect(formatConfigDiffMarkdown(filtered)).toContain("所选分类没有变化。");
    expect(formatConfigDiffText(filtered, { locale: "en-US" })).toContain("No changes in the selected categories.");
  });

  it("shows an explicit no-change message without an empty table", () => {
    const same = diffDotConfigs("", "# CONFIG_FOO is not set");
    for (const format of [formatConfigDiffMarkdown, formatConfigDiffText]) {
      expect(format(same)).toContain("没有变化。");
      const en = format(same, { locale: "en-US" });
      expect(en).toContain("No changes.");
      expect(en).not.toMatch(/---|undefined|NaN/);
    }
  });

  it("protects table cells containing pipes, HTML and backtick runs", () => {
    const report = diffDotConfigs("", 'CONFIG_LABEL="a|b `` <em>demo</em>"');
    expect(formatConfigDiffMarkdown(report)).toContain('```"a\\|b `` <em>demo</em>"```');
    expect(formatConfigDiffText(report)).toContain('"a|b `` <em>demo</em>"');
  });
});

describe("config audit formatters", () => {
  const input = "CONFIG_TARGET_x86_64=y\nCONFIG_PACKAGE_luci-app-demo=y\nCONFIG_PACKAGE_kmod-test=m\nCONFIG_NO_STRIP=y";

  it("includes scores, package counts, severity, evidence and suggestions in Markdown", () => {
    const zh = formatConfigAuditMarkdown(auditDotConfig(input));
    expect(zh).toContain("## OpenWrt .config 体检");
    expect(zh).toContain("健康分 90/100");
    expect(zh).toContain("`x86/64`");
    expect(zh).toContain("内置包 1 · LuCI 应用 1");
    expect(zh).toContain("模块包 1");
    expect(zh).toContain("### ⚠️ 警告 · 启用了调试符号");
    expect(zh).toContain("`CONFIG_NO_STRIP`");
    expect(zh).toContain("- 发布固件前关闭调试选项");
    const en = formatConfigAuditMarkdown(auditDotConfig(input, { locale: "en-US" }));
    expect(en).toContain("## OpenWrt .config audit");
    expect(en).toContain("Health score 90/100");
    expect(en).toContain("### ⚠️ Warning · Debug symbols enabled");
    expect(en).toContain("Suggestions");
    expect(en).toContain("- Disable debugging");
  });

  it("marks each severity with a distinct icon only in Markdown", () => {
    const report = auditDotConfig([
      "CONFIG_DEBUG=y", "CONFIG_PACKAGE_libopenssl=y", "CONFIG_PACKAGE_libwolfssl=y", "CONFIG_PACKAGE_libmbedtls=y"
    ].join("\n"));
    const md = formatConfigAuditMarkdown(report);
    expect(md).toContain("### ❌ 错误 · 缺少目标平台");
    expect(md).toContain("### ⚠️ 警告 · 启用了调试符号");
    expect(md).toContain("### ℹ️ 提示 · 内置了三套 TLS 库");
    expect(formatConfigAuditText(report)).not.toMatch(/❌|⚠️|ℹ️/);
  });

  it("escapes Markdown and HTML in titles, descriptions and suggestions without altering plain text", () => {
    const report = auditDotConfig("");
    const finding = report.findings[0]!;
    finding.title = "<b>Demo</b> & [label](demo)\r\n### extra";
    finding.summary = "**strong** | `code`\n> quote";
    finding.suggestions = ["<em>item</em> _word_ \\path\n- nested", "1. list"];
    const md = formatConfigAuditMarkdown(report);
    expect(md).toContain("### ❌ 错误 · &lt;b&gt;Demo&lt;/b&gt; &amp; \\[label\\](demo) \\#\\#\\# extra");
    expect(md).toContain("\\*\\*strong\\*\\* \\| \\`code\\` &gt; quote");
    expect(md).toContain("- &lt;em&gt;item&lt;/em&gt; \\_word\\_ \\\\path - nested");
    expect(md).toContain("- 1\\. list");
    expect(md).not.toMatch(/<b>|<em>|\n### extra|\n- nested|\n> quote/);
    const text = formatConfigAuditText(report);
    expect(text).toContain(finding.title);
    expect(text).toContain(finding.summary);
    expect(text).toContain(finding.suggestions[0]);
  });

  it("renders all findings in localized plain text without Markdown syntax", () => {
    const raw = "CONFIG_DEBUG=y\nCONFIG_DEBUG=y";
    const zh = formatConfigAuditText(auditDotConfig(raw));
    const en = formatConfigAuditText(auditDotConfig(raw, { locale: "en-US" }));
    expect(zh).toContain("错误 · 缺少目标平台");
    expect(zh).toContain("相关配置  CONFIG_DEBUG");
    expect(en).toContain("Error · Missing target definition");
    expect(en).toContain("Warning · Duplicate configuration keys");
    expect(en).toContain("Warning · Debug symbols enabled");
    expect(en).toContain("Disable debugging");
    for (const text of [zh, en]) expect(text).not.toMatch(/##|`|undefined/);
  });

  it("reports a clean configuration without empty finding headings", () => {
    for (const format of [formatConfigAuditMarkdown, formatConfigAuditText]) {
      const clean = "CONFIG_TARGET_demo=y";
      expect(format(auditDotConfig(clean))).toContain("未发现问题。");
      const en = format(auditDotConfig(clean, { locale: "en-US" }));
      expect(en).toContain("100/100");
      expect(en).toContain("No issues found.");
      expect(en).not.toContain("###");
    }
  });
});
