import { describe, expect, it } from "vitest";
import { CLI_PACKAGE_NAME, formatHelp, parseArgs } from "../src/index.js";

describe("parseArgs", () => {
  it("defaults to Chinese text and leaves an omitted input for stdin detection", () => {
    expect(CLI_PACKAGE_NAME).toBe("@wrt-build-doctor/cli");
    expect(parseArgs(["diagnose"])).toMatchObject({
      command: "diagnose", file: undefined, locale: "zh-CN", format: "text", contextLines: 3,
      noColor: false, redact: false, includeContext: true, pretty: false, failOnError: false
    });
    expect(parseArgs(["diff", "a", "b"])).toMatchObject({ format: "text", categories: undefined });
    expect(parseArgs(["audit"])).toMatchObject({ format: "text", file: undefined, minScore: undefined });
  });

  it("accepts global flags on either side of the command and normalizes short options", () => {
    const short = parseArgs(["--locale", "en-US", "diag", "-", "-r", "-c", "0", "-f", "json", "-o", "report",
      "--max-matches", "2", "--no-context", "--pretty", "--fail-on-error", "--no-color"]);
    expect(short).toEqual(parseArgs(["diagnose", "--redact", "--context=0", "--format=json", "--output", "report",
      "--pretty", "--locale=en-US", "--no-color", "--fail-on-error", "--max-matches=2", "--no-context", "-"]));
    expect(short).toMatchObject({ command: "diagnose", file: "-", format: "json", output: "report",
      locale: "en-US", contextLines: 0, maxMatches: 2, redact: true, noColor: true,
      includeContext: false, pretty: true, failOnError: true });
  });

  it.each([
    ["diag", "diagnose", ["log"]],
    ["diff-config", "diff", ["before", "after"]],
    ["audit-config", "audit", ["-"]]
  ] as const)("parses --pretty consistently for %s and its full name", (alias, command, inputs) => {
    expect(parseArgs([command, ...inputs, "-f", "json"])).toMatchObject({ command, pretty: false });
    const flags = ["-f", "json", "--pretty", "-o", "result.json"];
    const args = parseArgs([alias, ...inputs, ...flags]);
    expect(args).toEqual(parseArgs([command, ...flags, ...inputs]));
    expect(args).toMatchObject({ command, format: "json", pretty: true, output: "result.json" });
    expect(() => parseArgs([command, ...inputs, "--pretty=2"])).toThrow("--pretty");
  });

  it("combines repeated and comma-separated categories in order", () => {
    expect(parseArgs(["diff-config", "a", "--category", "luci, kmod", "b", "--category=luci,target",
      "--include-unset", "--max-items", "0", "--fail-on-change", "-o", "result", "-f", "markdown"]))
      .toMatchObject({ command: "diff", before: "a", after: "b", categories: ["luci", "kmod", "target"],
        includeUnset: true, maxItems: 0, failOnChange: true, format: "markdown", output: "result" });
    const all = "target,luci,kmod,package,kernel,toolchain,image,feed,other";
    expect(parseArgs(["diff", "a", "b", "--category", all])).toMatchObject({ categories: all.split(",") });
  });

  it("parses audit thresholds, redact toggles and literal paths after --", () => {
    expect(parseArgs(["audit-config", "-", "--min-score=100", "-f", "json"]))
      .toMatchObject({ command: "audit", file: "-", minScore: 100, format: "json" });
    expect(parseArgs(["audit", "--min-score", "0"])).toMatchObject({ minScore: 0 });
    expect(parseArgs(["redact", "--keep-emails", "--keep-private-ips", "--summary", "--", "-log"]))
      .toMatchObject({ command: "redact", keepEmails: true, keepPrivateIps: true, summary: true, file: "-log" });
  });

  it.each([
    [[], "缺少子命令"], [["typo"], "未知子命令"], [["--locale", "en-US", "typo"], "Unknown command"],
    [["diag", "--unknown"], "--unknown"], [["audit", "-x"], "-x"], [["--locale", "fr"], "--locale"],
    [["diag", "--locale"], "--locale"], [["diag", "--format", "--redact"], "--format"],
    [["diag", "-c"], "-c"], [["audit", "-o"], "-o"], [["redact", "--output="], "--output"],
    [["diag", "--pretty=false"], "--pretty"], [["redact", "--pretty"], "--pretty"], [["diff", "a"], "before-config"],
    [["diff", "a", "b", "c"], "before-config"], [["diff", "-", "b"], "before-config"],
    [["audit", "a", "b"], "config-file"], [["diag", "a", "b"], "file"], [["redact", ""], "file"],
    [["audit", "-f", "forum"], "forum"], [["diff", "a", "b", "-f", "forum"], "forum"],
    [["diag", "-f", "xml"], "xml"], [["redact", "-f", "json"], "-f"],
    [["audit", "--fail-on-error"], "--fail-on-error"], [["diag", "--min-score", "60"], "--min-score"],
    [["diff", "a", "b", "--category", "luci,typo"], "typo"], [["diff", "a", "b", "--category=luci,"], "分类"],
    [["diag", "-c", "-1"], "--context"], [["diag", "--context=1.5"], "--context"],
    [["diag", "-c", "bad", "-c", "1"], "--context"], [["audit", "-f", "forum", "-f", "text"], "forum"],
    [["diag", "--format=xml", "--format=text"], "xml"],
    [["diag", "--max-matches", "0"], "--max-matches"], [["diag", "--max-matches=9007199254740992"], "--max-matches"],
    [["diff", "a", "b", "--max-items", "1x"], "--max-items"], [["audit", "--min-score", "101"], "--min-score"],
    [["audit", "--min-score", "-1"], "--min-score"], [["audit", "--min-score", "1e1"], "--min-score"]
  ] as const)("rejects %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });
});

describe("help and version", () => {
  it("shows global commands and aliases in both languages", () => {
    expect(parseArgs(["-h"])).toEqual(parseArgs(["--help"]));
    expect(parseArgs(["-v"])).toEqual(parseArgs(["--version"]));
    expect(parseArgs(["-v"]).command).toBe("version");
    expect(formatHelp()).toContain("用法");
    expect(formatHelp("en-US")).toContain("Usage");
    for (const name of ["diagnose", "diag", "diff-config", "audit-config", "redact", "--locale", "--no-color"]) {
      expect(formatHelp()).toContain(name);
      expect(formatHelp("en-US")).toContain(name);
    }
  });

  it.each([
    ["diag", "diagnose", "--fail-on-error", "forum"],
    ["diff-config", "diff", "--category", "kmod"],
    ["audit-config", "audit", "--min-score", "100"],
    ["redact", "redact", "--summary", "--keep-emails"]
  ] as const)("shows scoped help for %s without requiring files", (alias, topic, flag, detail) => {
    expect(parseArgs([alias, "-h"])).toMatchObject({ command: "help", topic });
    expect(parseArgs(["--help", topic, "--locale", "en-US"])).toMatchObject({ command: "help", topic, locale: "en-US" });
    for (const locale of ["zh-CN", "en-US"] as const) {
      const help = formatHelp(locale, topic);
      expect(help).toContain(flag);
      expect(help).toContain(detail);
      expect(help).toContain("--output");
      expect(help).toContain(locale === "zh-CN" ? "全局选项" : "Global options");
      if (topic === "redact") expect(help).not.toContain("--pretty");
      else expect(help).toMatch(locale === "zh-CN" ? /--pretty .*两个空格/ : /--pretty .*two spaces/);
      if (topic !== "diagnose") expect(help).not.toContain("forum");
    }
  });
});
