import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  auditDotConfig, diagnoseBuildLog, diffDotConfigs, formatConfigAuditMarkdown, formatConfigDiffMarkdown,
  formatReportMarkdown, parseDotConfig, redactLog, stripAnsi, type ConfigAuditReport, type ConfigDiffReport,
  type DiagnosisReport, type ParsedConfig
} from "@wrt-build-doctor/core";
import { formatOutputEntry, formatStepSummary, formatWorkflowCommand, type Env } from "./github.js";
import { parseActionInputs, type ActionInputs } from "./inputs.js";

export interface ActionIo {
  env: Env;
  cwd: string | (() => string);
  stdout(text: string): void;
  stderr(text: string): void;
  fileExists(path: string): boolean | Promise<boolean>;
  readFile(path: string): string | Promise<string>;
  writeFile(path: string, text: string): void | Promise<void>;
  appendFile(path: string, text: string): void | Promise<void>;
}

export interface ActionOutputs {
  status: DiagnosisReport["status"] | "skipped";
  primary_rule_id: string;
  primary_title: string;
  failed_packages: string;
  audit_score: string;
  config_has_changes: string;
  report_markdown: string;
  forum_markdown: string;
  output_file: string;
}

export interface ActionResult {
  exitCode: 0 | 1;
  outputs?: ActionOutputs;
  error?: string;
}

