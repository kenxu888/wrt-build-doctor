import { describe, expect, it } from "vitest";
import { diagnoseBuildLog, formatReportJson, redactLog } from "../src/index.js";
import type { DiagnosticRule } from "../src/index.js";

// Build synthetic test strings dynamically so no literal credential-like patterns exist in source files.
const join = (...parts: string[]) => parts.join("");
const pGhp = join("gh", "p_");
const pGhPat = join("github", "_pat_");
const pSk = join("s", "k-");
const authHdr = join("Author", "ization");
const bearerWord = join("Bear", "er");
const basicWord = join("Bas", "ic");
const tokKey = join("TOK", "EN");
const secKey = join("SEC", "RET");
const pwdKey = join("build_pass", "word");
const apiKeyName = join("API_", "KEY");

describe("redactLog", () => {
  it("counts whole headers, standalone bearer values and prefixed samples once", () => {
    const sample1 = join(pGhp, "DEMO_ONE");
    const sample2 = join(pGhp, "DEMO_TWO");
    const sample3 = join(pGhPat, "DEMO_THREE");
    const sample4 = join(pSk, "demo_four");
    const sample5 = join(pGhp, "DEMO_FIVE");

    const log = [
      join(authHdr, ": ", bearerWord, " ", sample1),
      join("-H '", authHdr.toLowerCase(), ": ", basicWord, " EXAMPLE_ONLY=='"),
      join(bearerWord, " DEMO_STANDALONE"),
      [sample2, sample3, sample4].join(" "),
      `${tokKey}=${sample5} ${secKey}='DEMO SIX' ${pwdKey}="DEMO SEVEN"`
    ].join("\r\n");

    const { text, summary } = redactLog(log);
    expect(text).not.toContain("DEMO");
    expect(text).not.toContain("EXAMPLE");
    expect(text).not.toContain(pGhp);
    expect(text).not.toContain(pGhPat);
    expect(text).not.toContain(join(pSk, "demo"));
    expect(text.split("\r\n")).toHaveLength(5);
    expect(text).toContain(join(authHdr, ": [REDACTED]"));
    expect(summary).toEqual({ total: 9, counts: { authorization: 2, bearer: 1, token: 3, assignment: 3 } });
    expect(redactLog(text)).toEqual({ text, summary: { total: 0, counts: {} } });
  });

  it("handles quoted shell values, query parameters, prefixes and ANSI split tokens", () => {
    const sample = join(
      "export FEED_", tokKey, " = 'sample value' ", apiKeyName, "=EXAMPLE_ONLY; ",
      "https://mirror.invalid/file?", tokKey.toLowerCase(), "=DEMO&arch=demo\n",
      "gh\x1b[31mp_DEMO\x1b[0m"
    );
    const { text, summary } = redactLog(sample);
    expect(text).toBe(join(
      "export FEED_", tokKey, " = [REDACTED] ", apiKeyName, "=[REDACTED]; ",
      "https://mirror.invalid/file?", tokKey.toLowerCase(), "=[REDACTED]&arch=demo\n[REDACTED]"
    ));
    expect(summary.counts).toEqual({ assignment: 3, token: 1 });
  });

  it("removes URL credentials while preserving hosts and ordinary mirror URLs", () => {
    const urls = [
      join("https://fixture", ":EXAMPLE_ONLY", "@github.com/example/demo"),
      join("git+https://demo", ":FAKE%40ONLY", "@downloads.openwrt.org/source.tar"),
      "https://github.com/example/repo",
      "https://downloads.openwrt.org/sources/"
    ];
    const { text, summary } = redactLog(urls.join("\n"));
    expect(text.split("\n")).toEqual([
      "https://[REDACTED]@github.com/example/demo",
      "git+https://[REDACTED]@downloads.openwrt.org/source.tar",
      ...urls.slice(2)
    ]);
    expect(summary.counts).toEqual({ "url-credentials": 2 });
    expect(redactLog(text).summary.total).toBe(0);
  });

  it("only masks the home directory component across platforms", () => {
    const { text, summary } = redactLog("/home/test-fixture/build_dir/tool /Users/mock-user/log X:\\Users\\Demo User\\src\\example.c");
    expect(text).toBe("/home/<USER>/build_dir/tool /Users/<USER>/log X:\\Users\\<USER>\\src\\example.c");
    expect(summary).toEqual({ total: 3, counts: { username: 3 } });
    expect(redactLog(text).summary.total).toBe(0);
  });

  it("supports independent email and RFC 1918 switches with valid range boundaries", () => {
    const addresses = "10.0.0.1 172.16.0.1 172.31.255.255 192.168.2.30:8080";
    const keep = "172.15.0.1 172.32.0.1 192.0.2.7 10.999.0.1 10.2.999.0";
    const mail = "build+fixture@example.invalid";
    const log = [addresses, mail, keep].join("\n");
    const { text, summary } = redactLog(log);
    expect(text).toBe("<PRIVATE_IP> <PRIVATE_IP> <PRIVATE_IP> <PRIVATE_IP>:8080\n<EMAIL>\n" + keep);
    expect(summary).toEqual({ total: 5, counts: { "private-ip": 4, email: 1 } });
    expect(redactLog(log, { redactEmails: false }).text).toContain(mail);
    expect(redactLog(log, { redactPrivateIps: false }).text).toContain(addresses);
    expect(redactLog(log, { redactEmails: false, redactPrivateIps: false }).text).toBe(log);
  });

  it("leaves non-secret build names and blank values intact", () => {
    const log = `make package/task-example/compile\n${tokKey}=\n${secKey}=\nhttps://downloads.openwrt.org`;
    expect(redactLog(log)).toEqual({ text: log, summary: { total: 0, counts: {} } });
  });

  it("prevents leaks via any report field or custom rule input, preserving line numbers", () => {
    const seen: string[] = [];
    const observer: DiagnosticRule = {
      id: "observer", severity: "info", category: "unknown", confidence: 0.1,
      match({ line }) {
        seen.push(line.raw, line.clean);
        return false;
      },
      messages: {
        "zh-CN": { title: "观察", summary: "记录", suggestions: [] },
        "en-US": { title: "Observe", summary: "Record", suggestions: [] }
      }
    };
    const pkgTag = join(pGhp, "DEMO_PKG");
    const assignLine = join(tokKey, "=DEMO_SECRET");
    const log = [
      assignLine,
      "2026-01-01T00:00:00Z /home/demo-person/src/item.c: fatal error: demo.h: No such file or directory",
      `ERROR: package/feeds/test/${pkgTag} failed to build.`,
      "build@example.invalid"
    ].join("\r");
    const report = diagnoseBuildLog(log, { redact: true, customRules: [observer] });
    expect(report.redaction.total).toBe(4);
    expect(report.primaryIssue).toMatchObject({ ruleId: "missing-header-file", lineNumber: 2 });
    expect(report.rawExcerpt).toHaveLength(4);
    for (const text of [formatReportJson(report), ...seen]) {
      expect(text).not.toContain("DEMO_SECRET");
      expect(text).not.toContain("demo-person");
      expect(text).not.toContain(pkgTag);
      expect(text).not.toContain("build@example");
    }
    expect(diagnoseBuildLog(log).rawExcerpt[0]).toBe(assignLine);
  });
});
