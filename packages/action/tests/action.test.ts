import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseActionInputs, runAction, STEP_SUMMARY_MAX_BYTES, type ActionIo, type Env } from "../src/index.js";

const root = resolve("virtual-workspace");
const log = { INPUT_LOG_FILE: "build.log" };
const audit = { INPUT_CONFIG_FILE: "current.config" };
const diff = { INPUT_BEFORE_CONFIG: "old.config", INPUT_AFTER_CONFIG: "current.config" };
const channels = { GITHUB_OUTPUT: "outputs", GITHUB_STEP_SUMMARY: "summary" };
const sample = "/home/builder/src ci@example.invalid 192.168.10.20";
const failure = [
  sample, "No space left on device", "make[3]: *** [package/demo/compile] Error 1"
].join("\n");
const board = 'CONFIG_TARGET_BOARD="demo"\n';
const files = {
  "build.log": failure,
  "old.config": board + "CONFIG_PACKAGE_luci-app-demo=m\n",
  "current.config": board + "CONFIG_PACKAGE_luci-app-demo=y\nCONFIG_DEBUG=y\n"
};

async function simulate(env: Env, data: Record<string, string> = files, io: Partial<ActionIo> = {}) {
  const disk = new Map(Object.entries(data).map(([path, text]) => [resolve(root, path), text]));
  const reads: string[] = [];
  let stdout = "";
  let stderr = "";
  const result = await runAction({
    cwd: root, env,
    stdout(text) { stdout += text; },
    stderr(text) { stderr += text; },
    fileExists: path => disk.has(path),
    readFile(path) {
      reads.push(path);
      if (!disk.has(path)) throw new Error("Missing " + path);
      return disk.get(path)!;
    },
    writeFile(path, text) { disk.set(path, text); },
    appendFile(path, text) { disk.set(path, (disk.get(path) ?? "") + text); },
    ...io
  });
  return { ...result, stdout, stderr, reads, file: (path: string) => disk.get(resolve(root, path)) };
}

