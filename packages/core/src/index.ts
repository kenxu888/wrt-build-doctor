export const PACKAGE_NAME = "@wrt-build-doctor/core";

export type * from "./types.js";
export { analyzePackages, extractBuildMetadata, isRecursiveMakeNoise, preprocessLog, stripAnsi } from "./preprocess.js";
export { redactLog } from "./redactor.js";
export { builtInRules } from "./rules.js";
export { diagnoseBuildLog } from "./diagnose.js";
export { formatReportJson, formatReportMarkdown, formatReportText } from "./formatter.js";

export type * from "./config-types.js";
export { parseDotConfig } from "./config-parser.js";
export { diffDotConfigs } from "./config-diff.js";
export { auditDotConfig } from "./config-audit.js";
export {
  formatConfigDiffMarkdown, formatConfigDiffText, formatConfigAuditMarkdown, formatConfigAuditText
} from "./config-formatter.js";
