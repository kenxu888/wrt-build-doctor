import { parseDotConfig } from "./config-parser.js";
import type {
  ConfigCategory, ConfigDiffChangeType, ConfigDiffReport, ConfigEntry, ParsedConfig
} from "./config-types.js";

const priority: Record<ConfigCategory, number> = {
  target: 0, image: 1, luci: 2, kmod: 3, package: 4, kernel: 5, toolchain: 6, feed: 7, other: 8
};

function changeType(
  before: ConfigEntry | undefined, after: ConfigEntry | undefined, includeUnsetToMissing: boolean
): ConfigDiffChangeType | undefined {
  if (!before) return after?.kind === "unset" && !includeUnsetToMissing ? undefined : "added";
  if (!after) return before.kind === "unset" && !includeUnsetToMissing ? undefined : "removed";
  if (before.kind === after.kind && before.value === after.value) return undefined;
  if (before.kind === "unset") return "added";
  if (after.kind === "unset") return "removed";
  if ((before.kind === "tristate-y" && after.kind === "tristate-m") ||
      (before.kind === "tristate-m" && after.kind === "tristate-y")) return "mode-changed";
  return "changed";
}

function isSelected(entry?: ConfigEntry): boolean {
  return entry?.kind === "tristate-y" || entry?.kind === "tristate-m";
}

export function diffDotConfigs(
  beforeRaw: string | ParsedConfig,
  afterRaw: string | ParsedConfig,
  options: { includeUnsetToMissing?: boolean; categories?: ConfigCategory[] } = {}
): ConfigDiffReport {
  const oldConfig = typeof beforeRaw === "string" ? parseDotConfig(beforeRaw) : beforeRaw;
  const newConfig = typeof afterRaw === "string" ? parseDotConfig(afterRaw) : afterRaw;
  const beforeTarget = oldConfig.targetSummary;
  const afterTarget = newConfig.targetSummary;
  // The platform comparison describes the inputs even when the change list is filtered.
  const fields = ["target", "subtarget", "profile", "arch", "libc"] as const;
  const targetChanged = fields.some(field => beforeTarget[field] !== afterTarget[field]);
  const counts = { added: 0, removed: 0, changed: 0, modeChanged: 0, total: 0 };
  const changes: ConfigDiffReport["changes"] = [];
  const packageDelta: ConfigDiffReport["packageDelta"] = { added: [], removed: [], toModule: [], toBuiltIn: [] };
  const keys = new Set([...oldConfig.orderedKeys, ...newConfig.orderedKeys]);
  for (const key of keys) {
    const before = oldConfig.entries[key];
    const after = newConfig.entries[key];
    const entry = after ?? before;
    if (!entry || (options.categories && !options.categories.includes(entry.category))) continue;
    const type = changeType(before, after, options.includeUnsetToMissing ?? false);
    if (!type) continue;

    const { category, packageName } = entry;
    changes.push({ key, category, changeType: type, before, after, ...(packageName && { packageName }) });
    counts[type === "mode-changed" ? "modeChanged" : type]++;
    if (packageName) {
      if (type === "mode-changed") {
        const group = after?.kind === "tristate-m" ? "toModule" : "toBuiltIn";
        packageDelta[group].push(packageName);
      } else if (!isSelected(before) && isSelected(after)) {
        packageDelta.added.push(packageName);
      } else if (isSelected(before) && !isSelected(after)) {
        packageDelta.removed.push(packageName);
      }
    }
  }
  counts.total = changes.length;
  changes.sort((a, b) => priority[a.category] - priority[b.category] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const group of Object.values(packageDelta)) group.sort();
  return { hasChanges: counts.total > 0, beforeTarget, afterTarget, targetChanged, counts, changes, packageDelta };
}