describe("build diagnosis", () => {
  it("selects the first existing candidate in order and redacts the summary and outputs by default", async () => {
    const run = await simulate({
      ...channels, "INPUT_LOG-FILE": "missing.log, \r\n build.log,\nother.log"
    }, { ...files, "other.log": "Build succeeded" });
    expect(run.reads).toEqual([resolve(root, "build.log")]);
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.outputs).toMatchObject({
      status: "failed", primary_rule_id: "disk-space-exhausted", primary_title: "构建磁盘空间不足",
      failed_packages: '["package/demo"]', audit_score: "", config_has_changes: "", output_file: ""
    });
    expect(run.stdout).toContain("::error title=构建磁盘空间不足,file=build.log,line=2::");
    expect(run.file("summary")).toContain("## OpenWrt 构建诊断");
    expect(run.file("summary")).toContain("<details><summary>一键复制社区 / L 站脱敏求助摘要</summary>");
    expect(run.outputs?.forum_markdown).toContain("已脱敏摘要");
    expect(run.file("summary")).toContain(run.outputs!.forum_markdown);
    expect(run.file("outputs")).toContain("primary_rule_id=disk-space-exhausted\n");
    for (const text of [run.file("summary"), run.file("outputs"), run.outputs?.forum_markdown]) {
      expect(text).toContain("/home/<USER>/src <EMAIL> <PRIVATE_IP>");
      expect(text).not.toMatch(/32750|example\.invalid|192\.168/);
    }
  });

  it.each([["Build succeeded", "succeeded"], ["Compiling package", "unknown"]])(
    "returns %s without failing when fail-on-error is enabled", async (content, status) => {
      const run = await simulate({ ...log, INPUT_FAIL_ON_ERROR: "1" }, { "build.log": content });
      expect(run.exitCode).toBe(0);
      expect(run.outputs).toMatchObject({ status, primary_rule_id: "", primary_title: "", failed_packages: "[]" });
      expect(run.stdout).toBe("");
    }
  );

  it("keeps the forum report redacted when the main report explicitly includes unredacted context", async () => {
    const run = await simulate({ ...log, INPUT_REDACT: "no", INPUT_LOCALE: "en-US" });
    expect(run.outputs?.report_markdown).toContain(sample);
    expect(run.outputs?.forum_markdown).toContain("Redacted summary");
    expect(run.outputs?.forum_markdown).toContain("<EMAIL>");
    expect(run.outputs?.forum_markdown).not.toMatch(/32750|example\.invalid|192\.168/);
  });

  it("keeps embedded log fences inside a single copyable Markdown block", async () => {
    const run = await simulate(log, { "build.log": "No space left on device\n\x60\x60\x60\x60\n" });
    const { report_markdown, forum_markdown } = run.outputs!;
    expect(forum_markdown).toContain("\x60".repeat(5) + "text\n");
    const outer = "\x60".repeat(6);
    expect(report_markdown.endsWith(outer + "markdown\n" + forum_markdown + "\n" + outer + "\n\n</details>\n")).toBe(true);
  });

  it("applies the context and issue limits to the report", async () => {
    const data = { "build.log": "earlier\nNo space left on device\nPermission denied\n" };
    const run = await simulate({ ...log, INPUT_CONTEXT_LINES: "0", INPUT_MAX_MATCHES: "1" }, data);
    expect(run.outputs?.report_markdown).toContain("No space left on device");
    expect(run.outputs?.report_markdown).not.toMatch(/earlier|Permission denied|其他诊断/);
    const hidden = await simulate({ ...log, INPUT_INCLUDE_CONTEXT: "false" }, data);
    expect(hidden.outputs?.report_markdown).toContain("其他诊断");
    expect(hidden.outputs?.report_markdown).not.toContain("No space left on device");
    expect(hidden.outputs?.forum_markdown).not.toContain("关键日志上下文");
  });

  it("can disable annotations, job summary and forum text independently of outputs and exit status", async () => {
    const run = await simulate({
      ...log, ...channels, INPUT_FORUM_SUMMARY: "0", INPUT_WRITE_SUMMARY: "false", INPUT_ANNOTATE: "no",
      INPUT_FAIL_ON_ERROR: "yes"
    });
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
    expect(run.file("summary")).toBeUndefined();
    expect(run.file("outputs")).toContain("status=failed\n");
    expect(run.file("outputs")).toContain("forum_markdown=\n");
    expect(run.outputs?.report_markdown).not.toContain("求助");
  });
});

