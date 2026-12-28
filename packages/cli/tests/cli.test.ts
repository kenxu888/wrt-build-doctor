import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../src/index.js";

const location = "/home/builder/src";
const email = "ci@example.invalid";
const ip = "192.168.10.20";
const privateLine = [location, email, ip].join(" ");
const diskError = "write failed: No space left on device";
const log = ["prepare", privateLine, diskError, "cleanup", "Permission denied"].join("\n");
const board = 'CONFIG_TARGET_BOARD="sample"';
const files: Record<string, string> = {
  log, privateLine,
  before: board,
  after: [board, "CONFIG_PACKAGE_luci-app-demo=y", "CONFIG_PACKAGE_kmod-sample=m", "CONFIG_DEBUG=y"].join("\n"),
  unset: board + "\n# CONFIG_PACKAGE_demo is not set",
  debug: board + "\nCONFIG_DEBUG=y"
};
const ansi = "\x1b[";

async function run(argv: readonly string[], overrides: Partial<CliIo> = {}) {
  let out = "";
  let err = "";
  const writes = new Map<string, string>();
  const code = await runCli(argv, {
    stdout(text) { out += text; },
    stderr(text) { err += text; },
    isTTY: false, env: {}, version: "1.2.3",
    readStdin() { throw new Error("Unexpected stdin read"); },
    readFile(path) {
      if (!Object.hasOwn(files, path)) throw new Error(`Missing file ${path}`);
      return files[path]!;
    },
    writeFile(path, text) { writes.set(path, text); },
    ...overrides
  });
  return { code, out, err, writes };
}

describe("diagnose", () => {
  it("reads a file and reports a build failure without failing by default", async () => {
    const { code, out, err } = await run(["diag", "log"]);
    expect(code).toBe(0);
    expect(out).toContain("构建失败");
    expect(out).toContain(diskError);
    expect(out).toContain(location);
    expect(out).not.toContain(ansi);
    expect(err).toBe("");
  });

  it("redacts before JSON diagnosis, limits matches and keeps the requested context", async () => {
    const { code, out, err } = await run(["diagnose", "-f", "json", "-r", "-c", "1", "--max-matches", "1",
      "--fail-on-error", "--locale", "en-US"], { readStdin: async () => log });
    expect(code).toBe(2);
    expect(err).toBe("");
    const report = JSON.parse(out);
    expect(report).toMatchObject({ locale: "en-US", status: "failed", redaction: { total: 3 },
      primaryIssue: { category: "disk", lineNumber: 3, contextAfter: ["cleanup"] } });
    expect(report.issues).toHaveLength(1);
    expect(report.rawExcerpt).toEqual(["/home/<USER>/src <EMAIL> <PRIVATE_IP>", diskError, "cleanup"]);
    for (const value of [location, email, ip]) expect(out).not.toContain(value);
    expect(out.trim()).not.toContain("\n");
  });

  it.each(["Build succeeded", "Starting build"])("does not fail CI for %s", async input => {
    const result = await run(["diag", "-", "--fail-on-error", "-f", "json", "--pretty"],
      { readStdin: () => input });
    expect(result.code).toBe(0);
    expect(result.out).toContain('\n  "status"');
    expect(JSON.parse(result.out).status).toBe(input === "Build succeeded" ? "succeeded" : "unknown");
  });

  it.each(["markdown", "forum"])("renders %s with optional context and no terminal color", async format => {
    const argv = ["diag", "-f", format, "--locale", "en-US", "log"];
    const { code, out } = await run(argv, { isTTY: true, env: { FORCE_COLOR: "1" } });
    expect(code).toBe(0);
    expect(out).toContain(format === "forum" ? "## OpenWrt build help" : "## OpenWrt build diagnosis");
    expect(out).toContain(diskError);
    expect(out).not.toContain(ansi);
    if (format === "forum") {
      expect(out).toContain("<EMAIL>");
      expect(out).not.toContain(privateLine);
    } else {
      expect(out).toContain(privateLine);
    }
    const hidden = await run([...argv, "--no-context"]);
    expect(hidden.code).toBe(0);
    expect(hidden.out).toContain("Primary cause");
    expect(hidden.out).not.toContain(diskError);
    expect(hidden.out).not.toContain("Log context");
  });
});

