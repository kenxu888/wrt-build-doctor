import type { ConfigAuditReport, ConfigDiffReport, ConfigEntry, ParsedConfig } from "./config-types.js";
import type { Locale } from "./types.js";

type DiffOptions = { locale?: Locale; maxItems?: number };
const severityIcons = { error: "❌", warning: "⚠️", info: "ℹ️" };
const packageGroups = ["added", "removed", "toModule", "toBuiltIn"] as const;
const packagePreviewLimit = 3;

const labels = {
  "zh-CN": {
    diff: "OpenWrt .config 差异", audit: "OpenWrt .config 体检", target: "目标平台",
    targetChanged: "目标配置已变化", before: "变更前", after: "变更后", total: "变更总数",
    category: "分类", key: "配置键", change: "变更类型", missing: "不存在", unset: "未启用",
    added: "新增", removed: "移除", changed: "值变更", "mode-changed": "模式切换",
    packageChanges: "软件包变化",
    delta: { added: "新增包", removed: "移除包", toModule: "改为模块", toBuiltIn: "改为内置" },
    unchanged: "没有变化。", filtered: "所选分类没有变化。", omitted: "已省略的变更数", score: "健康分", packages: "内置包",
    apps: "LuCI 应用", themes: "主题", translations: "语言包", kmods: "内核模块包",
    other: "其他包", modular: "模块包", error: "错误", warning: "警告", info: "提示",
    related: "相关配置", suggestions: "建议", clean: "未发现问题。",
    categories: {
      target: "目标", image: "镜像", luci: "LuCI", kmod: "内核模块", package: "软件包",
      kernel: "内核", toolchain: "工具链", feed: "软件源", other: "其他"
    }
  },
  "en-US": {
    diff: "OpenWrt .config diff", audit: "OpenWrt .config audit", target: "Target",
    targetChanged: "Target configuration changed", before: "Before", after: "After", total: "Total changes",
    category: "Category", key: "Key", change: "Change", missing: "Missing", unset: "Not set",
    added: "Added", removed: "Removed", changed: "Value changed", "mode-changed": "Mode changed",
    packageChanges: "Package changes",
    delta: { added: "Added packages", removed: "Removed packages", toModule: "To module", toBuiltIn: "To built-in" },
    unchanged: "No changes.", filtered: "No changes in the selected categories.", omitted: "Changes omitted", score: "Health score", packages: "Built-in packages",
    apps: "LuCI apps", themes: "Themes", translations: "Translations", kmods: "Kernel packages",
    other: "Other packages", modular: "Modules", error: "Error", warning: "Warning", info: "Info",
    related: "Related keys", suggestions: "Suggestions", clean: "No issues found.",
    categories: {
      target: "Target", image: "Image", luci: "LuCI", kmod: "Kernel module", package: "Package",
      kernel: "Kernel", toolchain: "Toolchain", feed: "Feed", other: "Other"
    }
  }
};

// Findings may come from a serialized report. Keep each field on one Markdown line.
function markdownText(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, " ").trim()
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\\x60*_[\]|~#])/g, "\\$1")
    .replace(/^([-+=])/, "\\$1").replace(/^(\d+)([.)])/, "$1\\$2");
}

// Values can contain Markdown table delimiters, HTML and arbitrary runs of backticks.
function inlineCode(value: string): string {
  const text = value.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
  let width = 1;
  for (const [run] of text.matchAll(/\x60+/g)) width = Math.max(width, run.length + 1);
  const fence = "\x60".repeat(width);
  const pad = text.startsWith("\x60") || text.endsWith("\x60") ? " " : "";
  return fence + pad + text + pad + fence;
}

function targetText(summary: ParsedConfig["targetSummary"]): string {
  const { target, subtarget, profile, arch, libc } = summary;
  const platform = [target, subtarget, profile].filter(Boolean).join("/");
  return [platform, arch, libc].filter(Boolean).join(" · ") || "—";
}