describe("allow-missing-log", () => {
  const optional = {
    INPUT_LOG_FILE: "missing.log,\nabsent.log", "INPUT_ALLOW-MISSING-LOG": "true", INPUT_FAIL_ON_ERROR: "true"
  };

  it("publishes a skipped result and one notice when only missing logs were supplied", async () => {
    const run = await simulate({ ...optional, ...channels });
    expect(run.exitCode).toBe(0);
    expect(run.reads).toEqual([]);
    expect(run.stderr).toBe("");
    expect(run.stdout).toMatch(/^::notice::未找到日志文件[^\n]*\n$/);
    expect(run.outputs).toMatchObject({
      status: "skipped", primary_rule_id: "", primary_title: "", failed_packages: "[]", forum_markdown: "",
      audit_score: "", config_has_changes: ""
    });
    expect(run.file("outputs")).toContain("status=skipped\n");
    expect(run.file("summary")).toContain("已跳过日志诊断");
  });

  it("continues both config tasks and respects their failure gates", async () => {
    const env = { ...optional, ...audit, ...diff, INPUT_LOCALE: "en-US" };
    const run = await simulate(env);
    expect(run.exitCode).toBe(0);
    expect(run.outputs).toMatchObject({ status: "skipped", audit_score: "90", config_has_changes: "true" });
    expect(run.outputs?.report_markdown).toContain("## OpenWrt .config audit");
    expect(run.outputs?.report_markdown).toContain("## OpenWrt .config diff");
    expect(run.stdout).toContain("::notice::No log file found");
    expect(run.stdout.match(/::notice::/g)).toHaveLength(1);
    expect((await simulate({ ...env, INPUT_MIN_AUDIT_SCORE: "91" })).exitCode).toBe(1);
    expect((await simulate({ ...env, INPUT_FAIL_ON_CONFIG_CHANGE: "yes" })).exitCode).toBe(1);
  });

  it("honors annotate=false and still diagnoses an available fallback file", async () => {
    const silent = await simulate({ ...optional, INPUT_ANNOTATE: "0" });
    expect(silent.exitCode).toBe(0);
    expect(silent.stdout).toBe("");
    const found = await simulate({ ...optional, INPUT_LOG_FILE: "missing.log,build.log" });
    expect(found.outputs?.status).toBe("failed");
    expect(found.exitCode).toBe(1);
    expect(found.stdout).not.toContain("::notice");
  });

  it("does not suppress filesystem errors or missing config files", async () => {
    const denied = await simulate(optional, files, { fileExists() { throw new Error("Permission denied"); } });
    expect(denied.exitCode).toBe(1);
    expect(denied.stdout).toBe("::error::Permission denied\n");
    const config = await simulate({ ...optional, INPUT_CONFIG_FILE: "absent.config" });
    expect(config.exitCode).toBe(1);
    expect(config.stderr).toContain("config-file");
  });
});

describe("report destinations", () => {
  it("resolves nested output paths relative to cwd and preserves the path for downstream steps", async () => {
    const path = "reports/nightly/build-doctor.md";
    const run = await simulate({ ...log, ...channels, INPUT_OUTPUT_FILE: path });
    expect(run.exitCode).toBe(0);
    expect(run.file(path)).toBe(run.outputs!.report_markdown);
    expect(run.file("outputs")).toContain("output_file=" + path + "\n");
  });

  it("budgets existing summary bytes and leaves the artifact and step outputs complete", async () => {
    const earlier = "先前的摘要\n";
    const content = "构建".repeat(160_000) + "片段结束";
    const run = await simulate({ ...log, ...channels, INPUT_OUTPUT_FILE: "reports/full.md" }, {
      "build.log": "No space left on device\n" + content, summary: earlier
    });
    expect(run.exitCode).toBe(0);
    const summary = run.file("summary")!;
    expect(summary.startsWith(earlier)).toBe(true);
    expect(Buffer.byteLength(summary)).toBeLessThanOrEqual(STEP_SUMMARY_MAX_BYTES);
    expect(Buffer.byteLength(summary)).toBeGreaterThan(STEP_SUMMARY_MAX_BYTES - 4);
    expect(summary.includes("\uFFFD")).toBe(false);
    expect(summary.includes("片段结束")).toBe(false);
    expect(summary.slice(-200)).toMatch(/\x60{3}\n\n<\/details>\n\n> 摘要已截断.*output-file.*\n> Summary truncated.*output-file/);
    expect(run.file("reports/full.md") === run.outputs!.report_markdown).toBe(true);
    expect(run.outputs!.report_markdown.includes(content)).toBe(true);
    expect(run.file("outputs")!.includes(run.outputs!.report_markdown)).toBe(true);
    expect(run.outputs!.forum_markdown.includes(content)).toBe(true);
  });

  it("does not overwrite a full summary when even the warning would not fit", async () => {
    const summary = "x".repeat(STEP_SUMMARY_MAX_BYTES);
    const run = await simulate({ ...log, ...channels }, { ...files, summary });
    expect(run.exitCode).toBe(0);
    expect(run.file("summary") === summary).toBe(true);
    expect(run.stdout).toContain("::warning::作业摘要已满");
    expect(run.file("outputs")).toContain("status=failed\n");
  });
});

