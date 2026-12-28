import { describe, expect, it } from "vitest";
import { builtInRules, diagnoseBuildLog } from "../src/index.js";
import type { DiagnosticCategory } from "../src/index.js";

const examples: [string, DiagnosticCategory, string[]][] = [
  ["disk-space-exhausted", "disk", ["tar: output.o: Cannot write: No space left on device"]],
  ["oom-killed", "memory", [
    "gcc: fatal error: Killed signal terminated program cc1plus",
    "collect2: fatal error: ld terminated with signal 9 [Killed]",
    "make[3]: fork: Cannot allocate memory"
  ]],
  ["patch-hunk-failed", "patch", [
    "Hunk #2 FAILED at 124.", "Patch 021-example.patch does not apply (enforce with -f)",
    "quilt push -a failed"
  ]],
  ["hash-mismatch", "hash", [
    "HASH does not match for dl/demo.tar.gz", "sha256sum: WARNING: 1 computed checksum did NOT match",
    "Download failed.\nSHA256 hash mismatch for sample.tgz"
  ]],
  ["download-network-error", "network", [
    "curl: (22) requested URL returned error: 404", "curl: (28) Operation timed out",
    "ERROR 404: Not Found.", "Failed to connect to mirror.invalid", "Could not resolve host: mirror.invalid"
  ]],
  ["git-clone-failed", "network", [
    "fatal: unable to access 'https://git.invalid/sample': Could not resolve host: git.invalid",
    "fatal: repository 'https://git.invalid/missing' not found", "fatal: Could not read from remote repository."
  ]],
  ["missing-header-file", "dependency", [
    "sample.c:8:10: fatal error: demo/api.h: No such file or directory",
    "cc: fatal error: tools.hpp: No such file or directory"
  ]],
  ["missing-shared-lib-or-pkg", "dependency", [
    "ld: cannot find -lexample", "No package 'synthetic-lib' found",
    "Package demo is missing dependencies for the following libraries:\nlibdemo.so"
  ]],
  ["undefined-reference", "dependency", ["ld: link.o: undefined reference to 'sample_init'"]],
  ["kernel-api-incompatible", "kernel", [
    "build_dir/target-demo/linux-demo/driver.c:2: error: implicit declaration of function 'demo_start'",
    "  CC [M]  demo.o\nsample.c:3: error: 'struct demo' has no member named 'foo'",
    "make package/kernel/sample/compile\nsample.c: error: too many arguments to function 'example'"
  ]],
  ["go-toolchain-version", "toolchain", [
    "go: example.invalid/tool requires go >= 1.25", "go: go.mod file indicates go 1.26",
    "go: Get https://proxy.golang.org/example: connection timed out"
  ]],
  ["rust-toolchain-error", "toolchain", [
    "error: rustc 1.72.0 is not supported by the following package: demo",
    "error[E0308]: mismatched types", "cargo build --release failed with exit code 101",
    "error: could not compile sample (lib)"
  ]],
  ["cmake-config-failed", "config", [
    "CMake Error at CMakeLists.txt:25 (find_package):", "Could NOT find Example (missing: Example_LIBRARIES)"
  ]],
  ["python-or-host-tool-missing", "toolchain", [
    "ModuleNotFoundError: No module named 'demo_module'", "bash: example-tool: command not found",
    "Prerequisite check failed. Please install missing tools."
  ]],
  ["file-collision-or-overwrite", "package", [
    "but that file is already provided by package sample-a", " * check_data_file_clashes: Package sample-b wants to install file /usr/bin/demo"
  ]],
  ["rootfs-image-too-big", "disk", [
    "Image sysupgrade.bin is too big", "rootfs exceeds maximum size of 1234 bytes",
    "mktplinkfw: not enough space", "padjffs2 -j demo.bin\nnot enough space"
  ]],
  ["feed-or-makefile-syntax", "syntax", [
    "Makefile:8: *** missing separator. Stop.", "make: *** No rule to make target 'example'. Stop.",
    "Package optional-demo is not available"
  ]],
  ["permission-denied", "permission", [
    "sh: ./compile-step: Permission denied", "configure: error: you should not run configure as root"
  ]]
];

describe("built-in rules", () => {
  it("has one unique rule per documented failure and localized actionable advice", () => {
    expect(builtInRules.map(rule => rule.id).sort()).toEqual(examples.map(([id]) => id).sort());
    for (const { messages, confidence } of builtInRules) {
      expect(confidence).toBeGreaterThan(0);
      expect(confidence).toBeLessThanOrEqual(1);
      for (const key of ["title", "summary", "suggestions"] as const) {
        expect(messages["zh-CN"][key]).not.toEqual(messages["en-US"][key]);
      }
      for (const message of Object.values(messages)) {
        expect(message.title).toBeTruthy();
        expect(message.summary).toBeTruthy();
        expect(message.suggestions.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  for (const [id, category, logs] of examples) {
    it.each(logs)(id + " · %s", log => {
      const report = diagnoseBuildLog(log, { contextLines: 0 });
      expect(report.status).toBe("failed");
      expect(report.primaryIssue).toMatchObject({ ruleId: id, category, severity: "error" });
      expect(report.issues).toHaveLength(1);
      const english = diagnoseBuildLog(log, { locale: "en-US" });
      expect(english.primaryIssue?.title).toBe(builtInRules.find(rule => rule.id === id)?.messages["en-US"].title);
    });
  }

  it.each([
    "sha256sum -c checksums\nsample.tar.gz: OK", "cargo build --release", "CC [M] sample.o",
    "git clone https://example.invalid/repo", "make package/demo/compile", "checking for sha256sum... yes",
    "go: downloading demo.invalid/sample", "mktplinkfw -o image.bin"
  ])("does not turn a normal step into a failure · %s", log => {
    expect(diagnoseBuildLog(log).issues).toEqual([]);
  });

  it("requires kernel context for C API errors and a packaging tool for generic space messages", () => {
    expect(diagnoseBuildLog("app.c: error: implicit declaration of function 'plain'").primaryIssue?.category).toBe("unknown");
    expect(diagnoseBuildLog("archive: not enough space").issues).toEqual([]);
  });
});
