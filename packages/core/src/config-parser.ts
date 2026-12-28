import type { ConfigCategory, ConfigEntry, ParsedConfig } from "./config-types.js";

const packagePrefix = "CONFIG_PACKAGE_";

function categorize(key: string): ConfigCategory {
  // The image prefixes are more specific than CONFIG_TARGET_.
  if (/^CONFIG_(TARGET_(ROOTFS|IMAGES|INITRAMFS|SQUASHFS|EXT4)|GRUB|VMDK|ISO)_/.test(key)) return "image";
  if (key === "CONFIG_ARCH" || key.startsWith("CONFIG_TARGET_")) return "target";
  if (/^CONFIG_(PACKAGE_luci-|LUCI_)/.test(key)) return "luci";
  if (key.startsWith("CONFIG_PACKAGE_kmod-")) return "kmod";
  if (key.startsWith(packagePrefix)) return "package";
  if (/^CONFIG_(KERNEL|LINUX)_/.test(key)) return "kernel";
  if (/^CONFIG_(TOOLCHAIN|GCC_|LIBC|USE_(MUSL|GLIBC|UCLIBC)$)/.test(key)) return "toolchain";
  if (key.startsWith("CONFIG_FEED_")) return "feed";
  return "other";
}

function parseValue(raw: string): Pick<ConfigEntry, "value" | "kind"> | undefined {
  if (raw === "y") return { value: true, kind: "tristate-y" };
  if (raw === "m") return { value: "m", kind: "tristate-m" };
  if (/^"(?:[^"\\]|\\.)*"$/.test(raw)) {
    return { value: raw.slice(1, -1).replace(/\\(["\\])/g, "$1"), kind: "string" };
  }
  if (/^-?\d+$/.test(raw) && Number.isFinite(Number(raw))) return { value: Number(raw), kind: "number" };
  if (/^0x[\da-f]+$/i.test(raw)) return { value: raw, kind: "hex" };
  return undefined;
}

function parseLine(line: string, lineNumber: number): ConfigEntry | undefined {
  const unset = /^#\s+(CONFIG_[\w.+@-]+)\s+is not set$/.exec(line);
  const assignment = unset ? undefined : /^(CONFIG_[\w.+@-]+)\s*=\s*(.*)$/.exec(line);
  const key = unset?.[1] ?? assignment?.[1];
  if (!key) return undefined;
  const rawValue = assignment?.[2] ?? "not-set";
  const parsed = unset || rawValue === "n" ? { value: false, kind: "unset" as const } : parseValue(rawValue);
  if (!parsed) return undefined;
  const entry = { key, rawValue, ...parsed, category: categorize(key), lineNumber };
  return key.startsWith(packagePrefix) ? { ...entry, packageName: key.slice(packagePrefix.length) } : entry;
}

function summarizeTarget(entries: ParsedConfig["entries"]): ParsedConfig["targetSummary"] {
  const summary: ParsedConfig["targetSummary"] = {};
  for (const [field, key] of [
    ["target", "CONFIG_TARGET_BOARD"], ["subtarget", "CONFIG_TARGET_SUBTARGET"],
    ["profile", "CONFIG_TARGET_PROFILE"], ["arch", "CONFIG_ARCH"], ["libc", "CONFIG_LIBC"]
  ] as const) {
    const entry = entries[key];
    if (entry?.kind !== "string" || typeof entry.value !== "string") continue;
    const value = field === "profile" ? entry.value.replace(/^DEVICE_/, "") : entry.value;
    if (value) summary[field] = value;
  }

  // Lowercase platform selectors distinguish boards from flags such as TARGET_MULTI_PROFILE.
  const selectors: { board: string; sub?: string; device?: string }[] = [];
  for (const entry of Object.values(entries)) {
    if (entry.category !== "target" || entry.value !== true) continue;
    const match = /^CONFIG_TARGET_([a-z0-9.-]+)(?:_([a-z0-9_.-]+))?(?:_DEVICE_(.+))?$/.exec(entry.key);
    if (match?.[1]) selectors.push({ board: match[1], sub: match[2], device: match[3] });
  }
  const board = summary.target ?? selectors.find(s => !s.sub && !s.device)?.board ?? selectors[0]?.board;
  if (board) {
    summary.target = board;
    const matching = selectors.filter(s => s.board === board);
    const sub = summary.subtarget ?? matching.find(s => s.sub && !s.device)?.sub ?? matching.find(s => s.sub)?.sub;
    if (sub) summary.subtarget = sub;
    const device = matching.find(s => s.device && (!s.sub || s.sub === sub))?.device;
    if (device) summary.profile ??= device;
  }
  for (const libc of ["musl", "glibc", "uclibc"]) {
    if (entries["CONFIG_USE_" + libc.toUpperCase()]?.value === true) summary.libc ??= libc;
  }
  return summary;
}

function groupPackages(entries: ParsedConfig["entries"]): ParsedConfig["packageGroups"] {
  const groups: ParsedConfig["packageGroups"] = {
    luciApps: [], luciThemes: [], luciI18n: [], kmods: [], otherPackages: [], modularPackages: []
  };
  // Iterating the final entries ensures a redefinition never leaves a package in two groups.
  for (const { packageName: name, kind } of Object.values(entries)) {
    if (!name) continue;
    if (kind === "tristate-m") groups.modularPackages.push(name);
    if (kind !== "tristate-y") continue;
    if (name.startsWith("luci-app-")) groups.luciApps.push(name);
    else if (name.startsWith("luci-theme-")) groups.luciThemes.push(name);
    else if (name.startsWith("luci-i18n-")) groups.luciI18n.push(name);
    else if (name.startsWith("kmod-")) groups.kmods.push(name);
    else groups.otherPackages.push(name);
  }
  for (const group of Object.values(groups)) group.sort();
  return groups;
}

export function parseDotConfig(rawConfig: string): ParsedConfig {
  const lines = rawConfig.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  if (lines.at(-1) === "") lines.pop();
  const entries: ParsedConfig["entries"] = {};
  const orderedKeys: string[] = [];
  const duplicates = new Map<string, number[]>();
  for (const [index, line] of lines.entries()) {
    const entry = parseLine(line.trim(), index + 1);
    if (!entry) continue;
    const previous = entries[entry.key];
    if (previous) {
      const numbers = duplicates.get(entry.key) ?? [previous.lineNumber];
      numbers.push(entry.lineNumber);
      duplicates.set(entry.key, numbers);
    } else {
      orderedKeys.push(entry.key);
    }
    entries[entry.key] = entry;
  }
  return {
    entries, orderedKeys, totalLines: lines.length,
    duplicates: Array.from(duplicates, ([key, lineNumbers]) => ({
      key, lineNumbers, finalValue: entries[key]!.value
    })),
    targetSummary: summarizeTarget(entries),
    packageGroups: groupPackages(entries)
  };
}
