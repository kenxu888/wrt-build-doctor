import { parseArgs as parseNodeArgs } from "node:util";
import type { ConfigCategory, Locale } from "@wrt-build-doctor/core";

export type CliCommand = "diagnose" | "diff" | "audit" | "redact";
export type ReportFormat = "text" | "markdown" | "json";

type Action =
  | { command: "diagnose"; file?: string; format: ReportFormat | "forum"; redact: boolean;
      contextLines: number; maxMatches?: number; includeContext: boolean; pretty: boolean; failOnError: boolean }
  | { command: "diff"; before: string; after: string; format: ReportFormat; pretty: boolean; categories?: ConfigCategory[];
      includeUnset: boolean; maxItems?: number; failOnChange: boolean }
  | { command: "audit"; file?: string; format: ReportFormat; pretty: boolean; minScore?: number }
  | { command: "redact"; file?: string; keepEmails: boolean; keepPrivateIps: boolean; summary: boolean };

export type ParsedArgs = { locale: Locale; noColor: boolean } & (
  | { command: "help"; topic?: CliCommand }
  | { command: "version" }
  | (Action & { output?: string })
);

const categories: readonly ConfigCategory[] = [
  "target", "luci", "kmod", "package", "kernel", "toolchain", "image", "feed", "other"
];

function option(zh: string, en: string, argument = "", short?: string) {
  return { type: argument ? "string" : "boolean", ...(short && { short }), argument, "zh-CN": zh, "en-US": en } as const;
}

// Parsing and both help languages share the same option names and shortcuts.
const options = {
  help: option("显示帮助", "Show help", "", "h"),
  version: option("显示版本号", "Show version", "", "v"),
  locale: option("输出语言，默认 zh-CN", "Output language (default zh-CN)", "<zh-CN|en-US>"),
  "no-color": option("禁用终端颜色", "Disable terminal colors"),
  format: option("报告格式，默认 text", "Report format (default text)", "<text|markdown|json>", "f"),
  output: option("写入文件，标准输出留空", "Write to a file and leave stdout empty", "<file>", "o"),
  redact: option("诊断前脱敏", "Redact before diagnosis", "", "r"),
  context: option("上下文行数，默认 3", "Context lines (default 3)", "<N>", "c"),
  "max-matches": option("最多保留的诊断项数，至少 1", "Maximum issues to keep (at least 1)", "<N>"),
  "no-context": option("隐藏 Markdown 或论坛报告的日志片段", "Omit log excerpts in Markdown or forum reports"),
  pretty: option("JSON 使用两个空格缩进，写入文件时也生效", "Indent JSON by two spaces, including in files"),
  "fail-on-error": option("构建失败时返回 2", "Exit 2 if the build failed"),
  category: option("按分类过滤，可用逗号分隔或重复指定", "Filter by category (comma-separated or repeated)", "<list>"),
  "include-unset": option("区分未设置和缺失的配置项", "Distinguish unset from missing entries"),
  "max-items": option("限制显示的变更明细条数", "Limit the number of change rows shown", "<N>"),
  "fail-on-change": option("存在差异时返回 2", "Exit 2 if there are changes"),
  "min-score": option("健康分低于阈值时返回 2（0–100）", "Exit 2 below this health score (0–100)", "<N>"),
  "keep-emails": option("保留邮箱", "Keep email addresses"),
  "keep-private-ips": option("保留私有 IP", "Keep private IP addresses"),
  summary: option("向标准错误输出脱敏统计", "Write redaction counts to stderr")
};

type OptionName = keyof typeof options;
const globals: OptionName[] = ["help", "version", "locale", "no-color"];
interface CommandSpec {
  name: CliCommand;
  alias?: string;
  usage: string;
  "zh-CN": string;
  "en-US": string;
  options: OptionName[];
}
const commands: CommandSpec[] = [
  {
    name: "diagnose", alias: "diag", usage: "<file|->",
    "zh-CN": "诊断 OpenWrt / ImmortalWrt 编译日志", "en-US": "Diagnose an OpenWrt / ImmortalWrt build log",
    options: ["format", "redact", "context", "max-matches", "no-context", "pretty", "output", "fail-on-error"]
  },
  {
    name: "diff", alias: "diff-config", usage: "<before-config> <after-config>",
    "zh-CN": "对比两份 .config", "en-US": "Compare two .config files",
    options: ["format", "category", "include-unset", "max-items", "pretty", "output", "fail-on-change"]
  },
  {
    name: "audit", alias: "audit-config", usage: "<config-file|->",
    "zh-CN": "检查 .config 健康状况", "en-US": "Audit a .config file",
    options: ["format", "pretty", "output", "min-score"]
  },
  {
    name: "redact", usage: "<file|->",
    "zh-CN": "对日志脱敏", "en-US": "Redact a log",
    options: ["keep-emails", "keep-private-ips", "summary", "output"]
  }
];

