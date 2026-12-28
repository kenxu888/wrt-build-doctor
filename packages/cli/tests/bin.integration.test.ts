import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const workspace = fileURLToPath(new URL("../../../", import.meta.url));
let directory: string;

beforeAll(() => {
  // Only use a temp location strictly inside the workspace.
  const temp = tmpdir();
  const path = relative(workspace, temp);
  const base = !path || isAbsolute(path) || path.startsWith("..") ? join(workspace, "node_modules", ".cache") : temp;
  mkdirSync(base, { recursive: true });
  directory = mkdtempSync(join(base, "wrt-cli-"));
});

afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function invoke(argv: readonly string[], input = "", env: NodeJS.ProcessEnv = {}) {
  const options = { cwd: directory, env, timeout: 5000, windowsHide: true };
  const args = [bin, ...argv];
  const result = spawnSync(process.execPath, args, { ...options, encoding: "utf8", input });
  // Some Windows sandboxes deny libuv's named pipes. Redirect the same process's
  // three streams to local files in that case, keeping all exit and output checks.
  const error = result.error as NodeJS.ErrnoException | undefined;
  if (process.platform === "win32" && error?.code === "EPERM") {
    const stdin = join(directory, "stdin");
    const stdout = join(directory, "stdout");
    const stderr = join(directory, "stderr");
    writeFileSync(stdin, input);
    const stdio: number[] = [];
    try {
      stdio.push(openSync(stdin, "r"));
      stdio.push(openSync(stdout, "w"));
      stdio.push(openSync(stderr, "w"));
      const child = spawnSync(process.execPath, args, { ...options, stdio });
      if (child.error) throw child.error;
      expect(child.signal).toBeNull();
      return { status: child.status, stdout: readFileSync(stdout, "utf8"), stderr: readFileSync(stderr, "utf8") };
    } finally {
      for (const fd of stdio) closeSync(fd);
    }
  }
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return result;
}

describe("compiled wrt-build-doctor", () => {
  it("uses the CLI manifest for -v regardless of the working directory", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const result = invoke(["-v"]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(manifest.version);
    expect(result.stderr).toBe("");
  });

  it("diagnoses a real file and writes JSON before exiting 2", () => {
    writeFileSync(join(directory, "编译 log.txt"), "准备构建\nNo space left on device\n");
    const result = invoke(["diag", "编译 log.txt", "-f", "json", "--fail-on-error", "-o", "report.json"]);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("report.json");
    const report = JSON.parse(readFileSync(join(directory, "report.json"), "utf8"));
    expect(report).toMatchObject({ status: "failed", primaryIssue: { category: "disk", lineNumber: 2 } });
    expect(report.rawExcerpt).toContain("准备构建");
  });

  it("reads piped input without a path", () => {
    const result = invoke(["diagnose", "--locale", "en-US", "--fail-on-error"], "Build succeeded\n");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Build succeeded");
    expect(result.stderr).toBe("");
  });

  it.each(["diff", "audit"])("writes compact or two-space JSON for %s -o", command => {
    writeFileSync(join(directory, "plain.config"), 'CONFIG_TARGET_BOARD="sample"\n');
    writeFileSync(join(directory, "debug.config"), 'CONFIG_TARGET_BOARD="sample"\nCONFIG_DEBUG=y\n');
    const argv = command === "diff" ? ["diff", "plain.config", "debug.config"] : ["audit", "debug.config"];
    const output = command + ".json";
    const report = (flags: string[]) => {
      const result = invoke([...argv, "-f", "json", ...flags, "-o", output], "", { FORCE_COLOR: "1" });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(output);
      return readFileSync(join(directory, output), "utf8");
    };
    const compact = report([]);
    const parsed = JSON.parse(compact);
    expect(parsed).toMatchObject(command === "diff" ? { hasChanges: true } : { score: 90 });
    expect(compact).toBe(JSON.stringify(parsed) + "\n");
    expect(report(["--pretty"])).toBe(JSON.stringify(parsed, null, 2) + "\n");
  });

  it("keeps redirected stdout plain even when stdin is piped and color is requested", () => {
    const input = "\x1b[31mNo space left on device\x1b[0m\n";
    const result = invoke(["diag"], input, { FORCE_COLOR: "1" });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("首要根因");
    expect(result.stdout).toContain("修复建议");
    expect(result.stdout).not.toContain("\x1b");
    expect(result.stdout).toBe(invoke(["diag", "--no-color"], input).stdout);
  });

  it("reads two configs and fails CI only for selected changes", () => {
    writeFileSync(join(directory, "before.config"), "CONFIG_PACKAGE_luci-app-sample=m\n");
    writeFileSync(join(directory, "after.config"), "CONFIG_PACKAGE_luci-app-sample=y\n");
    const argv = ["diff-config", "before.config", "after.config", "--fail-on-change", "-f", "json"];
    const result = invoke(argv);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).counts.modeChanged).toBe(1);
    expect(invoke([...argv, "--category=kmod"]).status).toBe(0);
  });

  it("evaluates an audit score for explicit stdin", () => {
    const result = invoke(["audit", "-", "--min-score", "90", "-f", "json"], "CONFIG_DEBUG=y\n");
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).score).toBe(70);
    expect(result.stderr).toBe("");
  });

  it("keeps the filtered stream separate from counts", () => {
    const input = "/home/builder/src ci@example.invalid 192.168.10.20";
    const result = invoke(["redact", "--summary"], input);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("/home/<USER>/src <EMAIL> <PRIVATE_IP>");
    expect(result.stderr).toContain("脱敏次数 3");
    expect(result.stderr).not.toContain("ci@example.invalid");
  });

  it.each([
    [["audit", "missing.config"], /找不到文件或目录.*missing\.config.*ENOENT/],
    [["audit", "missing.config", "--locale=en-US"], /File or directory not found.*missing\.config.*ENOENT/],
    [["diff", "a", "b", "--category", "invalid"], /未知分类.*invalid/],
    [["diag", "-o", "missing/report.txt"], /report\.txt.*ENOENT/]
  ] as const)("exits 1 with no stack or partial output for %j", (argv, hint) => {
    const result = invoke(argv, "Build succeeded");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(hint);
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
  });
});
