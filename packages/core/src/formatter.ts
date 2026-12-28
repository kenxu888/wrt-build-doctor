import { redactLog } from "./redactor.js";
import type { DiagnosisReport, FailedPackageInfo } from "./types.js";

const labels = {
  "zh-CN": {
    heading: "OpenWrt 构建诊断", forum: "OpenWrt 构建求助 · 已脱敏摘要",
    failed: "构建失败", succeeded: "构建成功", unknown: "状态未知",
    field: "项目", value: "结果", lines: "日志行数", issues: "诊断项", redactions: "脱敏次数",
    target: "目标", arch: "架构", jobs: "并行度", duration: "耗时",
    primary: "首要根因", none: "未发现明确的错误。", line: "行号", count: "命中次数",
    affected: "受影响的软件包", repairs: "修复建议", context: "关键日志上下文",
    other: "其他诊断", question: "请帮忙确认失败原因和修复方法。"
  },
  "en-US": {
    heading: "OpenWrt build diagnosis", forum: "OpenWrt build help · Redacted summary",
    failed: "Build failed", succeeded: "Build succeeded", unknown: "Unknown status",
    field: "Field", value: "Value", lines: "Log lines", issues: "Issues", redactions: "Redactions",
    target: "Target", arch: "Architecture", jobs: "Jobs", duration: "Duration",
    primary: "Primary cause", none: "No clear error was identified.", line: "Line", count: "Occurrences",
    affected: "Affected packages", repairs: "Suggested fixes", context: "Log context",
    other: "Other issues", question: "Can you help confirm the cause and the fix?"
  }
};

function overview(report: DiagnosisReport) {
  const t = labels[report.locale];
  const { target, subtarget, arch, makeJobs, durationHint } = report.buildMetadata;
  const rows = [
    [t.lines, String(report.totalLines)],
    [t.issues, String(report.issues.length)],
    [t.redactions, String(report.redaction.total)]
  ];
  if (target || subtarget) rows.push([t.target, [target, subtarget].filter(Boolean).join("/")]);
  if (arch) rows.push([t.arch, arch]);
  if (makeJobs) rows.push([t.jobs, makeJobs]);
  if (durationHint) rows.push([t.duration, durationHint]);
  return rows;
}

function packageDetails(pkg: FailedPackageInfo): string {
  const code = pkg.exitCode === undefined ? "" : ", exit " + pkg.exitCode;
  return pkg.packagePath + " (" + pkg.stage + code + ", L" + pkg.lineNumber + ")";
}

function markdown(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\\x60*_[\]|])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

// A pasted log may itself contain fenced code or an HTML details tag.
function codeBlock(log: string): string {
  let length = 3;
  for (const [run] of log.matchAll(/\x60+/g)) length = Math.max(length, run.length + 1);
  const fence = "\x60".repeat(length);
  return [fence + "text", log, fence].join("\n");
}

export function formatReportMarkdown(
  report: DiagnosisReport,
  options: { forForum?: boolean; includeContext?: boolean } = {}
): string {
  const { primaryIssue: issue, failedPackages, status } = report;
  const t = labels[report.locale];
  const forum = options.forForum ?? false;
  // Forum output must also be safe when the original diagnosis was unredacted.
  const safe = (text: string) => forum ? redactLog(text).text : text;
  const inline = (text: string) => markdown(safe(text));
  const icon = { failed: "❌", succeeded: "✅", unknown: "❔" }[status];
  const out = ["## " + (forum ? t.forum : t.heading), "", icon + " **" + t[status] + "**"];
  const rows = overview(report);
  if (forum) {
    const metadata = rows.slice(3).map(row => row.map(inline).join(" · "));
    if (metadata.length) out.push("", metadata.join(" / "));
  } else {
    out.push("", "| " + t.field + " | " + t.value + " |", "| --- | --- |",
      ...rows.map(row => "| " + row.map(inline).join(" | ") + " |"));
  }
  if (issue) {
    out.push("", "### " + t.primary, "", "**" + inline(issue.title) + "** · " + t.line + " " + issue.lineNumber +
      " · " + t.count + " " + issue.evidence.length, "", inline(issue.summary));
    if (issue.failedPackage) out.push("", inline(issue.failedPackage));
  } else {
    out.push("", t.none);
  }
  if (failedPackages.length) {
    out.push("", "### " + t.affected, "", ...failedPackages.map(pkg => "- " + inline(packageDetails(pkg))));
  }
  if (issue && !forum) {
    out.push("", "### " + t.repairs, "", ...issue.suggestions.map(s => "- [ ] " + inline(s)));
    if (report.issues.length > 1) {
      out.push("", "### " + t.other, "", ...report.issues.slice(1).map(other =>
        "- L" + other.lineNumber + " · " + inline(other.title)));
    }
  }
  if (options.includeContext !== false && report.rawExcerpt.length) {
    const log = codeBlock(safe(report.rawExcerpt.join("\n")));
    if (forum) out.push("", "### " + t.context, "", log);
    else out.push("", "<details><summary>" + t.context + "</summary>", "", log, "", "</details>");
  }
  if (forum) out.push("", t.question);
  return out.join("\n");
}

export function formatReportText(report: DiagnosisReport): string {
  const { primaryIssue: issue, failedPackages } = report;
  const t = labels[report.locale];
  const out = [t.heading + " · " + t[report.status], ...overview(report).map(row => row.join("  "))];
  if (issue) {
    out.push("", t.primary + " · " + issue.title + " (L" + issue.lineNumber + ", " + t.count + " " + issue.evidence.length + ")",
      issue.summary);
    if (issue.failedPackage) out.push(issue.failedPackage);
    out.push("", t.repairs, ...issue.suggestions.map(s => "- " + s));
  } else {
    out.push("", t.none);
  }
  if (failedPackages.length) out.push("", t.affected, ...failedPackages.map(packageDetails));
  if (report.issues.length > 1) {
    out.push("", t.other, ...report.issues.slice(1).map(other => "L" + other.lineNumber + " " + other.title));
  }
  if (report.rawExcerpt.length) out.push("", t.context, ...report.rawExcerpt);
  return out.join("\n");
}

export function formatReportJson(report: DiagnosisReport, pretty = false): string {
  return JSON.stringify(report, null, pretty ? 2 : undefined);
}
