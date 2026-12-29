import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { auditDotConfig, builtInRules, diffDotConfigs } from "@wrt-build-doctor/core";
import { formatHelp, parseArgs, type CliCommand } from "../../../packages/cli/src/args.js";
import { diffSample, renderDiffTable } from "../src/index.js";

const file = (path: string) => new URL("../../../" + path, import.meta.url);
const read = (path: string) => readFileSync(file(path), "utf8").replaceAll("\r\n", "\n");
const manifest = read("action.yml");
const readmes = ["README.md", "README.en.md"].map(path => ({ path, doc: read(path) }));
const guide = { path: "CONTRIBUTING.md", doc: read("CONTRIBUTING.md") };

// Compare whole table columns so duplicate, stale and misplaced IDs cannot hide in prose.
function tables(doc: string, heading: string) {
  return doc.split(/\n\s*\n/).filter(block => block.startsWith("| " + heading + " |")).map(block => {
    const [header, , ...rows] = block.trim().split("\n");
    const columns = header!.split("|").length - 2;
    return rows.map(line => {
      const cells = line.split("|").slice(1, -1).map(cell => cell.trim().replace(/^`|`$/g, ""));
      expect(cells, line).toHaveLength(columns);
      expect(cells.at(-1), line).toBeTruthy();
      return cells;
    });
  });
}

// The public audit API exposes findings. One synthetic config triggers every current check.
const audit = auditDotConfig([
  "CONFIG_DEBUG=y", "CONFIG_DEBUG=y", "CONFIG_TARGET_ROOTFS_PARTSIZE=32", "CONFIG_LUCI_LANG_zh_Hans=y",
  ...["firewall", "firewall4", "libopenssl", "libwolfssl", "libmbedtls", "dockerd"]
    .map(name => "CONFIG_PACKAGE_" + name + "=y"),
  ...Array.from({ length: 20 }, (_, i) => "CONFIG_PACKAGE_luci-app-demo" + i + "=y")
].join("\n"));

function fields(section: "inputs" | "outputs") {
  const block = manifest.split("\n" + section + ":\n")[1]!.split(/\n(?=\S)/)[0]!;
  return block.trimEnd().split(/\n(?=  \S)/).map(entry => {
    const name = /^  ([\w-]+):$/m.exec(entry)![1]!;
    const value = /^    default: "([^"]+)"$/m.exec(entry)?.[1] ?? "—";
    return section === "inputs" ? [name, value] : [name];
  });
}

const commands: CliCommand[] = ["diagnose", "diff", "audit", "redact"];
const flags = (text: string) => new Set(text.match(/--[a-z][a-z-]+/g));
const examples = (doc: string) => [...doc.matchAll(/^node packages\/cli\/dist\/bin\.js (.+)$/gm)]
  .map(match => parseArgs(match[1]!.split(/\s+/)).command);

