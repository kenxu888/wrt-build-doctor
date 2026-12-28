import { describe, expect, it } from "vitest";
import {
  auditDotConfig, diagnoseBuildLog, diffDotConfigs, isRecursiveMakeNoise, parseDotConfig, preprocessLog
} from "@wrt-build-doctor/core";
import {
  WEB_APP_NAME, auditSamples, categories, diffSample, escapeHtml, logSamples,
  renderAuditView, renderDiagnosisView, renderDiffView, renderShell
} from "../src/index.js";

const attack = "<script>alert(1)</script><img src=x onerror=alert(2)>";
const quoted = '" autofocus onfocus="alert(3)';
const sampleDiff = diffDotConfigs(diffSample.before, diffSample.after);

describe("safe HTML", () => {
  it("escapes text and both attribute delimiters exactly once", () => {
    expect(escapeHtml('&<>"\'')).toBe("&amp;&lt;&gt;&quot;&#39;");
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
    expect(escapeHtml("编译 😀")).toBe("编译 😀");
  });

  it("escapes the matched line, surrounding lines, metadata and suggestions", () => {
    const report = diagnoseBuildLog([attack, "No space left on device " + attack, attack].join("\n"));
    report.buildMetadata.arch = attack;
    report.primaryIssue!.suggestions.push(attack);
    const html = renderDiagnosisView(report);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html.split(escapeHtml(attack))).toHaveLength(6);
  });

  it("escapes config values, platform badges, package names and the search attribute", () => {
    const raw = `CONFIG_TARGET_BOARD="${attack}"`;
    const parsed = parseDotConfig(raw);
    parsed.packageGroups.otherPackages.push(attack);
    const audit = auditDotConfig(parsed);
    expect(renderAuditView(audit, { groups: parsed.packageGroups })).not.toContain("<script>");
    const views = [
      renderAuditView(audit, { groups: parsed.packageGroups, query: quoted }),
      renderDiffView(diffDotConfigs("", raw), { query: quoted })
    ];
    for (const html of views) {
      expect(html).toContain(escapeHtml(attack));
      expect(html).toContain(escapeHtml(quoted));
      expect(html).not.toContain(quoted);
      expect(html).not.toContain("<img");
    }
    const table = renderDiffView(diffDotConfigs("", raw));
    expect(table).toContain("&quot;" + escapeHtml(attack) + "&quot;");
    expect(table).not.toContain("<script>");
  });
});

describe("workspace and empty reports", () => {
  it("imports without a DOM and renders both languages", () => {
    expect(WEB_APP_NAME).toBe("@wrt-build-doctor/web");
    const state = { context: 3, redact: true, includeUnsetToMissing: false, theme: "light" } as const;
    const zh = renderShell({ ...state, tab: "log", locale: "zh-CN" });
    const en = renderShell({ ...state, tab: "diff", locale: "en-US" });
    expect(zh).toContain("纯浏览器本地运行 · 零上传");
    expect(zh).toContain('role="switch" checked');
    for (const n of [1, 3, 5, 10]) expect(zh).toContain(">" + n + "</option>");
    expect(en).toContain("100% Client-Side · No Upload");
    expect(en).toContain("Config Audit");
    expect(en.match(/type="file"/g)).toHaveLength(2);
    expect(en).toContain("Swap sides");
  });

  it("provides a distinct empty state for each tool", () => {
    for (const [view, zh, en] of [
      [renderDiagnosisView, "等待编译日志", "Waiting for a build log"],
      [renderAuditView, "等待固件配置", "Waiting for a config"],
      [renderDiffView, "等待两份配置", "Waiting for two configs"]
    ] as const) {
      expect(view(null)).toContain(zh);
      expect(view(null, { locale: "en-US" })).toContain(en);
    }
  });
});

