import { describe, expect, it } from "vitest";
import {
  formatOutputEntry, formatStepSummary, formatWorkflowCommand, getBooleanInput, getInput, getIntegerInput,
  STEP_SUMMARY_MAX_BYTES
} from "../src/index.js";

describe("GitHub action inputs", () => {
  it("prefers the runner's hyphenated name and supports shell-friendly aliases", () => {
    const env = { "INPUT_LOG-FILE": "\n  one.log \t", INPUT_LOG_FILE: " two.log " };
    expect(getInput("log-file", env)).toBe("one.log");
    expect(getInput("log-file", { INPUT_LOG_FILE: env.INPUT_LOG_FILE })).toBe("two.log");
    expect(getInput("config-file", env)).toBe("");
  });

  it("parses only explicit boolean spellings, defaulting on empty input", () => {
    for (const value of ["tRuE", " YES ", "1"]) {
      expect(getBooleanInput("annotate", { INPUT_ANNOTATE: value }, false)).toBe(true);
    }
    for (const value of [" FALSE", "No", "0"]) {
      expect(getBooleanInput("annotate", { INPUT_ANNOTATE: value }, true)).toBe(false);
    }
    expect(getBooleanInput("annotate", {}, true)).toBe(true);
    expect(getBooleanInput("annotate", { INPUT_ANNOTATE: " " }, false)).toBe(false);
    for (const value of ["on", "2", "true!"]) {
      expect(() => getBooleanInput("annotate", { INPUT_ANNOTATE: value }, false)).toThrow(/annotate.*boolean/);
    }
  });

  it("accepts safe decimal integers and enforces inclusive bounds", () => {
    const read = (value: string) => getIntegerInput("size", { INPUT_SIZE: value }, { min: -2, max: 10 });
    expect(read(" ")).toBeUndefined();
    expect(read(" -2 ")).toBe(-2);
    expect(read("0")).toBe(0);
    expect(read("10")).toBe(10);
    expect(() => read("-3")).toThrow(/size.*-2/);
    expect(() => read("11")).toThrow(/size.*10/);
    for (const value of ["1.0", "1x", "1e1", "0xA", "9007199254740992"]) {
      expect(() => getIntegerInput("size", { INPUT_SIZE: value })).toThrow(/size.*integer/);
    }
  });
});

describe("step summary UTF-8 budget", () => {
  it("preserves a summary exactly at the limit and truncates one byte over", () => {
    const text = "中".repeat(STEP_SUMMARY_MAX_BYTES / 3);
    expect(formatStepSummary(text) === text).toBe(true);
    const clipped = formatStepSummary(text + "!");
    expect(Buffer.byteLength(clipped)).toBeLessThanOrEqual(STEP_SUMMARY_MAX_BYTES);
    expect(clipped.slice(-120)).toContain("Summary truncated");
  });

  it("never splits a Chinese character or a supplementary code point at any byte offset", () => {
    for (const character of ["中", "𠮷"]) {
      const width = Buffer.byteLength(character);
      for (let room = 256; room < 256 + width; room++) {
        const clipped = formatStepSummary(character.repeat(256), STEP_SUMMARY_MAX_BYTES - room);
        expect(Buffer.byteLength(clipped)).toBeLessThanOrEqual(room);
        expect(Buffer.byteLength(clipped)).toBeGreaterThan(room - width);
        expect(clipped).not.toContain("\uFFFD");
        expect(clipped).toContain("摘要已截断");
        expect(clipped).toContain("output-file");
      }
    }
  });

  it("keeps the notice outside the fold at every cut around a closing fence", () => {
    const fence = "\x60".repeat(4);
    const block = "<details><summary>摘要</summary>\n\n" + fence + "markdown\n" +
      "文".repeat(100) + "\n" + fence + "\n\n</details>";
    const markdown = block + "\n\n" + "尾".repeat(100);
    for (let room = 350; room <= 550; room++) {
      const clipped = formatStepSummary(markdown, STEP_SUMMARY_MAX_BYTES - room);
      expect(Buffer.byteLength(clipped)).toBeLessThanOrEqual(room);
      expect(clipped).toContain("\n" + fence + "\n\n</details>");
      expect(clipped.indexOf("摘要已截断")).toBeGreaterThan(clipped.indexOf("</details>"));
    }
  });
});

describe("GitHub file and workflow commands", () => {
  it("terminates even empty entries and rejects ambiguous output names", () => {
    expect(formatOutputEntry("status", "succeeded")).toBe("status=succeeded\n");
    expect(formatOutputEntry("primary_title", "")).toBe("primary_title=\n");
    expect(() => formatOutputEntry("first\nsecond", "value")).toThrow(/name/);
    expect(() => formatOutputEntry("a=b", "value")).toThrow(/name/);
  });

  it.each(["one\r\ntwo\n", "one\rtwo", "100%", "cmd<<data", "a=b", "  keep spaces "])(
    "preserves complex values verbatim in a heredoc (%j)", value => {
      const entry = formatOutputEntry("body", value);
      const delimiter = /^body<<(ghadelimiter_[^\n]+)\n/.exec(entry)?.[1];
      expect(delimiter).toBeTruthy();
      expect(entry).toBe("body<<" + delimiter + "\n" + value + "\n" + delimiter + "\n");
    }
  );

  it("does not allow a log line to end its own output or set another one", () => {
    const value = "ghadelimiter_0\r\nghadelimiter_1\nstatus=succeeded\nend";
    const entry = formatOutputEntry("report", value);
    const delimiter = entry.slice("report<<".length, entry.indexOf("\n"));
    expect(delimiter).toMatch(/^ghadelimiter_/);
    expect(value).not.toContain(delimiter);
    expect(entry).toBe("report<<" + delimiter + "\n" + value + "\n" + delimiter + "\n");
  });

  it("escapes data and property characters separately without re-encoding escapes", () => {
    expect(formatWorkflowCommand("error", "bad: 50%,\r\n::notice::next", {
      title: "Title:, %\r\n", file: "src:a,b%0A", line: 12
    })).toBe("::error title=Title%3A%2C %25%0D%0A,file=src%3Aa%2Cb%250A,line=12::bad: 50%25,%0D%0A::notice::next");
    expect(formatWorkflowCommand("warning", "watch", { file: "build.log" })).toBe("::warning file=build.log::watch");
    expect(formatWorkflowCommand("notice", "done")).toBe("::notice::done");
  });
});