describe("release documentation", () => {
  it.each([...readmes, guide])("$path has no broken repository links", ({ path, doc }) => {
    // Include linked badges and reference definitions. Only check the target path, not its fragment.
    const links = [...doc.matchAll(/(?:\]\(\s*|^ {0,3}\[[^\]\n]+\]:\s*)<?(\.\/[^\s)>]*)/gm)];
    expect(links.length).toBeGreaterThan(0);
    for (const [, href] of links) {
      const target = new URL(href!, file(path));
      target.hash = "";
      target.search = "";
      const label = path + " → " + href;
      expect(target.href.startsWith(file("").href), label).toBe(true);
      const entry = statSync(target, { throwIfNoEntry: false });
      expect(entry?.isFile() || entry?.isDirectory(), label).toBe(true);
    }
  });

  it("exercises every declared audit check, including rules added after this fixture", () => {
    const declared = [...read("packages/core/src/config-audit.ts").matchAll(/\badd\("([^"]+)"/g)];
    expect(audit.findings.map(f => f.id).sort()).toEqual(declared.map(m => m[1]).sort());
    expect(audit.findings).toHaveLength(8);
    expect(builtInRules).toHaveLength(18);
  });

  it.each(readmes)("$path lists exactly the built-in rules and audit severities", ({ doc }) => {
    const rules = tables(doc, "ID");
    expect(rules).toHaveLength(2);
    expect(rules[0]!.map(row => row[0]).sort()).toEqual(builtInRules.map(rule => rule.id).sort());
    expect(rules[1]!.map(row => row.slice(0, 2)).sort()).toEqual(audit.findings.map(f => [f.id, f.severity]).sort());
  });

  it.each(readmes)("$path matches the Action manifest and CLI parser", ({ doc }) => {
    expect(tables(doc, "Input").map(rows => rows.map(row => row.slice(0, 2)))).toEqual([fields("inputs")]);
    expect(tables(doc, "Output").map(rows => rows.map(row => row.slice(0, 1)))).toEqual([fields("outputs")]);
    expect(examples(doc)).toEqual(commands);
    expect(flags(doc)).toEqual(flags(commands.map(command => formatHelp("en-US", command)).join("\n")));
    for (const tab of ["log", "audit", "diff"]) expect(doc).toContain("/wrt-build-doctor/#" + tab);
  });

  it("keeps examples in both languages identical and links the translations", () => {
    const [zh, en] = readmes.map(({ doc }) => doc);
    expect(zh).toContain("[English](./README.en.md)");
    expect(en).toContain("[简体中文](./README.md)");
    const blocks = (doc: string) => doc.match(/^```(?:yaml|sh|powershell)\n[\s\S]*?^```/gm);
    expect(blocks(zh!)).toEqual(blocks(en!));
    expect(zh).toMatch(/^```powershell\n[^\n]+ \| node packages\/cli\/dist\/bin\.js diagnose - --redact\n```/m);
    expect(zh).toContain("npm run preview -w @wrt-build-doctor/web");
    const step = zh!.split("uses: kenxu888/wrt-build-doctor@v0.1.0\n")[1]!.split("\n```")[0]!;
    const inputs = [...step.matchAll(/^ +([a-z-]+): +\S/gm)].map(match => match[1]);
    expect(inputs).toEqual(expect.arrayContaining([
      "log-file", "allow-missing-log", "forum-summary", "config-file", "before-config", "after-config"
    ]));
    const supported = fields("inputs").map(([name]) => name);
    expect(inputs.filter(key => !supported.includes(key))).toEqual([]);
  });

  it("ships the license, bilingual contribution steps, redaction form and community examples", () => {
    expect(read("LICENSE")).toContain("MIT License");
    expect(manifest).toMatch(/runs:\n  using: "node20"\n  main: "packages\/action\/dist\/action\.cjs"/);
    for (const term of ["脱敏", "English", "MIT", "GPL", "builtInRules", "auditDotConfig", "npm run build", "npm run typecheck", "npm test"]) {
      expect(guide.doc).toContain(term);
    }
    expect(read(".github/ISSUE_TEMPLATE/config.yml")).toMatch(/^blank_issues_enabled:\s*true$/m);
    const form = read(".github/ISSUE_TEMPLATE/new-rule.yml");
    expect(form).toMatch(/body:\n  - type: markdown[\s\S]*脱敏[\s\S]*- type: textarea/);
    expect(form).toMatch(/- type: checkboxes[\s\S]*required: true/);
    const [zh, en] = readmes.map(({ doc }) => doc);
    expect(zh).toContain("https://linux.do/");
    expect(en).toContain("https://linux.do/");
    expect(read("apps/web/src/render.ts")).toContain("https://linux.do/");
    for (const img of ["screenshot-log.png", "screenshot-audit.png", "screenshot-diff.png"]) {
      expect(zh).toContain("./docs/assets/" + img);
      expect(en).toContain("./docs/assets/" + img);
    }
    const post = read("docs/LINUX-DO-POST.md");
    expect(post).toContain("https://kenxu888.github.io/wrt-build-doctor/");
    expect(post).toContain("uses: kenxu888/wrt-build-doctor@");
    expect(post).toContain("脱敏");
    expect(examples(post).sort()).toEqual([...commands].sort());
  });
});