export function formatHelp(locale: Locale = "zh-CN", topic?: CliCommand): string {
  const en = locale === "en-US";
  const spec = commands.find(item => item.name === topic);
  const label = (item: CommandSpec) => item.alias ? `${item.name} (${item.alias})` : item.name;
  function row(name: OptionName) {
    const opt = options[name];
    const flag = (opt.short ? `-${opt.short}, ` : "    ") + "--" + name;
    const argument = name === "format" && topic === "diagnose" ? "<text|markdown|forum|json>" : opt.argument;
    return `  ${(flag + " " + argument).padEnd(41)}${opt[locale]}`;
  }
  const usage = spec ? `${spec.name} ${spec.usage}` : "<command>";
  const lines = [`${en ? "Usage" : "用法"}  wrt-build-doctor ${usage} [options]`, ""];
  if (spec) {
    lines.push(`${label(spec)}  ${spec[locale]}`, "");
    if (topic === "diff") {
      lines.push((en ? "Categories  " : "可用分类  ") + categories.join(", "), "");
    } else {
      lines.push(en ? "Use - for stdin, or omit the file when piping input." : "用 - 读取标准输入，管道输入时可省略文件名。", "");
    }
    lines.push(en ? "Options" : "命令选项", ...spec.options.map(row));
  } else {
    lines.push(en ? "Commands" : "子命令", ...commands.map(item => `  ${label(item).padEnd(23)}${item[locale]}`),
      "", en ? "Run wrt-build-doctor <command> --help for details." : "运行 wrt-build-doctor <command> --help 查看详细用法。");
  }
  return [...lines, "", en ? "Global options" : "全局选项", ...globals.map(row)].join("\n");
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  // Inspect tokens ourselves so Node's errors can be localized and scoped to the command.
  const { positionals, tokens, values } = parseNodeArgs({ args: argv, options, strict: false, tokens: true });
  const [name, ...files] = positionals;
  const spec = name ? commands.find(item => item.name === name || item.alias === name) : undefined;
  const locale = values.locale === "en-US" ? "en-US" : "zh-CN";
  function invalid(zh: string, en: string): never {
    throw new Error(locale === "en-US" ? en : zh);
  }
  // Validate each occurrence before applying last-value wins for scalar options.
  const selected = new Set<ConfigCategory>();
  const numbers: Partial<Record<"context" | "max-matches" | "max-items" | "min-score", number>> = {};
  let format: ReportFormat = "text";
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const { rawName, value } = token;
    const key = token.name as OptionName;
    if (!Object.hasOwn(options, key) || !(globals.includes(key) || spec?.options.includes(key))) {
      invalid(`未知选项 ${rawName}`, `Unknown option ${rawName}`);
    }
    if (options[key].type === "boolean") {
      if (value !== undefined) invalid(`${rawName} 不接受参数`, `${rawName} takes no value`);
      continue;
    }
    if (value === undefined || !value.trim() || (!token.inlineValue && /^-\D/.test(value))) {
      invalid(`${rawName} 缺少参数值`, `Missing value for ${rawName}`);
    }
    if (key === "locale" && value !== "zh-CN" && value !== "en-US") {
      invalid("--locale 仅支持 zh-CN 或 en-US", "--locale must be zh-CN or en-US");
    }
    if (key === "format") {
      if (value === "text" || value === "markdown" || value === "json") {
        format = value;
      } else if (value !== "forum" || spec?.name !== "diagnose") {
        invalid(`不支持的格式 ${value}`, `Unsupported format ${value}`);
      }
    }
    if (key === "context" || key === "max-matches" || key === "max-items" || key === "min-score") {
      const n = Number(value);
      const min = key === "max-matches" ? 1 : 0;
      const max = key === "min-score" ? 100 : Number.MAX_SAFE_INTEGER;
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
        const range = key === "min-score" ? "0–100" : `>= ${min}`;
        invalid(`--${key} 需要整数（${range}）`, `--${key} requires an integer (${range})`);
      }
      numbers[key] = n;
    }
    if (key === "category") {
      for (const part of value.split(",")) {
        const trimmed = part.trim();
        const category = categories.find(item => item === trimmed);
        if (!category) {
          invalid(`未知分类“${part}”，可用分类 ${categories.join(", ")}`,
            `Unknown category "${part}". Choose from ${categories.join(", ")}`);
        }
        selected.add(category);
      }
    }
  }

  const common = { locale, noColor: !!values["no-color"] } as const;
  if (name !== undefined && !spec) invalid(`未知子命令 ${name}`, `Unknown command ${name}`);
  if (values.version) return { ...common, command: "version" };
  if (values.help) return { ...common, command: "help", topic: spec?.name };
  if (!spec) invalid("缺少子命令，请使用 --help 查看用法", "Missing command. Use --help for usage.");
  const command = spec.name;
  const invalidFiles = command === "diff" ? files.length !== 2 || files.includes("-") : files.length > 1;
  if (invalidFiles || files.some(file => !file.trim())) {
    const usage = `${command} ${spec.usage}`;
    invalid(`文件参数有误，用法 ${usage}`, `Invalid file arguments. Usage  ${usage}`);
  }

  const base = { ...common, output: typeof values.output === "string" ? values.output : undefined };
  const file = files[0];
  if (command === "redact") {
    return { ...base, command, file, keepEmails: !!values["keep-emails"],
      keepPrivateIps: !!values["keep-private-ips"], summary: !!values.summary };
  }
  const report = { ...base, format, pretty: !!values.pretty };
  if (command === "diagnose") {
    return { ...report, command, file, format: values.format === "forum" ? "forum" : format,
      redact: !!values.redact, contextLines: numbers.context ?? 3,
      maxMatches: numbers["max-matches"], includeContext: !values["no-context"],
      failOnError: !!values["fail-on-error"] };
  }
  if (command === "diff") {
    return { ...report, command, before: files[0]!, after: files[1]!,
      categories: selected.size ? [...selected] : undefined, includeUnset: !!values["include-unset"],
      maxItems: numbers["max-items"], failOnChange: !!values["fail-on-change"] };
  }
  return { ...report, command, file, minScore: numbers["min-score"] };
}
