import { describe, expect, it } from "vitest";
import {
  diagnoseBuildLog,
  formatReportJson,
  formatReportMarkdown,
  formatReportText
} from "../src/index.js";

const sampleFailedLog = [
  "TARGET=mediatek SUBTARGET=filogic ARCH=aarch64 make -j8 V=s",
  "make[3]: Entering directory '/home/builder/openwrt/package/feeds/luci/luci-app-demo'",
  "2026-05-01T12:34:56.7890123Z ##[error]src/main.c:12:10: fatal error: custom.h: No such file or directory",
  "ERROR: package/feeds/luci/luci-app-demo failed to build.",
  "make[3]: *** [Makefile:42: package/feeds/luci/luci-app-demo/compile] Error 2",
  "make[2]: *** [package/Makefile:118: package/compile] Error 2"
].join("\n");

describe("formatters", () => {
  it("renders GitHub Actions Job Summary Markdown in zh-CN and en-US", () => {
    const zhReport = diagnoseBuildLog(sampleFailedLog, { locale: "zh-CN", contextLines: 1 });
    const zhMd = formatReportMarkdown(zhReport);
    expect(zhMd).toContain("## OpenWrt 构建诊断");
    expect(zhMd).toContain("❌ **构建失败**");
    expect(zhMd).toContain("| 项目 | 结果 |");
    expect(zhMd).toContain("mediatek/filogic");
    expect(zhMd).toContain("### 首要根因");
    expect(zhMd).toContain("### 修复建议");
    expect(zhMd).toContain("- [ ] ");
    expect(zhMd).toContain("<details><summary>关键日志上下文</summary>");

    const enReport = diagnoseBuildLog(sampleFailedLog, { locale: "en-US", contextLines: 1 });
    const enMd = formatReportMarkdown(enReport);
    expect(enMd).toContain("## OpenWrt build diagnosis");
    expect(enMd).toContain("❌ **Build failed**");
    expect(enMd).toContain("### Suggested fixes");
    expect(enMd).toContain("<details><summary>Log context</summary>");
  });

  it("renders redacted forum help Markdown even when diagnoseBuildLog ran without redact", () => {
    const unredacted = diagnoseBuildLog(sampleFailedLog, { redact: false, contextLines: 1 });
    const forumMd = formatReportMarkdown(unredacted, { forForum: true });
    expect(forumMd).toContain("## OpenWrt 构建求助 · 已脱敏摘要");
    expect(forumMd).not.toContain("/home/builder/");
    expect(forumMd).toContain("/home/<USER>/");
    expect(forumMd).not.toContain("<details>");
    expect(forumMd).toContain("请帮忙确认失败原因和修复方法。");
  });

  it("expands code fence length when log excerpt contains triple backticks and supports omitting context", () => {
    const logWithTicks = [
      "echo ```nested```",
      "No space left on device"
    ].join("\n");
    const report = diagnoseBuildLog(logWithTicks, { contextLines: 1 });
    const md = formatReportMarkdown(report);
    expect(md).toContain("````text");
    expect(md).toContain("````");

    const noCtx = formatReportMarkdown(report, { includeContext: false });
    expect(noCtx).not.toContain("<details>");
    expect(noCtx).not.toContain("````text");
  });

  it("renders structured plain text and valid JSON for failed and succeeded reports", () => {
    const failed = diagnoseBuildLog(sampleFailedLog);
    const text = formatReportText(failed);
    expect(text).toContain("OpenWrt 构建诊断 · 构建失败");
    expect(text).toContain("首要根因");
    expect(text).toContain("修复建议");
    expect(text).toContain("受影响的软件包");

    const json = formatReportJson(failed, true);
    const parsed = JSON.parse(json) as ReturnType<typeof diagnoseBuildLog>;
    expect(parsed.status).toBe("failed");
    expect(parsed.primaryIssue?.ruleId).toBe("missing-header-file");

    const ok = diagnoseBuildLog("Signing package index\nBuild completed successfully", { locale: "en-US" });
    expect(formatReportText(ok)).toContain("Build succeeded");
    expect(formatReportText(ok)).toContain("No clear error was identified.");
    expect(formatReportMarkdown(ok)).toContain("✅ **Build succeeded**");
  });
});