describe("diff", () => {
  it("limits display rows without changing counts or CI status", async () => {
    const { code, out } = await run(["diff-config", "before", "after", "--max-items", "1", "--fail-on-change"]);
    expect(code).toBe(2);
    expect(out).toContain("变更总数 3");
    expect(out).toContain("已省略的变更数 2");
    expect(out).toContain("CONFIG_PACKAGE_luci-app-demo");
    expect(out).not.toContain("CONFIG_PACKAGE_kmod-sample");
  });

  it("renders a localized filtered Markdown table", async () => {
    const { code, out } = await run(["diff", "before", "after", "--category=kmod", "--locale=en-US",
      "-f", "markdown"], { isTTY: true });
    expect(code).toBe(0);
    expect(out).toContain("## OpenWrt .config diff");
    expect(out).toContain("| Category |");
    expect(out).toContain("CONFIG_PACKAGE_kmod-sample");
    expect(out).not.toContain("luci-app-demo");
    expect(out).not.toContain(ansi);
  });

  it("filters before evaluating --fail-on-change and preserves all JSON details", async () => {
    const argv = ["diff", "before", "after", "--fail-on-change", "-f", "json", "--max-items", "0"];
    const none = await run([...argv, "--category", "image"]);
    expect(none.code).toBe(0);
    expect(JSON.parse(none.out)).toMatchObject({ hasChanges: false, changes: [] });
    const some = await run([...argv, "--category=luci", "--category=kmod"], { isTTY: true });
    expect(some.code).toBe(2);
    expect(JSON.parse(some.out).changes).toMatchObject([{ category: "luci" }, { category: "kmod" }]);
    expect(some.out).not.toContain(ansi);
  });

  it("only counts missing versus unset when explicitly requested", async () => {
    const argv = ["diff", "before", "unset", "--fail-on-change"];
    expect((await run(argv)).code).toBe(0);
    expect((await run([...argv, "--include-unset"])).code).toBe(2);
  });
});

describe("audit", () => {
  it("allows a score equal to the threshold and fails only below it", async () => {
    const pass = await run(["audit-config", "debug", "--min-score", "90"]);
    expect(pass.code).toBe(0);
    expect(pass.out).toContain("健康分 90/100");
    const fail = await run(["audit", "--min-score", "91", "-f", "json"], { readStdin: () => files.debug! });
    expect(fail.code).toBe(2);
    expect(JSON.parse(fail.out)).toMatchObject({ score: 90, findings: [{ id: "debug-symbols-enabled" }] });
  });

  it("reads explicit stdin and writes localized Markdown to a file", async () => {
    const { code, out, err, writes } = await run(["audit", "-", "-f", "markdown", "-o", "audit.md", "--locale=en-US"],
      { isTTY: true, readStdin: () => board });
    expect(code).toBe(0);
    expect(out).toBe("");
    expect(err).toContain("audit.md");
    expect(writes.get("audit.md")).toContain("## OpenWrt .config audit");
    expect(writes.get("audit.md")).toContain("Health score 100/100");
    expect(writes.get("audit.md")).not.toContain(ansi);
  });
});

describe("redact", () => {
  it("keeps counts on stderr and preserves CRLF and the exact end of the input", async () => {
    const { code, out, err } = await run(["redact", "--summary"], { readStdin: () => privateLine + "\r\nend" });
    expect(code).toBe(0);
    expect(out).toBe("/home/<USER>/src <EMAIL> <PRIVATE_IP>\r\nend");
    expect(err).toContain("脱敏次数 3");
    for (const count of ["username=1", "email=1", "private-ip=1"]) expect(err).toContain(count);
    for (const value of [location, email, ip]) expect(err).not.toContain(value);
  });

  it.each([
    ["--keep-emails", email + " <PRIVATE_IP>"],
    ["--keep-private-ips", "<EMAIL> " + ip]
  ])("honors %s independently and stays silent by default", async (arg, expected) => {
    const { code, out, err } = await run(["redact", "privateLine", arg]);
    expect(code).toBe(0);
    expect(out).toBe("/home/<USER>/src " + expected);
    expect(err).toBe("");
  });

  it("writes just the filtered body to a file even with --summary", async () => {
    const result = await run(["redact", "-", "--keep-emails", "--keep-private-ips", "--locale=en-US",
      "--summary", "--output", "safe.log"], { isTTY: true, readStdin: () => privateLine });
    expect(result.code).toBe(0);
    expect(result.out).toBe("");
    expect(result.writes.get("safe.log")).toBe(`/home/<USER>/src ${email} ${ip}`);
    expect(result.err).toContain("Redactions 1");
    expect(result.err).toContain("safe.log");
  });
});