describe("log diagnosis", () => {
  it.each([
    ["patch", "patch-hunk-failed"], ["header", "missing-header-file"],
    ["image", "rootfs-image-too-big"], ["disk", "disk-space-exhausted"]
  ] as const)("identifies the %s sample", (sample, id) => {
    const report = diagnoseBuildLog(logSamples[sample], { redact: true });
    expect(report.status).toBe("failed");
    expect(report.primaryIssue?.ruleId).toBe(id);
    expect(report.issues).toHaveLength(1);
    const html = renderDiagnosisView(report, { checked: new Set([0]) });
    expect(html).toContain("构建失败");
    expect(html).toContain('data-fix="0" checked');
    expect(html).toContain("复制 L 站 / 社区脱敏求助帖");
    expect(html).toContain("GitHub Summary Markdown");
    expect(html).toContain("下载 JSON 报告");
  });

  it("retains the original line numbers through timestamps, ANSI and 40 recursive failures", () => {
    const lines = preprocessLog(logSamples.patch);
    expect(lines.slice(-40).every(line => isRecursiveMakeNoise(line.clean))).toBe(true);
    expect(logSamples.patch).toContain("\x1b[31m");
    const report = diagnoseBuildLog(logSamples.patch, { contextLines: 1, locale: "en-US" });
    const html = renderDiagnosisView(report);
    expect(html).toContain("Patch failed to apply");
    expect(html).toContain("Affected packages");
    expect(html).toContain("package/network/mesh-view");
    expect(html.match(/class="code-line/g)).toHaveLength(3);
    expect(html).toContain('class="code-line hit"><span>5</span>Hunk #1 FAILED at 64.');
    expect(html).not.toContain("\x1b");
    expect(html).not.toContain("2026-01-08");
  });

  it("shows redaction counts and metadata while keeping private sample data out of the report", () => {
    const masked = diagnoseBuildLog(logSamples.header, { redact: true });
    expect(masked.redaction.total).toBeGreaterThanOrEqual(3);
    const visible = renderDiagnosisView(diagnoseBuildLog(logSamples.header));
    const hidden = renderDiagnosisView(masked);
    for (const value of ["/home/builder/", "ci@example.invalid", "192.168.10.20"]) {
      expect(visible).toContain(value);
      expect(hidden).not.toContain(value);
    }
    expect(hidden).toContain("脱敏次数</dt><dd>" + masked.redaction.total);
    const metadata = renderDiagnosisView(diagnoseBuildLog(logSamples.image));
    for (const value of ["Target ath79/generic", "Arch mips", "-j 2"]) expect(metadata).toContain(value);
  });

  it("distinguishes success, unknown status and secondary findings", () => {
    expect(renderDiagnosisView(diagnoseBuildLog("Build completed successfully"))).toContain("构建成功");
    expect(renderDiagnosisView(diagnoseBuildLog("make -j4", { locale: "en-US" }))).toContain("Unknown status");
    const html = renderDiagnosisView(diagnoseBuildLog(logSamples.header + "\n" + logSamples.disk));
    expect(html).toContain("其他诊断");
    expect(html).toContain("缺少 C/C++ 头文件");
  });
});

describe("config audit", () => {
  const config = parseDotConfig(auditSamples.conflict);
  const report = auditDotConfig(config, { locale: "en-US" });
  const groups = config.packageGroups;

  it("explains conflicts and rootfs pressure, and accepts the compact config", () => {
    expect(report.findings.map(f => f.id)).toEqual(expect.arrayContaining([
      "firewall-coexistence-conflict", "small-rootfs-with-heavy-packages", "luci-missing-i18n-zh"
    ]));
    const html = renderAuditView(report, { groups });
    expect(html).toContain("Conflicting network services");
    expect(html).toContain("CONFIG_TARGET_ROOTFS_PARTSIZE");
    expect(html).toContain("Warning");
    expect(html).toContain("Info");
    for (const value of ["mediatek", "filogic", "ridge-mini", "aarch64", "musl"]) expect(html).toContain(value);
    const healthy = auditDotConfig(auditSamples.healthy);
    expect(healthy.score).toBe(100);
    expect(healthy.findings).toEqual([]);
    expect(renderAuditView(healthy)).toContain("未发现配置问题");
    expect(renderAuditView(auditDotConfig("CONFIG_DEBUG=y"))).toContain("缺少目标平台");
  });

  it.each([[100, "good"], [85, "good"], [84, "caution"], [60, "caution"], [59, "poor"], [0, "poor"]])(
    "colors score %i as %s", (score, rating) => {
      const html = renderAuditView({ ...report, score: Number(score) });
      expect(html).toContain('class="score ' + rating + '"');
      expect(html).toContain('value="' + score + '" max="100"');
    });

  it("filters built-ins separately from modules and searches within each group", () => {
    const all = renderAuditView(report, { groups });
    expect(all).toContain(">kmod-usb-core<");
    expect(all).not.toContain(">tcpdump<");
    const modules = renderAuditView(report, { groups, group: "modularPackages" });
    expect(modules).toContain(">tcpdump<");
    expect(modules).not.toContain(">kmod-usb-core<");
    const apps = renderAuditView(report, { groups, group: "luciApps", query: " DOCK " });
    expect(apps).toContain(">luci-app-dockerman<");
    expect(apps).not.toContain(">luci-app-firewall<");
    expect(renderAuditView(report, { groups, group: "kmods", query: "tcp" })).toContain("No matching results");
  });
});

describe("config diff", () => {
  it.each([
    ["target", "目标", "Target"], ["image", "镜像", "Image"], ["luci", "LuCI", "LuCI"],
    ["kmod", "内核模块", "Kernel module"], ["package", "软件包", "Package"], ["kernel", "内核", "Kernel"],
    ["toolchain", "工具链", "Toolchain"], ["feed", "软件源", "Feed"], ["other", "其他", "Other"]
  ] as const)("localizes %s chips and table cells without changing filter IDs", (id, zh, en) => {
    for (const [locale, label] of [["zh-CN", zh], ["en-US", en]] as const) {
      const html = renderDiffView(sampleDiff, { locale, categories: [id] });
      expect(html).toContain(`data-category="${id}" aria-pressed="true">${label}</button>`);
      expect(html).toContain(`<td>${label}</td>`);
      expect(html.match(/aria-pressed="false"/g)).toHaveLength(8);
    }
  });

  it("offers both localized export actions only when a diff is available", () => {
    expect(renderDiffView(null)).not.toContain('data-action="json"');
    const zh = renderDiffView(sampleDiff);
    const en = renderDiffView(sampleDiff, { locale: "en-US" });
    for (const html of [zh, en]) {
      expect(html).toContain('data-action="copy-diff"');
      expect(html).toContain('data-action="json"');
    }
    expect(zh).toContain("下载 JSON 报告");
    expect(en).toContain("Download JSON report");
  });

  it("covers all categories, target changes, counts and all four package deltas", () => {
    expect(new Set(sampleDiff.changes.map(row => row.category))).toEqual(new Set(categories));
    expect(categories).toHaveLength(9);
    expect(sampleDiff.targetChanged).toBe(true);
    expect(sampleDiff.packageDelta).toEqual({
      added: ["dnsmasq-full", "luci-app-statistics"], removed: ["dnsmasq"],
      toModule: ["kmod-usb-core"], toBuiltIn: ["tcpdump"]
    });
    const html = renderDiffView(sampleDiff);
    for (const label of ["目标平台发生变化", "变更总数", "新增包", "移除包", "改为模块", "改为内置"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("mediatek → rockchip");
    expect(html.match(/data-category=/g)).toHaveLength(9);
    expect(renderDiffView(sampleDiff, { locale: "en-US" })).toContain("Target platform changed");
  });

  it("combines selected categories with case-insensitive key and package searches", () => {
    const html = renderDiffView(sampleDiff, { categories: ["kmod", "luci"], query: "Usb" });
    expect(html).toContain("CONFIG_PACKAGE_kmod-usb-core");
    expect(html).not.toContain("CONFIG_PACKAGE_luci-app-statistics");
    expect(html).not.toContain("CONFIG_TARGET_BOARD");
    expect(renderDiffView(sampleDiff, { categories: [] })).toContain("没有匹配");
    expect(renderDiffView(sampleDiff, { query: "config_kernel" })).toContain("CONFIG_KERNEL_CGROUPS");
    expect(renderDiffView(diffDotConfigs("CONFIG_A=y", "CONFIG_A=y"))).toContain("两份配置没有差异");
  });

  it("distinguishes unset and missing on request", () => {
    expect(renderDiffView(sampleDiff)).not.toContain("CONFIG_EXPERIMENTAL");
    const diff = diffDotConfigs(diffSample.before, diffSample.after, { includeUnsetToMissing: true });
    const html = renderDiffView(diff, { locale: "en-US" });
    expect(html).toContain("CONFIG_EXPERIMENTAL");
    expect(html).toContain("<em>Unset</em>");
    expect(html).toContain("<em>Missing</em>");
  });

  it("limits the filtered table to 200 until expanded", () => {
    const values = Array.from({ length: 205 }, (_, i) => "CONFIG_TEST_" + (1000 + i) + "=y");
    const large = diffDotConfigs("", values.join("\n"));
    const html = renderDiffView(large);
    expect(html).toContain("已显示 200 / 205");
    expect(html).toContain("展开全部");
    expect(html).not.toContain("CONFIG_TEST_1204");
    expect(html.match(/<tr>/g)).toHaveLength(201);
    const full = renderDiffView(large, { expanded: true });
    expect(full).toContain("CONFIG_TEST_1204");
    expect(full).not.toContain("展开全部");
    expect(renderDiffView(large, { query: "1204" })).toContain("CONFIG_TEST_1204");
    expect(renderDiffView(diffDotConfigs("", values.slice(0, 200).join("\n")))).not.toContain("展开全部");
  });
});
