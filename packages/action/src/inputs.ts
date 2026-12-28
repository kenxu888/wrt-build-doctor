import type { ConfigCategory, Locale } from "@wrt-build-doctor/core";
import { getBooleanInput, getInput, getIntegerInput, type Env } from "./github.js";

export interface ActionInputs {
  logFiles: string[];
  allowMissingLog: boolean;
  configFile?: string;
  beforeConfig?: string;
  afterConfig?: string;
  locale: Locale;
  redact: boolean;
  contextLines: number;
  maxMatches?: number;
  includeContext: boolean;
  forumSummary: boolean;
  diffCategories?: ConfigCategory[];
  diffMaxItems: number;
  writeSummary: boolean;
  annotate: boolean;
  outputFile?: string;
  failOnError: boolean;
  failOnConfigChange: boolean;
  minAuditScore?: number;
}

const categories: readonly ConfigCategory[] = [
  "target", "luci", "kmod", "package", "kernel", "toolchain", "image", "feed", "other"
];

function parseCategories(value: string): ConfigCategory[] | undefined {
  if (!value) return undefined;
  const selected = new Set<ConfigCategory>();
  for (const part of value.split(",")) {
    const category = categories.find(item => item === part.trim());
    if (!category) throw new Error("Invalid diff-categories entry. Choose from " + categories.join(", ") + ".");
    selected.add(category);
  }
  return [...selected];
}

export function parseActionInputs(env: Env = process.env): ActionInputs {
  const logFiles = getInput("log-file", env).split(/[,\r\n]+/).map(path => path.trim()).filter(Boolean);
  const configFile = getInput("config-file", env) || undefined;
  const beforeConfig = getInput("before-config", env) || undefined;
  const afterConfig = getInput("after-config", env) || undefined;
  if (!!beforeConfig !== !!afterConfig) throw new Error("Provide before-config and after-config together.");
  if (!logFiles.length && !configFile && !beforeConfig) {
    throw new Error("Provide log-file, config-file or both before-config and after-config.");
  }
  const locale = getInput("locale", env) || "zh-CN";
  if (locale !== "zh-CN" && locale !== "en-US") throw new Error("locale must be zh-CN or en-US.");

  return {
    logFiles, configFile, beforeConfig, afterConfig, locale,
    allowMissingLog: getBooleanInput("allow-missing-log", env, false),
    redact: getBooleanInput("redact", env, true),
    contextLines: getIntegerInput("context-lines", env, { min: 0 }) ?? 3,
    maxMatches: getIntegerInput("max-matches", env, { min: 1 }),
    includeContext: getBooleanInput("include-context", env, true),
    forumSummary: getBooleanInput("forum-summary", env, true),
    diffCategories: parseCategories(getInput("diff-categories", env)),
    diffMaxItems: getIntegerInput("diff-max-items", env, { min: 0 }) ?? 50,
    writeSummary: getBooleanInput("write-summary", env, true),
    annotate: getBooleanInput("annotate", env, true),
    outputFile: getInput("output-file", env) || undefined,
    failOnError: getBooleanInput("fail-on-error", env, false),
    failOnConfigChange: getBooleanInput("fail-on-config-change", env, false),
    minAuditScore: getIntegerInput("min-audit-score", env, { min: 0, max: 100 })
  };
}
