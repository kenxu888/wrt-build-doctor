import { describe, expect, it } from "vitest";
import { diagnoseBuildLog } from "../src/index.js";
import type { DiagnosticRule } from "../src/index.js";

const cascade = "make[2]: *** [package/Makefile:118: package/compile] Error 2";
const tail = Array<string>(45).fill(cascade);
const missing = "entry.c:10: fatal error: demo.h: No such file or directory";
const patch = "Hunk #1 FAILED at 80.";

describe("diagnoseBuildLog", () => {
  it("prioritizes the first concrete failure across packages and a long recursive make tail", () => {
    const rows = [
      "TARGET=ath79 SUBTARGET=generic ARCH=mips make -j8 V=s",
      "make[3]: Entering directory '/work/package/feeds/demo/alpha'",
      "2026-05-01T12:34:56.7890123Z ##[error]\x1b[31m" + patch + "\x1b[0m",
      "ERROR: package/feeds/demo/alpha failed to build.",
      "make[3]: *** [Makefile:33: package/feeds/demo/alpha/compile] Error 2",
      "make[3]: Entering directory '/work/package/feeds/demo/beta'",
      missing,
      "ERROR: package/feeds/demo/beta failed to build.", ...tail
    ];
    const report = diagnoseBuildLog(rows.join("\r\n"), { contextLines: 1 });
    expect(report).toMatchObject({
      status: "failed", locale: "zh-CN", totalLines: rows.length,
      buildMetadata: { target: "ath79", subtarget: "generic", arch: "mips", makeJobs: "8" },
      primaryIssue: {
        ruleId: "patch-hunk-failed", failedPackage: "package/feeds/demo/alpha", lineNumber: 3,
        matchedLine: "ERROR: " + patch, contextBefore: [rows[1]], contextAfter: [rows[3]]
      }
    });
    expect(report.issues).toHaveLength(2);
    expect(report.issues[1]).toMatchObject({ ruleId: "missing-header-file", failedPackage: "package/feeds/demo/beta" });
    expect(report.rawExcerpt).toEqual([rows[1], "ERROR: " + patch, rows[3]]);
    expect(report.failedPackages.map(pkg => pkg.packageName)).toEqual(["alpha", "beta"]);
  });

  it("uses a following target when the compiler omits the package, even before many wrapper errors", () => {
    const report = diagnoseBuildLog([missing, "make[3]: *** [Makefile:5: package/foo/compile] Error 2", ...tail].join("\n"));
    expect(report.primaryIssue).toMatchObject({ ruleId: "missing-header-file", failedPackage: "package/foo", lineNumber: 1 });
    expect(report.issues).toHaveLength(1);
  });

  it("uses build_dir for an error in an unpacked package", () => {
    const report = diagnoseBuildLog("build_dir/target-aarch64_demo/alpha-0.1/src/" + missing);
    expect(report.primaryIssue?.failedPackage).toBe("build_dir/target-aarch64_demo/alpha-0.1");
    expect(report.failedPackages).toEqual([]);
  });

  it("ranks causes before truncation and bounds the context at EOF", () => {
    const report = diagnoseBuildLog("CMake Error at demo.cmake:2\nFailed to connect\nNo space left on device", {
      maxMatches: 1, contextLines: 1
    });
    expect(report.issues).toHaveLength(1);
    expect(report.primaryIssue).toMatchObject({ ruleId: "disk-space-exhausted", contextAfter: [] });
    expect(report.rawExcerpt).toEqual(["Failed to connect", "No space left on device"]);
  });

  it("merges a chain of 50 nearby repeats, preserving evidence, package boundaries and distant recurrences", () => {
    const report = diagnoseBuildLog([
      "make package/alpha/compile", ...Array<string>(50).fill("package/alpha: " + missing),
      "package/beta: " + missing, ...Array<string>(10).fill("still running"), "package/beta: " + missing
    ].join("\n"), { contextLines: 0 });
    expect(report.issues.map(issue => [issue.failedPackage, issue.evidence.length])).toEqual([
      ["package/alpha", 50], ["package/beta", 1], ["package/beta", 1]
    ]);
    expect(report.rawExcerpt).toEqual(["package/alpha: " + missing]);
  });

  it.each([
    ["error: synthetic failure\nERROR: package/demo failed to build.\n" + cascade, 1],
    ["ERROR: package/demo failed to build.\n" + cascade, 1],
    ["##[error]unrecognized packaging abort", 1],
    ["Build completed\nfatal: unknown fixture condition", 2],
    [cascade, 1],
    [cascade + "\nunit.cc:3: error: unknown fixture\nerror: secondary", 2]
  ] as const)("uses an unknown-category fallback for %s", (log, lineNumber) => {
    const report = diagnoseBuildLog(log);
    expect(report.status).toBe("failed");
    expect(report.primaryIssue).toMatchObject({ category: "unknown", lineNumber });
    expect(report.rawExcerpt).toContain(log.startsWith("##") ? "ERROR: unrecognized packaging abort" : log.split("\n")[lineNumber - 1]);
  });

  it.each(["Signing package index", "Build completed", "##[warning]skipped an optional package\nBuild completed successfully"])(
    "detects success · %s", log => {
      expect(diagnoseBuildLog(log)).toMatchObject({
        status: "succeeded", primaryIssue: null, issues: [], rawExcerpt: [], failedPackages: []
      });
    }
  );

  it.each(["", "Compiling demo...", "##[warning]optional item skipped"])("leaves incomplete builds unknown · %s", log => {
    expect(diagnoseBuildLog(log)).toMatchObject({ status: "unknown", primaryIssue: null, issues: [] });
  });

  it("does not let success markers override errors", () => {
    expect(diagnoseBuildLog(missing + "\nSigning package index").status).toBe("failed");
  });
});