describe("terminal and output handling", () => {
  it.each([true, false])("can pipe stdin to a colored terminal independently of isTTY=%s", async isTTY => {
    const io = { isTTY, stdinIsTTY: false, stdoutIsTTY: true, readStdin: () => log };
    const { code, out, err } = await run(["diag"], io);
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out).toContain(diskError);
    expect(out).toContain("\x1b[1m首要根因");
    expect(out).toContain("\x1b[36m修复建议");
    const json = await run(["diag", "-f", "json", "--no-color"], io);
    expect(json.out).toBe(JSON.stringify(JSON.parse(json.out), null, 2) + "\n");
  });

  it("uses the stdin override for missing input and the stdout override for explicit input", async () => {
    const io = { isTTY: false, stdinIsTTY: true, stdoutIsTTY: false, readStdin: () => board };
    expect(await run(["audit"], io)).toMatchObject({ code: 1, out: "", err: expect.stringContaining("缺少输入文件") });
    const redirected = await run(["audit", "-"], { ...io, isTTY: true });
    expect(redirected.code).toBe(0);
    expect(redirected.out).toContain("健康分 100/100");
    expect(redirected.out).not.toContain("\x1b");
  });

  it.each([
    [true, {}, [], true],
    [false, {}, [], false],
    [true, { FORCE_COLOR: "1" }, [], true],
    [false, { FORCE_COLOR: "1" }, [], false],
    [true, { FORCE_COLOR: "0" }, [], false],
    [true, { NO_COLOR: "1" }, [], false],
    [true, { FORCE_COLOR: "1", NO_COLOR: "1" }, [], false],
    [true, { FORCE_COLOR: "1" }, ["--no-color"], false]
  ] as const)("handles TTY=%s, env=%j, flags=%j", async (isTTY, env, flags, enabled) => {
    const { code, out } = await run(["diag", "log", ...flags], { isTTY, env });
    expect(code).toBe(0);
    expect(out.includes(ansi)).toBe(enabled);
    expect(out).toContain("构建失败");
  });

  it.each([
    [["diag", "log"], "首要根因", "修复建议", "Primary cause", "Suggested fixes"],
    [["diff", "before", "after"], "变更总数", "软件包变化", "Total changes", "Package changes"],
    [["audit", "debug"], "健康分", "建议", "Health score", "Suggestions"]
  ] as const)("highlights terminal sections and conclusions for %j", async (argv, zhKey, zhTitle, enKey, enTitle) => {
    const terminal = { stdoutIsTTY: true, env: { FORCE_COLOR: "1" } };
    for (const locale of ["zh-CN", "en-US"]) {
      const flags = [...argv, "--locale", locale];
      const color = await run(flags, terminal);
      expect(color.code).toBe(0);
      expect(color.out.startsWith(ansi)).toBe(true);
      expect(color.out).toContain("\x1b[1m" + (locale === "zh-CN" ? zhKey : enKey));
      expect(color.out).toContain("\x1b[36m" + (locale === "zh-CN" ? zhTitle : enTitle) + "\x1b[0m");
      const plain = stripVTControlCharacters(color.out);
      expect((await run([...flags, "--no-color"], terminal)).out).toBe(plain);
      expect((await run(flags, { stdoutIsTTY: true, env: { NO_COLOR: "1" } })).out).toBe(plain);
      expect((await run(flags, { ...terminal, stdoutIsTTY: false })).out).toBe(plain);
      const file = await run([...flags, "-o", "report.txt"], terminal);
      expect(file.out).toBe("");
      expect(file.writes.get("report.txt")).toBe(plain);
      const markdown = await run([...flags, "-f", "markdown"], terminal);
      expect(markdown.code).toBe(0);
      expect(markdown.out).not.toContain("\x1b");
    }
  });

  it("distinguishes audit findings from clean results and unchanged configs", async () => {
    const terminal = { stdoutIsTTY: true, readStdin: () => "CONFIG_DEBUG=y" };
    const findings = await run(["audit", "--locale=en-US"], terminal);
    expect(findings.out).toContain("\x1b[31mError · Missing target definition");
    expect(findings.out).toContain("\x1b[33mWarning · Debug symbols enabled");
    expect((await run(["audit", "before"], terminal)).out).toContain("\x1b[32m未发现问题。");
    expect((await run(["diff", "before", "before"], terminal)).out).toContain("\x1b[32m没有变化。");
  });

  it("does not style log lines that look like section headings", async () => {
    const input = [diskError, "修复建议", "变更总数 1", "警告 · sample"].join("\n");
    const result = await run(["diag"], { stdinIsTTY: false, stdoutIsTTY: true, readStdin: () => input });
    expect(result.out).toContain("\x1b[2m日志行数");
    expect(result.out).toContain("\x1b[36m关键日志上下文\x1b[0m\n" + input + "\n");
  });

  it("removes input color escapes from plain and structured config reports", async () => {
    const io = { stdoutIsTTY: true, readFile: () => 'CONFIG_TARGET_BOARD="\x1b[31msample\x1b[0m"' };
    for (const format of ["text", "markdown", "json"]) {
      const { out, code } = await run(["audit", "board", "--no-color", "-f", format], io);
      expect(code).toBe(0);
      expect(out).toContain("sample");
      expect(out).not.toContain("\x1b");
      if (format === "json") expect(JSON.parse(out).targetSummary.target).toBe("sample");
    }
  });

  it("never styles redirected reports or mixes write notices into stdout", async () => {
    const { code, out, err, writes } = await run(["diag", "log", "-o", "result", "--fail-on-error"],
      { isTTY: true, env: { FORCE_COLOR: "1" } });
    expect(code).toBe(2);
    expect(out).toBe("");
    expect(err).toContain("result");
    expect(writes.get("result")).toContain(diskError);
    expect(writes.get("result")).not.toContain(ansi);
  });

  it.each([
    ["diag", "log"], ["audit", "debug"], ["diff", "before", "after"]
  ])("uses consistent JSON indentation for %s on terminals, pipes and files", async (...argv) => {
    const flags = [...argv, "--format=json"];
    const terminal = { isTTY: false, stdoutIsTTY: true, env: { FORCE_COLOR: "1" } };
    const pipe = { ...terminal, isTTY: true, stdoutIsTTY: false };
    const { code, out } = await run(flags, terminal);
    expect(code).toBe(0);
    expect(out).not.toContain("\x1b");
    const parsed = JSON.parse(out);
    const compact = JSON.stringify(parsed) + "\n";
    const pretty = JSON.stringify(parsed, null, 2) + "\n";
    expect(out).toBe(pretty);
    expect((await run(flags, pipe)).out).toBe(compact);
    expect((await run([...flags, "--pretty"], pipe)).out).toBe(pretty);
    for (const extra of [[], ["--pretty"]]) {
      const result = await run([...flags, ...extra, "-o", "report.json"], terminal);
      expect(result).toMatchObject({ code: 0, out: "", err: expect.stringContaining("report.json") });
      expect(result.writes.get("report.json")).toBe(extra.length ? pretty : compact);
    }
  });

  it("handles help and version without reading input", async () => {
    expect(await run(["--version"])).toMatchObject({ code: 0, out: "1.2.3\n", err: "" });
    expect(await run(["-h"])).toMatchObject({ code: 0, out: expect.stringContaining("用法"), err: "" });
    expect(await run(["diff-config", "--locale", "en-US", "--help"]))
      .toMatchObject({ code: 0, out: expect.stringContaining("Compare two .config files"), err: "" });
  });
});