function renderDiff(report: ConfigDiffReport, options: DiffOptions, markdown: boolean): string {
  const t = labels[options.locale ?? "zh-CN"];
  const code = markdown ? inlineCode : (value: string) => value;
  const display = (entry?: ConfigEntry) =>
    !entry ? t.missing : entry.kind === "unset" ? t.unset : code(entry.rawValue);
  const { counts, changes } = report;
  const out = [(markdown ? "## " : "") + t.diff, ""];
  if (report.targetChanged) {
    out.push(t.targetChanged, "", "- " + t.before + "  " + code(targetText(report.beforeTarget)),
      "- " + t.after + "  " + code(targetText(report.afterTarget)), "");
  } else {
    out.push(t.target + "  " + code(targetText(report.beforeTarget)), "");
  }
  if (!report.hasChanges) return [...out, report.targetChanged ? t.filtered : t.unchanged].join("\n");
  out.push([
    t.total + " " + counts.total, t.added + " " + counts.added, t.removed + " " + counts.removed,
    t["mode-changed"] + " " + counts.modeChanged, t.changed + " " + counts.changed
  ].join(" · "), "");

  const groups = packageGroups.filter(group => report.packageDelta[group].length > 0);
  if (groups.length) {
    out.push((markdown ? "### " : "") + t.packageChanges, "");
    for (const group of groups) {
      const names = report.packageDelta[group];
      const preview = names.slice(0, packagePreviewLimit);
      const extra = names.length - preview.length;
      out.push("- " + t.delta[group] + " (" + names.length + ")  " + preview.map(code).join(", ") +
        (extra ? " … (+" + extra + ")" : ""));
    }
    out.push("");
  }

  const maxItems = options.maxItems ?? changes.length;
  const limit = Number.isFinite(maxItems) ? Math.max(0, Math.trunc(maxItems)) : changes.length;
  const visible = changes.slice(0, limit);
  if (markdown && visible.length) {
    out.push("| " + [t.category, t.key, t.change, t.before, t.after].join(" | ") + " |", "| --- | --- | --- | --- | --- |");
  }
  for (const { key, category, changeType, before, after } of visible) {
    const from = display(before);
    const to = display(after);
    out.push(markdown
      ? "| " + [t.categories[category], code(key), t[changeType], from, to].join(" | ") + " |"
      : [t.categories[category], key, t[changeType], from + " → " + to].join("  "));
  }
  if (visible.length < changes.length) {
    if (visible.length) out.push("");
    out.push(t.omitted + " " + (changes.length - visible.length));
  }
  return out.join("\n");
}

export function formatConfigDiffMarkdown(report: ConfigDiffReport, options: DiffOptions = {}): string {
  return renderDiff(report, options, true);
}

export function formatConfigDiffText(report: ConfigDiffReport, options: DiffOptions = {}): string {
  return renderDiff(report, options, false);
}

function renderAudit(report: ConfigAuditReport, markdown: boolean): string {
  const t = labels[report.locale];
  const code = markdown ? inlineCode : (value: string) => value;
  const text = markdown ? markdownText : (value: string) => value;
  const stats = report.packageStats;
  const out = [
    (markdown ? "## " : "") + t.audit, "",
    t.score + " " + report.score + "/100 · " + t.target + " " + code(targetText(report.targetSummary)), "",
    [t.packages + " " + stats.totalEnabled, t.apps + " " + stats.luciApps, t.themes + " " + stats.luciThemes,
      t.translations + " " + stats.luciI18n, t.kmods + " " + stats.kmods, t.other + " " + stats.other,
      t.modular + " " + stats.modular].join(" · ")
  ];
  if (!report.findings.length) out.push("", t.clean);
  for (const finding of report.findings) {
    const prefix = markdown ? "### " + severityIcons[finding.severity] + " " : "";
    out.push("", prefix + t[finding.severity] + " · " + text(finding.title), "", text(finding.summary));
    if (finding.relatedKeys.length) out.push("", t.related + "  " + finding.relatedKeys.map(code).join(", "));
    out.push("", t.suggestions, ...finding.suggestions.map(item => "- " + text(item)));
  }
  return out.join("\n");
}

export function formatConfigAuditMarkdown(report: ConfigAuditReport): string {
  return renderAudit(report, true);
}

export function formatConfigAuditText(report: ConfigAuditReport): string {
  return renderAudit(report, false);
}
