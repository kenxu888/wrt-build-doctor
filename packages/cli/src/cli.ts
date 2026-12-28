import { readFile, writeFile } from "node:fs/promises";
import {
  auditDotConfig, diagnoseBuildLog, diffDotConfigs, formatConfigAuditMarkdown, formatConfigAuditText,
  formatConfigDiffMarkdown, formatConfigDiffText, formatReportJson, formatReportMarkdown,
  formatReportText, redactLog, stripAnsi
} from "@wrt-build-doctor/core";
import { formatHelp, parseArgs } from "./args.js";
import { createColors, type ColorEnv } from "./color.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin(): Promise<string> | string;
  readFile(path: string): Promise<string> | string;
  writeFile(path: string, text: string): Promise<void> | void;
  /** Fallback for both streams when a per-stream override is absent. */
  isTTY: boolean;
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
  env: ColorEnv;
  version: string;
}

async function readStdin(): Promise<string> {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

async function packageVersion(): Promise<string> {
  const manifest = await readFile(new URL("../package.json", import.meta.url), "utf8");
  return JSON.parse(manifest).version;
}

function formatConfigJson(report: object, pretty: boolean): string {
  // Strip terminal controls from config strings before JSON escapes them.
  return JSON.stringify(report, (_key, value) => typeof value === "string" ? stripAnsi(value) : value, pretty ? 2 : undefined);
}

function errorMessage(error: unknown, en: boolean): string {
  if (!(error instanceof Error)) return String(error);
  if ("code" in error && "path" in error) {
    const detail = `${error.path} (${error.code})`;
    switch (error.code) {
      case "ENOENT": return (en ? "File or directory not found  " : "找不到文件或目录  ") + detail;
      case "EISDIR": return (en ? "Expected a file, got a directory  " : "需要文件，当前路径是目录  ") + detail;
      case "EACCES":
      case "EPERM": return (en ? "Permission denied  " : "没有访问权限  ") + detail;
    }
  }
  return error.message;
}

export async function runCli(argv: readonly string[], io: Partial<CliIo> = {}): Promise<number> {
  const stdout = io.stdout ?? (text => process.stdout.write(text));
  const stderr = io.stderr ?? (text => process.stderr.write(text));
  let en = false;
  try {
    const args = parseArgs(argv);
    const { locale, command } = args;
    en = locale === "en-US";
    if (command === "help") {
      stdout(formatHelp(locale, args.topic) + "\n");
      return 0;
    }
    if (command === "version") {
      stdout((io.version ?? await packageVersion()) + "\n");
      return 0;
    }

    const terminal = !args.output && (io.stdoutIsTTY ?? io.isTTY ?? !!process.stdout.isTTY);
    const pretty = command !== "redact" && (args.pretty || terminal);
    const colors = createColors(terminal, io.env ?? process.env, args.noColor);
    async function read(file?: string): Promise<string> {
      if (file === undefined && (io.stdinIsTTY ?? io.isTTY ?? process.stdin.isTTY)) {
        throw new Error(en ? "Missing input file. Use - to read stdin." : "缺少输入文件，可用 - 读取标准输入。");
      }
      if (!file || file === "-") return (io.readStdin ?? readStdin)();
      return io.readFile ? io.readFile(file) : readFile(file, "utf8");
    }

    let text: string;
    let fail = false;
    let summary: string | undefined;
    switch (command) {
      case "diagnose": {
        const report = diagnoseBuildLog(await read(args.file), {
          locale, redact: args.redact, contextLines: args.contextLines, maxMatches: args.maxMatches
        });
        fail = args.failOnError && report.status === "failed";
        if (args.format === "json") {
          text = formatReportJson(report, pretty);
        } else if (args.format === "text") {
          const paint = { failed: colors.red, succeeded: colors.green, unknown: colors.yellow }[report.status];
          text = colors.highlightReport(formatReportText(report), paint);
        } else {
          text = formatReportMarkdown(report, { forForum: args.format === "forum", includeContext: args.includeContext });
        }
        break;
      }
      case "diff": {
        const [before, after] = await Promise.all([read(args.before), read(args.after)]);
        const report = diffDotConfigs(before, after, {
          categories: args.categories, includeUnsetToMissing: args.includeUnset
        });
        fail = args.failOnChange && report.hasChanges;
        const options = { locale, maxItems: args.maxItems };
        if (args.format === "json") text = formatConfigJson(report, pretty);
        else if (args.format === "markdown") text = stripAnsi(formatConfigDiffMarkdown(report, options));
        else {
          const paint = report.hasChanges ? colors.yellow : colors.green;
          text = colors.highlightReport(formatConfigDiffText(report, options), paint);
        }
        break;
      }
      case "audit": {
        const report = auditDotConfig(await read(args.file), { locale });
        fail = args.minScore !== undefined && report.score < args.minScore;
        if (args.format === "json") text = formatConfigJson(report, pretty);
        else if (args.format === "markdown") text = stripAnsi(formatConfigAuditMarkdown(report));
        else text = colors.highlightReport(formatConfigAuditText(report), fail ? colors.red : colors.cyan);
        break;
      }
      case "redact": {
        const result = redactLog(await read(args.file), {
          redactEmails: !args.keepEmails, redactPrivateIps: !args.keepPrivateIps
        });
        text = result.text;
        if (args.summary) {
          const counts = Object.entries(result.summary.counts).map(([key, n]) => `${key}=${n}`);
          summary = [`${en ? "Redactions" : "脱敏次数"} ${result.summary.total}`, ...counts].join(" · ");
        }
        break;
      }
    }

    // The standalone filter preserves the input's line endings, including a missing final newline.
    if (command !== "redact") text += "\n";
    if (args.output) {
      if (io.writeFile) await io.writeFile(args.output, text);
      else await writeFile(args.output, text, "utf8");
      stderr(`${en ? "Wrote" : "已写入"} ${stripAnsi(args.output)}\n`);
    } else {
      stdout(text);
    }
    if (summary) stderr(summary + "\n");
    return fail ? 2 : 0;
  } catch (error) {
    stderr(stripAnsi(errorMessage(error, en)).split(/[\r\n]/, 1)[0] + "\n");
    return 1;
  }
}