describe("errors", () => {
  it.each(["diag", "audit", "redact"])("does not wait on a terminal for missing %s input", async command => {
    const { code, err, out } = await run([command], { isTTY: true });
    expect(code).toBe(1);
    expect(out).toBe("");
    expect(err).toContain("缺少输入文件");
  });

  it.each([
    [["bad"], "未知子命令"],
    [["audit", "--unknown"], "未知选项"],
    [["diag", "-c", "oops"], "--context"],
    [["audit", "missing"], "missing"],
    [["diff", "before", "after", "--category", "bad", "--locale=en-US"], "Unknown category"]
  ] as const)("returns 1 with only a short error for %j", async (argv, message) => {
    const { code, out, err, writes } = await run([...argv]);
    expect(code).toBe(1);
    expect(out).toBe("");
    expect(err).toContain(message);
    expect(err.trim().split("\n")).toHaveLength(1);
    expect(writes.size).toBe(0);
  });

  it("handles rejected reads and writes even when CI would otherwise return 2", async () => {
    const read = await run(["redact", "-"], { readStdin: async () => { throw new Error("Pipe closed"); } });
    expect(read).toMatchObject({ code: 1, out: "", err: "Pipe closed\n" });
    const write = await run(["diff", "before", "after", "--fail-on-change", "-o", "report"],
      { writeFile: async () => { throw new Error("Cannot write\n    at writer"); } });
    expect(write).toMatchObject({ code: 1, out: "", err: "Cannot write\n" });
  });
});
