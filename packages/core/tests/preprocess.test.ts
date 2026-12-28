import { describe, expect, it } from "vitest";
import {
  analyzePackages, extractBuildMetadata, isRecursiveMakeNoise, preprocessLog, stripAnsi
} from "../src/index.js";

describe("preprocessLog", () => {
  it("keeps original lines and one-based positions across CR, LF, CRLF and empty lines", () => {
    const raw = "\uFEFF2026-05-01T12:34:56.7890123Z ##[error]\x1b[31mERROR: assemble\x1b[0m";
    expect(preprocessLog(raw + "\r\n\r##[warning]notice\nend\n")).toEqual([
      { raw, clean: "ERROR: assemble", lineNumber: 1 },
      { raw: "", clean: "", lineNumber: 2 },
      { raw: "##[warning]notice", clean: "WARNING: notice", lineNumber: 3 },
      { raw: "end", clean: "end", lineNumber: 4 }
    ]);
    expect(preprocessLog("")).toEqual([]);
    expect(preprocessLog("\n\n")).toHaveLength(2);
  });

  it("removes ANSI cursor commands, OSC links and prefixes, preserving timestamps in messages", () => {
    expect(stripAnsi("\x1b[2K\x1b[?25l\x1b]8;;https://mirror.invalid\x07source\x1b]8;;\x1b\\\x9b0m"))
      .toBe("source");
    expect(preprocessLog("\x1b[33m2026-01-01T00:00:00Z ##[error]at 2026-01-01T00:00:00Z")[0]?.clean)
      .toBe("ERROR: at 2026-01-01T00:00:00Z");
  });
});

describe("build metadata", () => {
  it("parses quoted assignments, make parallelism and a duration hint", () => {
    const lines = preprocessLog([
      "TARGET='mediatek' SUBTARGET=filogic ARCH: aarch64",
      "make -j$(nproc) V=s", "make -j1 package/demo/compile", "Build completed in 1h 05m 11s"
    ].join("\n"));
    expect(extractBuildMetadata(lines)).toEqual({
      target: "mediatek", subtarget: "filogic", arch: "aarch64",
      makeJobs: "$(nproc)", durationHint: "1h 05m 11s"
    });
  });

  it.each([
    ["make -j8 V=s", "8"], ["make -j 2", "2"], ["gmake --jobs=12", "12"], ["make -j", "unlimited"]
  ])("recognizes %s", (log, jobs) => {
    expect(extractBuildMetadata(preprocessLog(log))).toEqual({ makeJobs: jobs });
  });

  it("does not treat CONFIG_TARGET or a linker flag as metadata", () => {
    expect(extractBuildMetadata(preprocessLog("CONFIG_TARGET=demo\ncc -j2"))).toEqual({});
  });
});

describe("make targets and cascades", () => {
  it("merges package failures with exit codes while keeping distinct stages", () => {
    const lines = preprocessLog([
      "ERROR: package/feeds/luci/luci-app-example failed to build.",
      "make[3]: *** [package/Makefile:77: package/feeds/luci/luci-app-example/compile] Error 2",
      "make[3]: *** [Makefile:78: package/feeds/luci/luci-app-example/host/compile] Error 1",
      "make[2]: *** [package/Makefile:91: package/compile] Error 2",
      "make[1]: *** [include/toplevel.mk:220: world] Error 2"
    ].join("\n"));
    const pkg = { packagePath: "package/feeds/luci/luci-app-example", packageName: "luci-app-example" };
    expect(analyzePackages(lines).failedPackages).toEqual([
      { ...pkg, stage: "compile", exitCode: 2, lineNumber: 1 },
      { ...pkg, stage: "host/compile", exitCode: 1, lineNumber: 3 }
    ]);
    expect(lines.map(line => isRecursiveMakeNoise(line.clean))).toEqual([false, false, false, true, true]);
  });

  it("resolves inner make errors with local or explicit package paths", () => {
    const lines = preprocessLog([
      "make[3]: Entering directory '/work/package/libs/example-one'",
      "make[3]: *** [Makefile:44: download] Error 7",
      "make[2]: *** [package/Makefile:51: package/network/example-two/install] Error 2",
      "make[4]: *** [build_dir/target-demo/example-three-2.0/Makefile:4: compile] Error 1"
    ].join("\n"));
    expect(analyzePackages(lines).failedPackages).toEqual([
      { packagePath: "package/libs/example-one", packageName: "example-one", stage: "download", exitCode: 7, lineNumber: 2 },
      { packagePath: "package/network/example-two", packageName: "example-two", stage: "install", exitCode: 2, lineNumber: 3 },
      { packagePath: "build_dir/target-demo/example-three-2.0", packageName: "example-three", stage: "compile", exitCode: 1, lineNumber: 4 }
    ]);
  });

  it("prefers the previous path on a tie and ignores distant package hints", () => {
    const lines = preprocessLog("make package/a/compile\nproblem\nmake package/b/compile\n" + "...\n".repeat(21) + "unrelated");
    const { packageByLine, failedPackages } = analyzePackages(lines);
    expect(packageByLine[1]).toBe("package/a");
    expect(packageByLine.at(-1)).toBeUndefined();
    expect(failedPackages).toEqual([]);
  });
});