describe("configuration tasks", () => {
  it.each([["0", 0], ["90", 0], ["91", 1], ["100", 1]] as const)(
    "enforces the audit threshold %s strictly below the boundary", async (score, exitCode) => {
      const run = await simulate({ ...audit, INPUT_MIN_AUDIT_SCORE: score, INPUT_LOCALE: "en-US" });
      expect(run.exitCode).toBe(exitCode);
      expect(run.outputs).toMatchObject({ status: "skipped", audit_score: "90", config_has_changes: "", forum_markdown: "" });
      expect(run.outputs?.report_markdown).toContain("Health score 90/100");
      expect(run.stdout).toContain("::warning title=Debug symbols enabled,file=current.config::");
      expect(run.stdout.includes("min-audit-score")).toBe(exitCode === 1);
    }
  );

  it("filters changes before evaluating the gate, separately from the display limit", async () => {
    const env = { ...diff, INPUT_FAIL_ON_CONFIG_CHANGE: "1", INPUT_DIFF_MAX_ITEMS: "0" };
    const changed = await simulate({ ...env, INPUT_DIFF_CATEGORIES: "luci, kmod, luci" });
    expect(changed.exitCode).toBe(1);
    expect(changed.outputs).toMatchObject({ status: "skipped", audit_score: "", config_has_changes: "true" });
    expect(changed.outputs?.report_markdown).toContain("已省略的变更数 1");
    expect(changed.outputs?.report_markdown).not.toContain("CONFIG_PACKAGE_");
    expect(changed.stdout).toContain("::error::.config 变更总数 1");
    const filtered = await simulate({ ...env, INPUT_DIFF_CATEGORIES: "kmod" });
    expect(filtered.exitCode).toBe(0);
    expect(filtered.outputs?.config_has_changes).toBe("false");
    expect(filtered.stdout).toBe("");
  });

  it("redacts config values while preserving the actual change count", async () => {
    const run = await simulate(diff, {
      "old.config": 'CONFIG_SAMPLE="ci@example.invalid"',
      "current.config": 'CONFIG_SAMPLE="192.168.10.20"'
    });
    expect(run.outputs?.config_has_changes).toBe("true");
    expect(run.outputs?.report_markdown).toContain("<EMAIL>");
    expect(run.outputs?.report_markdown).toContain("<PRIVATE_IP>");
    expect(run.outputs?.report_markdown).not.toMatch(/example\.invalid|192\.168/);
  });

  it("appends both runner files, overwrites the artifact and puts the forum block last", async () => {
    const run = await simulate({
      ...log, ...audit, ...diff, ...channels, INPUT_LOCALE: "en-US", INPUT_OUTPUT_FILE: "report.md",
      INPUT_DIFF_MAX_ITEMS: "1"
    }, { ...files, outputs: "previous=ok\n", summary: "Earlier step\n\n", "report.md": "old" }, { cwd: () => root });
    expect(run.exitCode).toBe(0);
    expect(run.outputs).toMatchObject({
      status: "failed", primary_title: "Build disk is full", audit_score: "90", config_has_changes: "true",
      output_file: "report.md"
    });
    const report = run.outputs!.report_markdown;
    expect(report).toMatch(/## OpenWrt build diagnosis.*## OpenWrt \.config audit.*## OpenWrt \.config diff.*Copy the redacted forum summary/s);
    expect(report).toContain("Changes omitted 1");
    expect(report.indexOf(run.outputs!.forum_markdown)).toBeGreaterThan(report.indexOf("Copy the redacted forum summary"));
    expect(run.reads).toEqual(["build.log", "current.config", "old.config", "summary"].map(path => resolve(root, path)));
    expect(run.file("report.md")).toBe(report);
    expect(run.file("summary")).toBe("Earlier step\n\n" + report);
    expect(run.file("outputs")).toContain("previous=ok\nstatus=failed\n");
    expect(run.file("outputs")).toContain("audit_score=90\nconfig_has_changes=true\n");
    expect(run.file("outputs")).toContain("output_file=report.md\n");
    expect(run.stdout).toContain("::warning::.config changes 2");
  });
});

describe("input and I/O errors", () => {
  it("uses the manifest defaults and validates every category", () => {
    expect(parseActionInputs(log)).toMatchObject({
      locale: "zh-CN", allowMissingLog: false, redact: true, contextLines: 3, includeContext: true, forumSummary: true,
      diffMaxItems: 50, writeSummary: true, annotate: true, failOnError: false, failOnConfigChange: false
    });
    const all = "target,luci,kmod,package,kernel,toolchain,image,feed,other";
    expect(parseActionInputs({ ...diff, INPUT_DIFF_CATEGORIES: all }).diffCategories).toEqual(all.split(","));
  });

  it.each([
    [{}, /log-file.*config-file/],
    [{ INPUT_LOG_FILE: " , \n " }, /log-file/],
    [{ ...log, INPUT_BEFORE_CONFIG: "old.config" }, /before-config.*after-config/],
    [{ INPUT_AFTER_CONFIG: "current.config" }, /before-config.*after-config/],
    [{ INPUT_LOG_FILE: "absent,missing" }, /log-file.*absent.*missing/],
    [{ ...log, INPUT_ALLOW_MISSING_LOG: "invalid" }, /allow-missing-log/],
    [{ INPUT_ALLOW_MISSING_LOG: "yes" }, /log-file.*config-file/],
    [{ INPUT_CONFIG_FILE: "missing" }, /config-file.*missing/],
    [{ ...diff, INPUT_BEFORE_CONFIG: "missing" }, /before-config.*missing/],
    [{ ...diff, INPUT_AFTER_CONFIG: "missing" }, /after-config.*missing/],
    [{ ...log, INPUT_LOCALE: "en" }, /locale/],
    [{ ...log, INPUT_REDACT: "sometimes" }, /redact/],
    [{ ...log, INPUT_FAIL_ON_ERROR: "maybe" }, /fail-on-error/],
    [{ ...log, INPUT_CONTEXT_LINES: "-1" }, /context-lines/],
    [{ ...log, INPUT_MAX_MATCHES: "0" }, /max-matches/],
    [{ ...diff, INPUT_DIFF_CATEGORIES: "kernel,invalid" }, /diff-categories/],
    [{ ...diff, INPUT_DIFF_MAX_ITEMS: "2.5" }, /diff-max-items/],
    [{ ...audit, INPUT_MIN_AUDIT_SCORE: "101" }, /min-audit-score/],
    [{ ...audit, INPUT_MIN_AUDIT_SCORE: "-1" }, /min-audit-score/]
  ] as const)("reports %j with one error command and one stderr line", async (invalid, hint) => {
    const run = await simulate({ ...invalid, ...channels, INPUT_ANNOTATE: "false" });
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toMatch(/^::error::[^\r\n]+\n$/);
    expect(run.stderr).toMatch(/^[^\r\n]+\n$/);
    expect(run.stderr).toMatch(hint);
    expect(run.file("outputs")).toBeUndefined();
    expect(run.file("summary")).toBeUndefined();
  });

  it.each(["fileExists", "readFile", "writeFile", "appendFile"])("handles rejected %s without a stack", async key => {
    const run = await simulate({ ...log, ...channels, INPUT_OUTPUT_FILE: "report.md" }, files, {
      [key]: async () => { throw new Error("I/O failed 50%\r\n" + sample); }
    });
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("::error::I/O failed 50%25 /home/<USER>/src <EMAIL> <PRIVATE_IP>\n");
    expect(run.stderr).toBe("I/O failed 50% /home/<USER>/src <EMAIL> <PRIVATE_IP>\n");
  });
});