describe("GitHub workflows", () => {
  it("uses LF checkouts and verifies the rebuilt Action against the Git index", () => {
    expect(read(".gitattributes")).toMatch(/^\* +text=auto +eol=lf$/m);
    const check = JSON.parse(read("package.json")).scripts["check:bundle"];
    expect(check.split(" && ").slice(-2)).toEqual([
      "npm run -w @wrt-build-doctor/action build",
      "git diff --exit-code packages/action/dist/action.cjs"
    ]);
    expect(guide.doc).toContain("npm run check:bundle");
  });

  it("checks all three OS and Node combinations with read-only access and verifies the bundle", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("on:\n  push:\n    branches: [main]\n  pull_request:");
    expect(ci.match(/^permissions:\n(?:  .+\n)+/m)?.[0].trim()).toBe("permissions:\n  contents: read");
    expect(ci).not.toMatch(/:\s*write\b/);
    expect(ci).toContain("runs-on: ${{ matrix.os }}");
    expect(ci).toContain("node-version: ${{ matrix.node }}");
    expect(ci).toMatch(/os: \[ubuntu-latest\]\s+node: \[20, 22\]\s+include:\s+- os: windows-latest\s+node: 22/);
    expect([...ci.matchAll(/^ +(?:- )?run: (.+)$/gm)].map(m => m[1])).toEqual([
      "npm ci", "npm run build", "npm run typecheck", "npm test",
      "git diff --exit-code packages/action/dist/action.cjs"
    ]);
  });

  it("uploads only the static build and deploys it with scoped Pages permissions", () => {
    const pages = read(".github/workflows/pages.yml");
    expect(pages).toContain("on:\n  push:\n    branches: [main]\n  workflow_dispatch:");
    expect(pages).toContain("concurrency:\n  group: pages\n  cancel-in-progress: false");
    const [build, deploy] = pages.split("\n  deploy:\n");
    expect(build).toContain("contents: read");
    expect(build).not.toMatch(/:\s*write\b/);
    expect(build).toContain("actions/configure-pages@v5");
    expect(build).toContain("run: npm ci");
    expect(build).toContain("npm run build -w @wrt-build-doctor/web");
    expect(build).toMatch(/actions\/upload-pages-artifact@v3\s+with:\s+path: apps\/web\/dist\s*$/);
    for (const term of ["needs: build", "pages: write", "id-token: write", "name: github-pages", "actions/deploy-pages@v4"]) {
      expect(deploy).toContain(term);
    }
  });
});

describe("narrow diff table", () => {
  it("ships the exact source stylesheet and keeps scrolling inside the table wrapper", () => {
    const css = readFileSync(file("apps/web/src/styles.css"), "utf8");
    expect(readFileSync(file("apps/web/dist/styles.css"), "utf8")).toBe(css);
    const scroll = /\.scroll\s*\{([^}]*)\}/.exec(css)?.[1];
    expect(scroll).toMatch(/max-width:\s*100%/);
    expect(scroll).toMatch(/overflow(?:-x)?:\s*auto/);
    const table = /^table\s*\{([^}]*)\}/m.exec(css)![1]!;
    expect(table).toMatch(/table-layout:\s*auto/);
    expect(Number(/min-width:\s*(\d+)px/.exec(table)?.[1])).toBeGreaterThan(778);
  });

  it("keeps keys and padded change badges on one line in their rendered columns", () => {
    const html = renderDiffTable(diffDotConfigs(diffSample.before, diffSample.after), { locale: "en-US" });
    expect(html).toContain('<div class="scroll"><table>');
    const rows = [...html.matchAll(/<td>[^<]+<\/td><td><code>(CONFIG_[^<]+)<\/code><\/td>\s*<td><span class="badge [^"]+">([^<]+)/g)];
    expect(rows.map(row => [row[1], row[2]])).toEqual(expect.arrayContaining([
      ["CONFIG_TARGET_ROOTFS_PARTSIZE", "Value changed"],
      ["CONFIG_PACKAGE_kmod-usb-core", "Mode changed"]
    ]));
    const css = read("apps/web/src/styles.css");
    expect(css).toMatch(/\.badge\s*\{[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(/td:nth-child\(2\) code\s*\{[^}]*white-space:\s*nowrap/);
    const change = /td:nth-child\(3\)\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(Number(/min-width:\s*(\d+)px/.exec(change)?.[1])).toBeGreaterThanOrEqual(144);
    expect(Number(/padding-inline:\s*(\d+)px/.exec(change)?.[1])).toBeGreaterThanOrEqual(12);
  });
});