interface Reports {
  logFile?: string;
  diagnosis?: DiagnosisReport;
  audit?: ConfigAuditReport;
  diff?: ConfigDiffReport;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

function missingFile(input: string, paths: string[]) {
  return new Error("File not found for " + input + " (" + paths.join(", ") + ").");
}

function skippedLogMessage(inputs: ActionInputs): string {
  return inputs.locale === "zh-CN" ? "未找到日志文件，已跳过日志诊断。" : "No log file found. Skipping build diagnosis.";
}

async function analyze(inputs: ActionInputs, io: ActionIo, cwd: string): Promise<Reports> {
  // A workflow often audits the same file it uses as the new side of a diff.
  const configs = new Map<string, ParsedConfig>();
  async function config(input: string, path: string) {
    const absolute = resolve(cwd, path);
    const cached = configs.get(absolute);
    if (cached) return cached;
    if (!await io.fileExists(absolute)) throw missingFile(input, [path]);
    const parsed = parseDotConfig(await io.readFile(absolute));
    configs.set(absolute, parsed);
    return parsed;
  }

  const reports: Reports = {};
  const { locale, redact, contextLines, maxMatches } = inputs;
  for (const path of inputs.logFiles) {
    const absolute = resolve(cwd, path);
    if (!await io.fileExists(absolute)) continue;
    reports.logFile = path;
    const log = await io.readFile(absolute);
    reports.diagnosis = diagnoseBuildLog(log, { locale, redact, contextLines, maxMatches });
    break;
  }
  if (inputs.logFiles.length && !reports.logFile && !inputs.allowMissingLog) {
    throw missingFile("log-file", inputs.logFiles);
  }
  if (inputs.configFile) {
    reports.audit = auditDotConfig(await config("config-file", inputs.configFile), { locale });
  }
  if (inputs.beforeConfig && inputs.afterConfig) {
    const before = await config("before-config", inputs.beforeConfig);
    const after = await config("after-config", inputs.afterConfig);
    reports.diff = diffDotConfigs(before, after, { categories: inputs.diffCategories });
  }
  return reports;
}

function prepareOutputs(inputs: ActionInputs, { diagnosis, audit, diff }: Reports): ActionOutputs {
  const { locale, includeContext } = inputs;
  const sections = ["# OpenWrt / ImmortalWrt Build Doctor"];
  if (diagnosis) sections.push(formatReportMarkdown(diagnosis, { includeContext }));
  else if (inputs.logFiles.length) sections.push(skippedLogMessage(inputs));
  // Redact the rendered config so changes between two private values still count.
  const configText = (text: string) => inputs.redact ? redactLog(text).text : stripAnsi(text);
  if (audit) sections.push(configText(formatConfigAuditMarkdown(audit)));
  if (diff) sections.push(configText(formatConfigDiffMarkdown(diff, { locale, maxItems: inputs.diffMaxItems })));

  let forum = "";
  if (diagnosis && inputs.forumSummary) {
    forum = formatReportMarkdown(diagnosis, { forForum: true, includeContext });
    const title = locale === "zh-CN" ? "一键复制社区 / L 站脱敏求助摘要" : "Copy the redacted forum summary";
    // Expose the source Markdown in one copyable block, including its nested log fence.
    let width = 3;
    for (const [run] of forum.matchAll(/\x60+/g)) width = Math.max(width, run.length + 1);
    const fence = "\x60".repeat(width);
    sections.push([
      "<details><summary>" + title + "</summary>", "", fence + "markdown", forum, fence, "", "</details>"
    ].join("\n"));
  }
  return {
    status: diagnosis?.status ?? "skipped",
    primary_rule_id: diagnosis?.primaryIssue?.ruleId ?? "",
    primary_title: diagnosis?.primaryIssue?.title ?? "",
    failed_packages: JSON.stringify([...new Set(diagnosis?.failedPackages.map(pkg => pkg.packagePath))]),
    audit_score: audit?.score.toString() ?? "",
    config_has_changes: diff?.hasChanges.toString() ?? "",
    report_markdown: sections.join("\n\n") + "\n",
    forum_markdown: forum,
    output_file: inputs.outputFile ?? ""
  };
}

function annotate(inputs: ActionInputs, reports: Reports, stdout: ActionIo["stdout"]) {
  const { logFile, diagnosis, audit, diff } = reports;
  const safePath = (file: string) => inputs.redact ? redactLog(file).text : stripAnsi(file);
  const issue = diagnosis?.primaryIssue;
  if (inputs.logFiles.length && !logFile) {
    stdout(formatWorkflowCommand("notice", skippedLogMessage(inputs)) + "\n");
  }
  if (issue && issue.severity !== "info" && logFile) {
    stdout(formatWorkflowCommand(issue.severity, issue.summary, {
      title: issue.title, file: safePath(logFile), line: issue.lineNumber
    }) + "\n");
  }
  if (audit && inputs.configFile) {
    for (const finding of audit.findings) {
      if (finding.severity === "info") continue;
      stdout(formatWorkflowCommand(finding.severity, finding.summary, {
        title: finding.title, file: safePath(inputs.configFile)
      }) + "\n");
    }
    if (inputs.minAuditScore !== undefined && audit.score < inputs.minAuditScore) {
      const label = inputs.locale === "zh-CN" ? "体检分数" : "Audit score";
      stdout(formatWorkflowCommand("error", label + " " + audit.score + " < min-audit-score " + inputs.minAuditScore) + "\n");
    }
  }
  if (diff?.hasChanges) {
    const label = inputs.locale === "zh-CN" ? ".config 变更总数" : ".config changes";
    stdout(formatWorkflowCommand(inputs.failOnConfigChange ? "error" : "warning", label + " " + diff.counts.total) + "\n");
  }
}

export async function runAction(overrides: Partial<ActionIo> = {}): Promise<ActionResult> {
  const io: ActionIo = {
    env: process.env,
    cwd: process.cwd,
    stdout: text => process.stdout.write(text),
    stderr: text => process.stderr.write(text),
    fileExists,
    readFile: path => readFile(path, "utf8"),
    async writeFile(path, text) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, "utf8");
    },
    appendFile,
    ...overrides
  };
  try {
    const inputs = parseActionInputs(io.env);
    const cwd = typeof io.cwd === "function" ? io.cwd() : io.cwd;
    const reports = await analyze(inputs, io, cwd);
    const outputs = prepareOutputs(inputs, reports);
    const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = io.env;
    if (inputs.outputFile) await io.writeFile(resolve(cwd, inputs.outputFile), outputs.report_markdown);
    if (inputs.writeSummary && GITHUB_STEP_SUMMARY) {
      const path = resolve(cwd, GITHUB_STEP_SUMMARY);
      const used = await io.fileExists(path) ? Buffer.byteLength(await io.readFile(path)) : 0;
      const summary = formatStepSummary(outputs.report_markdown, used);
      if (summary) await io.appendFile(path, summary);
      else if (inputs.annotate) {
        io.stdout(formatWorkflowCommand("warning", "作业摘要已满。 Step summary full. Save the report with output-file.") + "\n");
      }
    }
    if (GITHUB_OUTPUT) {
      const entries = Object.entries(outputs).map(([name, value]) => formatOutputEntry(name, value));
      await io.appendFile(resolve(cwd, GITHUB_OUTPUT), entries.join(""));
    }
    if (inputs.annotate) annotate(inputs, reports, io.stdout);
    const fail = (inputs.failOnError && outputs.status === "failed") ||
      (inputs.failOnConfigChange && reports.diff?.hasChanges) ||
      (inputs.minAuditScore !== undefined && reports.audit && reports.audit.score < inputs.minAuditScore);
    return { exitCode: fail ? 1 : 0, outputs };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const message = redactLog(detail).text.replace(/[\r\n\u2028\u2029]+/g, " ").trim() || "Action failed.";
    io.stdout(formatWorkflowCommand("error", message) + "\n");
    io.stderr(message + "\n");
    return { exitCode: 1, error: message };
  }
}
