import type { BuildMetadata, FailedPackageInfo, LogLine } from "./types.js";

// OSC (including terminal hyperlinks), CSI colours/cursor controls and short escapes.
const ansi = /\x1b\][^\x07\x1b\r\n]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]*[@-~]/g;
const timestamp = /^\s*\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z[ \t]*/;

export function stripAnsi(text: string): string {
  return text.replace(ansi, "");
}

export function preprocessLog(rawLog: string): LogLine[] {
  const rows = rawLog.split(/\r\n?|\n/);
  if (rows.at(-1) === "") rows.pop();
  return rows.map((raw, index) => ({
    lineNumber: index + 1,
    raw,
    clean: stripAnsi(raw)
      .replace(/^\uFEFF/, "")
      .replace(timestamp, "")
      .replace(/^\s*##\[(error|warning)\]\s*(?:\1:\s*)?/i, (_, level: string) => level.toUpperCase() + ": ")
  }));
}

export function extractBuildMetadata(lines: readonly LogLine[]): BuildMetadata {
  const metadata: BuildMetadata = {};
  for (const { clean } of lines) {
    for (const [, name, value] of clean.matchAll(/\b(TARGET|SUBTARGET|ARCH)\s*[:=]\s*["']?([\w.+-]+)/g)) {
      if (name === "TARGET") metadata.target = value;
      if (name === "SUBTARGET") metadata.subtarget = value;
      if (name === "ARCH") metadata.arch = value;
    }
    if (!metadata.makeJobs && /\b(?:g?make)\b/.test(clean)) {
      const jobs = /(?:^|\s)(?:-j|--jobs)(?:[ =]*(\d+|\$\(nproc\)))?(?=\s|$)/.exec(clean);
      if (jobs) metadata.makeJobs = jobs[1] ?? "unlimited";
    }
    const duration = /\b(?:build (?:completed in|time)|duration)\s*:?\s*((?:\d+(?:\.\d+)?[hms] *)+|\d+:\d\d(?::\d\d)?)/i.exec(clean);
    if (duration) metadata.durationHint = duration[1]!.trim();
  }
  return metadata;
}

const makeFailure = /\b(?:g?make)(?:\[\d+\])?:\s*\*{3}.*\bError\s+([1-9]\d*)\b/i;
const packageFailure = /\bpackage\/\S+.*\bfailed to (build|compile|install|download|configure|prepare)\b/i;
const stageSuffix = /\/((?:host\/)?(?:compile|install|download|prepare|configure|check|clean))$/;

function packageTarget(clean: string) {
  // A make error often contains both package/Makefile and a package goal.
  for (const [path] of clean.matchAll(/\bpackage\/[\w+.-]+(?:\/[\w+.-]+)*/g)) {
    const stage = stageSuffix.exec(path)?.[1];
    const packagePath = path.replace(stageSuffix, "").replace(/\/Makefile$/, "");
    if (packagePath === "package" || /^package\/(?:feeds|index|merge|symlinks)$/.test(packagePath)) continue;
    return { packagePath, stage };
  }
}

export function isRecursiveMakeNoise(clean: string): boolean {
  return makeFailure.test(clean) && !packageTarget(clean) &&
    (/g?make\[[12]\]:/.test(clean) || /\b(?:package|include)\/(?:[\w.-]+\.mk|Makefile):/.test(clean));
}

function buildDirectory(clean: string): string | undefined {
  return /\bbuild_dir\/(?:target-[\w.+-]+|hostpkg|host|toolchain-[\w.+-]+)\/[\w.+-]+/.exec(clean)?.[0];
}

function packageName(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return path.startsWith("build_dir/") ? name.replace(/-v?\d[\w.+-]*$/, "") : name;
}

/** Resolve paths in two passes, as the make target often appears after the compiler error. */
export function analyzePackages(lines: readonly LogLine[]) {
  const failures = new Map<string, FailedPackageInfo>();
  const paths: (string | undefined)[] = [];
  const previous: number[] = [];
  let last = -Infinity;
  for (const [i, { clean, lineNumber }] of lines.entries()) {
    const target = packageTarget(clean);
    const path = target?.packagePath ?? buildDirectory(clean);
    paths.push(path);
    if (path) last = i;
    previous.push(last);

    const failure = packageFailure.exec(clean);
    const exit = makeFailure.exec(clean);
    if ((!failure && !exit) || isRecursiveMakeNoise(clean)) continue;

    // Inner make can print just [Makefile:42: compile] after entering a package.
    const localStage = /:\s*((?:host\/)?(?:compile|install|download|prepare|configure))\]/.exec(clean)?.[1];
    const packagePath = path ?? (localStage && i - last <= 20 ? paths[last] : undefined);
    if (!packagePath) continue;
    const action = failure?.[1]?.toLowerCase();
    const stage = target?.stage ?? localStage ?? (action && action !== "build" ? action : "compile");
    const key = packagePath + ":" + stage;
    const info = failures.get(key) ?? { packagePath, packageName: packageName(packagePath), stage, lineNumber };
    if (exit) info.exitCode = Number(exit[1]);
    failures.set(key, info);
  }

  let next = Infinity;
  const packageByLine: (string | undefined)[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    if (paths[i]) next = i;
    const prev = previous[i]!;
    const nearest = i - prev <= next - i ? prev : next;
    // Do not carry a stale package across a long unrelated section of a build.
    packageByLine[i] = Math.abs(nearest - i) <= 20 ? paths[nearest] : undefined;
  }
  return { failedPackages: [...failures.values()], packageByLine };
}
