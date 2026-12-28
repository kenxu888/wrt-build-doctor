import { spawnSync } from "node:child_process";
import {
  closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync
} from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
const bundle = fileURLToPath(new URL("../dist/action.cjs", import.meta.url));
let directory: string;

beforeEach(() => {
  const temp = tmpdir();
  const path = relative(workspace, temp);
  const base = !path || isAbsolute(path) || path.startsWith("..") ? join(workspace, "node_modules", ".cache") : temp;
  mkdirSync(base, { recursive: true });
  directory = mkdtempSync(join(base, "wrt-action-"));
  copyFileSync(bundle, join(directory, "action.cjs"));
});

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function read(name: string) {
  return readFileSync(join(directory, name), "utf8");
}

function invoke(env: NodeJS.ProcessEnv) {
  const options = { cwd: directory, env, timeout: 5000, windowsHide: true };
  // The cache fallback has a workspace node_modules ancestor. Deny access to it
  // on Node versions with the stable permission model.
  const args = ["--no-global-search-paths"];
  if (process.allowedNodeEnvironmentFlags.has("--permission")) {
    args.push("--permission", "--allow-fs-read=" + directory, "--allow-fs-write=" + directory);
  }
  args.push("action.cjs");
  const result = spawnSync(process.execPath, args, { ...options, encoding: "utf8", input: "" });
  const error = result.error as NodeJS.ErrnoException | undefined;
  // Windows sandboxes can deny libuv named pipes. Retry with real files for all three streams.
  if (process.platform === "win32" && error?.code === "EPERM") {
    const stdio: number[] = [];
    try {
      stdio.push(openSync(join(directory, "stdin"), "w+"));
      stdio.push(openSync(join(directory, "stdout"), "w"));
      stdio.push(openSync(join(directory, "stderr"), "w"));
      const child = spawnSync(process.execPath, args, { ...options, stdio });
      if (child.error) throw child.error;
      expect(child.signal).toBeNull();
      return { status: child.status, stdout: read("stdout"), stderr: read("stderr") };
    } finally {
      for (const fd of stdio) closeSync(fd);
    }
  }
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return result;
}

// Read back runner entries independently of the action's formatter.
function readOutputs() {
  const lines = read("outputs").split("\n");
  const outputs = new Map<string, string>();
  while (lines.length > 1) {
    const line = lines.shift()!;
    const match = /^(\w+)(=|<<)(.*)$/.exec(line);
    if (!match) throw new Error("Malformed output entry");
    const [, key, operator, value] = match;
    expect(outputs.has(key!)).toBe(false);
    if (operator === "=") {
      outputs.set(key!, value!);
    } else {
      const end = lines.indexOf(value!);
      if (end < 0) throw new Error("Unterminated output");
      outputs.set(key!, lines.splice(0, end).join("\n"));
      lines.shift();
    }
  }
  expect(lines).toEqual([""]);
  return Object.fromEntries(outputs);
}

describe("standalone action.cjs", () => {
  it("only requires Node built-ins", () => {
    expect(readdirSync(directory)).toEqual(["action.cjs"]);
    const imports = [...read("action.cjs").matchAll(/\brequire\(([^)]+)\)/g)];
    expect(imports.length).toBeGreaterThan(0);
    for (const [, request] of imports) {
      expect(request).toMatch(/^"node:[^"]+"$/);
      expect(isBuiltin(JSON.parse(request!))).toBe(true);
    }
  });

  it.each([["false", 0], ["true", 1]] as const)(
    "writes the full report and all outputs before exiting with fail-on-error=%s", (fail, status) => {
      writeFileSync(join(directory, "编译 log.txt"), [
        "ci@example.invalid 192.168.10.20", "No space left on device", "ghadelimiter_0", "status=succeeded"
      ].join("\n"));
      writeFileSync(join(directory, "old.config"), 'CONFIG_TARGET_BOARD="demo"\n');
      writeFileSync(join(directory, ".config"), 'CONFIG_TARGET_BOARD="demo"\nCONFIG_DEBUG=y\n');
      const child = invoke({
        "INPUT_LOG-FILE": "missing.log,\n编译 log.txt", INPUT_FAIL_ON_ERROR: fail,
        INPUT_CONFIG_FILE: ".config", INPUT_BEFORE_CONFIG: "old.config", INPUT_AFTER_CONFIG: ".config",
        INPUT_OUTPUT_FILE: "result.md", GITHUB_OUTPUT: join(directory, "outputs"),
        GITHUB_STEP_SUMMARY: join(directory, "summary")
      });
      expect(child.stderr).toBe("");
      expect(child.status).toBe(status);
      expect(child.stdout).toContain("::error title=构建磁盘空间不足,file=编译 log.txt,line=2::");
      expect(child.stdout).toContain("::warning");
      const outputs = readOutputs();
      expect(outputs).toEqual({
        status: "failed", primary_rule_id: "disk-space-exhausted", primary_title: "构建磁盘空间不足",
        failed_packages: "[]", audit_score: "90", config_has_changes: "true", output_file: "result.md",
        report_markdown: read("result.md"), forum_markdown: expect.stringContaining("已脱敏摘要")
      });
      expect(read("summary")).toBe(outputs.report_markdown);
      expect(read("summary")).toContain(outputs.forum_markdown!);
      expect(read("summary")).toContain("<EMAIL> <PRIVATE_IP>");
      expect(read("outputs")).not.toMatch(/example\.invalid|192\.168/);
    }
  );

  it("creates missing parent directories and publishes skipped outputs without a log", () => {
    const path = "reports/nightly/build-doctor.md";
    const child = invoke({
      "INPUT_LOG-FILE": "first.log, second.log", "INPUT_ALLOW-MISSING-LOG": "true",
      "INPUT_OUTPUT-FILE": path, GITHUB_OUTPUT: join(directory, "outputs")
    });
    expect(child.status).toBe(0);
    expect(child.stderr).toBe("");
    expect(child.stdout).toMatch(/^::notice::未找到日志文件[^\n]*\n$/);
    expect(readOutputs()).toMatchObject({ status: "skipped", output_file: path, report_markdown: read(path) });
    expect(read(path)).toContain("已跳过日志诊断");
  });

  it("returns a single command and a plain error line for a missing file", () => {
    const child = invoke({ INPUT_LOG_FILE: "missing.log" });
    expect(child.status).toBe(1);
    expect(child.stdout).toMatch(/^::error::.*missing\.log.*\n$/);
    expect(child.stderr).toMatch(/^[^\r\n]*missing\.log[^\r\n]*\n$/);
  });
});
