import { analyzePackages, extractBuildMetadata, preprocessLog } from "./preprocess.js";
import { redactLog } from "./redactor.js";
import { builtInRules } from "./rules.js";
import type {
  DiagnoseOptions, DiagnosisReport, DiagnosticMatch, DiagnosticRule, LogLine,
  RedactionSummary, RuleContext, Severity
} from "./types.js";

const unknownRule: DiagnosticRule = {
  id: "unknown-error",
  category: "unknown",
  severity: "error",
  confidence: 0.35,
  match: /\b(?:fatal(?: error)?|error|failed):|\bfailed to build\b|^.*\*\*\* .*Error [1-9]\d*\b/i,
  messages: {
    "zh-CN": {
      title: "构建失败，原因待确认",
      summary: "日志中有失败记录，但现有规则无法确定具体原因。",
      suggestions: ["从失败行向前检查首个编译器或脚本错误。", "用 make -j1 V=s 重试失败目标并保留详细日志。"]
    },
    "en-US": {
      title: "Unclassified build failure",
      summary: "The build reported an error that the current rules could not identify.",
      suggestions: ["Look above the failure for the first compiler or script error.", "Retry the failed target with make -j1 V=s and keep the verbose log."]
    }
  }
};

const severityRank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const success = /\bsigning package index\b|\bbuild (?:completed(?: successfully)?|succeeded|finished successfully)\b|process completed with exit code 0\b/i;
const repeatDistance = 8;

function order(a: DiagnosticMatch, b: DiagnosticMatch): number {
  return severityRank[a.severity] - severityRank[b.severity] ||
    b.confidence - a.confidence || a.lineNumber - b.lineNumber;
}

function count(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback;
}

function matches(rule: DiagnosticRule, context: RuleContext): boolean {
  const match = rule.match;
  if (typeof match === "function") return match(context);
  // Stateful regexes supplied by callers must not skip the next line or mutate the caller's lastIndex.
  if (match.global || match.sticky) return new RegExp(match).test(context.line.clean);
  return match.test(context.line.clean);
}

function fallbackRank(text: string): number {
  if (/\bfailed to (?:build|compile|install|download|configure|prepare)\b/i.test(text)) return 2;
  if (/\bmake(?:\[\d+\])?:\s*\*\*\*|process completed with exit code/i.test(text)) return 1;
  return 3;
}

export function diagnoseBuildLog(rawLog: string, options: DiagnoseOptions = {}): DiagnosisReport {
  const locale = options.locale ?? "zh-CN";
  const contextLines = count(options.contextLines, 3);
  const maxMatches = Math.max(1, count(options.maxMatches, Infinity));
  const lines = preprocessLog(rawLog);
  let redaction: RedactionSummary = { total: 0, counts: {} };
  if (options.redact) {
    const result = redactLog(lines.map(line => line.clean).join("\n"));
    redaction = result.summary;
    const safe = result.text.split("\n");
    // Neither callback rules nor derived fields should see the original credentials.
    for (const [index, line] of lines.entries()) line.raw = line.clean = safe[index]!;
  }

  const { failedPackages, packageByLine } = analyzePackages(lines);
  const rules = [...builtInRules, ...options.customRules ?? []];
  const issues: DiagnosticMatch[] = [];
  const recent = new Map<string, { last: number; issue: DiagnosticMatch }>();
  let fallback: LogLine | undefined;
  let succeeded = false;
  const slice = (from: number, to: number) => lines.slice(Math.max(0, from), to).map(line => line.clean);

  function record(rule: DiagnosticRule, line: LogLine) {
    const index = line.lineNumber - 1;
    const failedPackage = packageByLine[index];
    const key = rule.id + "\n" + (failedPackage ?? "");
    const previous = recent.get(key);
    if (previous && index - previous.last <= repeatDistance) {
      previous.last = index;
      previous.issue.evidence.push(line.clean);
      return;
    }

    const message = rule.messages[locale];
    const issue: DiagnosticMatch = {
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      ...message,
      suggestions: [...message.suggestions],
      confidence: Math.min(1, Math.max(0, rule.confidence)),
      lineNumber: line.lineNumber,
      matchedLine: line.clean,
      contextBefore: slice(index - contextLines, index),
      contextAfter: slice(index + 1, index + 1 + contextLines),
      ...(failedPackage && { failedPackage }),
      evidence: [line.clean]
    };
    recent.set(key, { last: index, issue });
    issues.push(issue);
  }

  for (const [index, line] of lines.entries()) {
    const context: RuleContext = {
      line, lines, index,
      window: (before, after = 0) => slice(index - before, index + after + 1).join("\n")
    };
    if (success.test(line.clean)) succeeded = true;
    for (const rule of rules) {
      if (matches(rule, context)) record(rule, line);
    }
    if (matches(unknownRule, context) && (!fallback || fallbackRank(line.clean) > fallbackRank(fallback.clean))) {
      fallback = line;
    }
  }

  // Generic package and recursive make errors are only useful if no precise cause was found.
  if (!issues.some(issue => issue.severity === "error")) {
    const failure = fallback ?? lines[(failedPackages[0]?.lineNumber ?? 0) - 1];
    if (failure) record(unknownRule, failure);
  }

  issues.sort(order);
  const primaryIssue = issues[0] ?? null;
  const status = primaryIssue?.severity === "error" ? "failed" : succeeded ? "succeeded" : "unknown";
  return {
    status, locale, totalLines: lines.length, primaryIssue, issues: issues.slice(0, maxMatches),
    failedPackages, buildMetadata: extractBuildMetadata(lines), redaction,
    rawExcerpt: primaryIssue
      ? [...primaryIssue.contextBefore, primaryIssue.matchedLine, ...primaryIssue.contextAfter]
      : []
  };
}
