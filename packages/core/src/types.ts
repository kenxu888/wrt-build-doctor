export type Severity = "error" | "warning" | "info";
export type DiagnosticCategory =
  | "dependency" | "patch" | "hash" | "network" | "disk" | "toolchain"
  | "kernel" | "config" | "permission" | "memory" | "syntax" | "package" | "unknown";
export type Locale = "zh-CN" | "en-US";

export interface LogLine {
  /** One-based position in the original log. */
  lineNumber: number;
  raw: string;
  clean: string;
}

export interface DiagnosticMessage {
  title: string;
  summary: string;
  suggestions: readonly string[];
}

export interface RuleContext {
  line: LogLine;
  index: number;
  lines: readonly LogLine[];
  /** Clean text around the current line, independent of the report's contextLines. */
  window(before: number, after?: number): string;
}

export interface DiagnosticRule {
  id: string;
  category: DiagnosticCategory;
  severity: Severity;
  confidence: number;
  messages: Record<Locale, DiagnosticMessage>;
  /** A regex tests the current clean line. A callback can also inspect its neighbours. */
  match: RegExp | ((context: RuleContext) => boolean);
}

export interface DiagnosticMatch extends DiagnosticMessage {
  ruleId: string;
  category: DiagnosticCategory;
  severity: Severity;
  suggestions: string[];
  confidence: number;
  lineNumber: number;
  matchedLine: string;
  contextBefore: string[];
  contextAfter: string[];
  /** Closest package path, including inferred build_dir paths. */
  failedPackage?: string;
  /** One entry per occurrence, including repeats merged into this issue. */
  evidence: string[];
}

export interface FailedPackageInfo {
  packagePath: string;
  packageName: string;
  stage: string;
  lineNumber: number;
  exitCode?: number;
}

export interface BuildMetadata {
  target?: string;
  subtarget?: string;
  arch?: string;
  makeJobs?: string;
  durationHint?: string;
}

export type RedactionRuleId =
  | "authorization" | "bearer" | "token" | "url-credentials"
  | "assignment" | "username" | "email" | "private-ip";

export interface RedactionSummary {
  total: number;
  counts: Partial<Record<RedactionRuleId, number>>;
}

export interface RedactionOptions {
  redactEmails?: boolean;
  redactPrivateIps?: boolean;
}

export interface DiagnoseOptions {
  locale?: Locale;
  contextLines?: number;
  redact?: boolean;
  maxMatches?: number;
  customRules?: DiagnosticRule[];
}

export interface DiagnosisReport {
  status: "failed" | "succeeded" | "unknown";
  locale: Locale;
  totalLines: number;
  primaryIssue: DiagnosticMatch | null;
  issues: DiagnosticMatch[];
  failedPackages: FailedPackageInfo[];
  buildMetadata: BuildMetadata;
  redaction: RedactionSummary;
  rawExcerpt: string[];
}