const custom: DiagnosticRule = {
  id: "demo-step", category: "config", confidence: 1, severity: "warning",
  match: /demo step/g,
  messages: {
    "zh-CN": { title: "示例步骤", summary: "示例未就绪", suggestions: ["检查配置"] },
    "en-US": { title: "Demo step", summary: "Demo unavailable", suggestions: ["Check the configuration"] }
  }
};

describe("custom rules", () => {
  it("isolates stateful regexes and ranks errors above high-confidence warnings", () => {
    const pattern = /demo step/g;
    pattern.lastIndex = 3;
    const report = diagnoseBuildLog("demo step\ndemo step\ncurl: (28) timeout", {
      locale: "en-US", customRules: [{ ...custom, match: pattern }]
    });
    expect(report.issues.map(issue => issue.ruleId)).toEqual(["download-network-error", "demo-step"]);
    expect(report.issues[1]).toMatchObject({ title: "Demo step", evidence: ["demo step", "demo step"] });
    expect(pattern.lastIndex).toBe(3);
  });

  it("can match across multiple lines independently of excerpt length", () => {
    const rule: DiagnosticRule = {
      ...custom, severity: "error",
      match: ({ index, lines, line, window }) => lines[index] === line && window(1, 1) === "start\nblocked\nstop"
    };
    const report = diagnoseBuildLog("start\nblocked\nstop", { contextLines: 0, customRules: [rule] });
    expect(report.primaryIssue).toMatchObject({ ruleId: "demo-step", lineNumber: 2, severity: "error" });
    expect(report.rawExcerpt).toEqual(["blocked"]);
  });

  it("keeps successful builds successful with warnings and retains fallback errors", () => {
    const options = { customRules: [custom] };
    expect(diagnoseBuildLog("demo step\nBuild completed", options).status).toBe("succeeded");
    expect(diagnoseBuildLog("demo step\nerror: abort", options).primaryIssue?.category).toBe("unknown");
    expect(diagnoseBuildLog("demo step").issues).toEqual([]);
  });
});
