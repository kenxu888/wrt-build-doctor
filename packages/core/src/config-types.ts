import type { Locale, Severity } from "./types.js";

export type ConfigValueKind = "tristate-y" | "tristate-m" | "unset" | "string" | "number" | "hex";
export type ConfigCategory =
  | "target" | "luci" | "kmod" | "package" | "kernel" | "toolchain" | "image" | "feed" | "other";

export interface ConfigEntry {
  key: string;
  rawValue: string;
  value: boolean | string | number;
  kind: ConfigValueKind;
  category: ConfigCategory;
  packageName?: string;
  /** One-based line of the effective definition. */
  lineNumber: number;
}

export interface DuplicateKeyNotice {
  key: string;
  lineNumbers: number[];
  finalValue: ConfigEntry["value"];
}

export interface ParsedConfig {
  entries: Record<string, ConfigEntry>;
  orderedKeys: string[];
  totalLines: number;
  duplicates: DuplicateKeyNotice[];
  targetSummary: {
    target?: string;
    subtarget?: string;
    profile?: string;
    arch?: string;
    libc?: string;
  };
  packageGroups: {
    luciApps: string[];
    luciThemes: string[];
    luciI18n: string[];
    kmods: string[];
    otherPackages: string[];
    modularPackages: string[];
  };
}

export type ConfigDiffChangeType = "added" | "removed" | "changed" | "mode-changed";

export interface ConfigDiffItem {
  key: string;
  category: ConfigCategory;
  packageName?: string;
  changeType: ConfigDiffChangeType;
  before?: ConfigEntry;
  after?: ConfigEntry;
}

export interface ConfigDiffReport {
  hasChanges: boolean;
  beforeTarget: ParsedConfig["targetSummary"];
  afterTarget: ParsedConfig["targetSummary"];
  targetChanged: boolean;
  counts: { added: number; removed: number; modeChanged: number; changed: number; total: number };
  changes: ConfigDiffItem[];
  packageDelta: { added: string[]; removed: string[]; toModule: string[]; toBuiltIn: string[] };
}

export type ConfigAuditSeverity = Severity;

export interface ConfigAuditFinding {
  id: string;
  severity: ConfigAuditSeverity;
  title: string;
  summary: string;
  suggestions: string[];
  relatedKeys: string[];
}

export interface ConfigAuditReport {
  locale: Locale;
  score: number;
  targetSummary: ParsedConfig["targetSummary"];
  packageStats: {
    /** Packages built into the image. Modules are counted separately. */
    totalEnabled: number;
    luciApps: number;
    luciThemes: number;
    luciI18n: number;
    kmods: number;
    modular: number;
    other: number;
  };
  findings: ConfigAuditFinding[];
}
