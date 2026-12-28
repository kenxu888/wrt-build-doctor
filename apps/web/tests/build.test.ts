import { readdirSync, readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { setImmediate } from "node:timers/promises";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import "../scripts/build.mjs";
import { createPreviewServer } from "../scripts/preview.mjs";
import { diffDotConfigs, formatConfigDiffMarkdown } from "@wrt-build-doctor/core";
import * as web from "../src/index.js";

const asset = (name: string) => new URL("../dist/" + name, import.meta.url);
const read = (name: string) => readFileSync(asset(name), "utf8");
const source = read("app.js");

describe("static build", () => {
  it("ships a self-contained Pages site with relative assets", () => {
    for (const file of ["index.html", "styles.css", "app.js", ".nojekyll"]) {
      expect(statSync(asset(file)).isFile()).toBe(true);
    }
    const page = read("index.html");
    expect(page).toContain('href="./styles.css"');
    expect(page).toContain('src="./app.js"');
    expect(page).toContain('id="app"');
    expect(page).not.toMatch(/(?:href|src)="(?:\/|https?:)/);
    expect(page).toContain("default-src 'none'");
    expect(read("styles.css")).toContain("[data-theme=dark]");
    expect(source.includes("node:")).toBe(false);
    expect(/\brequire\s*\(/.test(source)).toBe(false);
    expect(/\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon)\s*\(/.test(source)).toBe(false);
  });

  it("bundles every source module exactly once and resolves every loader reference", () => {
    const expected = [];
    for (const [prefix, path] of [["web", "../src/"], ["core", "../../../packages/core/src/"]] as const) {
      for (const name of readdirSync(new URL(path, import.meta.url))) {
        if (name.endsWith(".ts") && !name.endsWith(".d.ts")) expected.push(prefix + "/" + name.replace(/\.ts$/, ".js"));
      }
    }
    const modules = Array.from(source.matchAll(/^"([^"]+)"\(module, exports\) \{/gm), match => match[1]);
    expect(modules.sort()).toEqual(expected.sort());
    const references = Array.from(source.matchAll(/__load\("([^"]+)"\)/g), match => match[1]);
    expect(references).toEqual(expect.arrayContaining(["web/entry.js", "web/index.js", "core/index.js"]));
    expect(references.filter(id => !modules.includes(id))).toEqual([]);
  });

  it("parses and executes with the full web API and no Node globals or document", () => {
    const script = new Script(source);
    const sandbox = {};
    const api = script.runInNewContext(sandbox, { timeout: 3000 });
    expect(Object.keys(sandbox)).toEqual([]);
    expect(Object.keys(api).sort()).toEqual(Object.keys(web).sort());
    expect(api.WEB_APP_NAME).toBe("@wrt-build-doctor/web");
    expect(api.renderDiagnosisView(null)).toContain("等待编译日志");
    expect(api.renderAuditView(null, { locale: "en-US" })).toContain("Waiting for a config");
    const { before, after } = api.diffSample;
    const report = diffDotConfigs(before, after);
    for (const locale of ["zh-CN", "en-US"] as const) {
      expect(api.renderDiffView(report, { locale })).toBe(web.renderDiffView(report, { locale }));
    }
  });
});

// Model only the DOM operations used by the delegated handlers. All reports are produced by the bundle.
function browser(hash = "") {
  const listeners: Record<string, (event: unknown) => void> = {};
  const storage = new Map<string, string>();
  const elements = new Map<string, ReturnType<typeof element>>();
  function element() {
    return {
      innerHTML: "", value: "", textContent: "", focus() {}, select() {}, open: false,
      showModal() { this.open = true; }, close() { this.open = false; }
    };
  }
  function find(selector: string) {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector)!;
  }
  function editor(field: string) {
    const child = {};
    const classes = new Set<string>();
    return {
      child, dataset: { field }, contains: (target: unknown) => target === child,
      classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
      dragging: () => classes.has("dragging")
    };
  }
  const editors = new Map(["log", "audit", "before", "after"].map(field => [field, editor(field)]));
  const root = {
    innerHTML: "",
    querySelector: find,
    querySelectorAll(selector: string) {
      return selector === ".editor.dragging" ? [...editors.values()].filter(section => section.dragging()) : [];
    },
    contains() { return true; },
    addEventListener(name: string, listener: (event: unknown) => void) { listeners[name] = listener; }
  };
  const downloads: { name: string; body: Blob }[] = [];
  let body: Blob;
  const URL = {
    createObjectURL(blob: Blob) { body = blob; return "blob:local"; },
    revokeObjectURL() {}
  };
  const document = {
    getElementById: (id: string) => id === "app" ? root : null,
    documentElement: { lang: "", dataset: {} as Record<string, string> },
    createElement() {
      return { download: "", click() { downloads.push({ name: this.download, body }); } };
    },
    addEventListener: root.addEventListener
  };
  const timers = new Map<number, () => void>();
  const location = { hash };
  const replacements: string[] = [];
  const window = {
    location, addEventListener: root.addEventListener,
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, url: string) {
        replacements.push(url);
        location.hash = url;
      }
    },
    matchMedia: () => ({ matches: true }),
    clearTimeout(id: number) { timers.delete(id); },
    setTimeout(fn: () => void, delay: number) { timers.set(delay, fn); return delay; }
  };
  const localStorage = {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value)
  };
  const copied: string[] = [];
  const navigator = { clipboard: { writeText: async (s: string) => { copied.push(s); } } };
  const api = new Script(source).runInNewContext({ document, window, localStorage, navigator, Blob, URL }, { timeout: 3000 });
  const click = (dataset: Record<string, string>) => listeners.click!({ target: { closest: () => ({ dataset }) } });
  const action = (action: string) => click({ action });
  const change = (values: object) => listeners.change!({ target: { dataset: {}, ...values } });
  const file = (field: string, size: number, text: () => Promise<string>) => change({
    type: "file", files: [{ size, text }], closest: () => ({ dataset: { field } })
  });
  const html = () => find("#report").innerHTML;
  const paste = (id: string, value: string) => {
    listeners.input!({ target: { id, value, matches: () => true } });
    timers.get(250)?.();
  };
  const drag = (type: string, field: string, relatedTarget: unknown = null, files: Blob[] = []) => {
    let prevented = false;
    listeners[type]!({
      target: { closest: () => editors.get(field) }, relatedTarget, preventDefault() { prevented = true; },
      dataTransfer: { types: ["Files"], files }
    });
    if (type === "dragover" || type === "drop") expect(prevented).toBe(true);
  };
  const drop = (field: string, value: string) => drag("drop", field, null, [new Blob([value])]);
  return {
    root, document, window, replacements, listeners, navigator, api, find, html, action, click, change, file,
    storage, copied, paste, drag, editors, drop, downloads
  };
}

describe("browser entry", () => {
  it.each([
    ["#log", "log", "等待编译日志"], ["#audit", "audit", "等待固件配置"], ["#diff", "diff", "等待两份配置"],
    ["#unknown", "log", "等待编译日志"], ["", "log", "等待编译日志"]
  ])("opens %s on the correct tab without rewriting the initial URL", (hash, tab, message) => {
    const page = browser(hash);
    expect(page.root.innerHTML).toContain(`id="tab-${tab}" aria-selected="true"`);
    expect(page.html()).toContain(message);
    expect(page.replacements).toEqual([]);
  });

  it("updates the fragment by click or keyboard, handles direct changes and tolerates restricted history", () => {
    const page = browser("#audit");
    page.click({ tab: "diff" });
    expect(page.window.location.hash).toBe("#diff");
    page.listeners.keydown!({ key: "ArrowRight", target: { matches: () => true }, preventDefault() {} });
    expect(page.window.location.hash).toBe("#log");
    page.window.location.hash = "#audit";
    page.listeners.hashchange!({});
    expect(page.html()).toContain("等待固件配置");
    expect(page.replacements).toEqual(["#diff", "#log"]);
    page.window.history.replaceState = () => { throw new Error("History unavailable"); };
    page.click({ tab: "diff" });
    expect(page.html()).toContain("等待两份配置");
    page.action("upgrade");
    page.action("run"); // Minimal DOM has no scrollIntoView.
    expect(page.html()).toContain("CONFIG_TARGET_BOARD");
  });

  it("keeps the drag highlight between children and removes it when leaving the editor", () => {
    const page = browser("#diff");
    const before = page.editors.get("before")!;
    page.drag("dragover", "before");
    expect(before.dragging()).toBe(true);
    page.drag("dragleave", "before", before.child);
    expect(before.dragging()).toBe(true);
    page.drag("dragleave", "before", page.editors.get("after")!.child);
    expect(before.dragging()).toBe(false);
    page.drag("dragover", "before");
    page.drag("dragleave", "before", null);
    expect(before.dragging()).toBe(false);
  });

  it("clears every highlight on drop, including outside editors, and on dragend without file data", () => {
    const page = browser("#diff");
    const highlighted = () => page.root.querySelectorAll(".editor.dragging").length;
    for (const finish of ["inside", "outside", "dragend"]) {
      page.drag("dragover", "before");
      page.drag("dragover", "after");
      expect(highlighted()).toBe(2);
      if (finish === "dragend") page.listeners.dragend!({});
      else page.drag("drop", finish === "inside" ? "before" : "outside");
      expect(highlighted()).toBe(0);
    }
  });

  it("exports the selected diff categories with matching Markdown, totals and package deltas", async () => {
    const page = browser("#diff");
    page.action("upgrade");
    page.change({ id: "unset", checked: true });
    page.action("none");
    page.click({ category: "kmod" });
    page.click({ category: "other" });
    page.click({ lang: "en-US" });
    expect(page.html()).toContain('data-category="kmod" aria-pressed="true">Kernel module');
    expect(page.html()).toContain("<td>Kernel module</td>");
    page.listeners.input!({ target: { id: "diff-query", value: "usb", matches: () => false } });
    expect(page.find("#diff-table").innerHTML).not.toContain("CONFIG_EXPERIMENTAL");
    page.action("copy-diff");
    page.action("json");
    const { before, after } = web.diffSample;
    const expected = diffDotConfigs(before, after, { categories: ["kmod", "other"], includeUnsetToMissing: true });
    expect(page.copied[0]).toBe(formatConfigDiffMarkdown(expected, { locale: "en-US" }));
    expect(page.copied[0]).toContain("CONFIG_EXPERIMENTAL");
    expect(page.copied[0]).not.toContain("CONFIG_PACKAGE_tcpdump");
    const file = page.downloads[0]!;
    expect(file.name).toBe("config-diff.json");
    expect(file.body.type).toBe("application/json");
    const report = JSON.parse(await file.body.text());
    expect(report).toEqual(expected);
    expect(report.packageDelta).toEqual({ added: [], removed: [], toModule: ["kmod-usb-core"], toBuiltIn: [] });
  });

  it("exports no rows after clearing categories and the full swapped report after selecting all", async () => {
    const page = browser("#diff");
    page.action("upgrade");
    page.action("swap");
    const { before, after } = web.diffSample;
    for (const [i, action] of ["none", "all"].entries()) {
      page.action(action);
      page.action("copy-diff");
      page.action("json");
      const expected = diffDotConfigs(after, before, action === "none" ? { categories: [] } : {});
      expect(page.copied[i]).toBe(formatConfigDiffMarkdown(expected));
      expect(JSON.parse(await page.downloads[i]!.body.text())).toEqual(expected);
    }
  });

  it("mounts in Chinese with system theme and re-localizes an active report", async () => {
    const page = browser();
    expect(page.document.documentElement.lang).toBe("zh-CN");
    expect(page.document.documentElement.dataset.theme).toBe("dark");
    expect(page.root.innerHTML).toContain("纯浏览器本地运行");
    expect(page.html()).toContain("等待编译日志");
    page.action("header");
    expect(page.html()).toContain("缺少 C/C++ 头文件");
    expect(page.html()).not.toContain("ci@example.invalid");
    page.change({ id: "redact", checked: false });
    expect(page.html()).toContain("ci@example.invalid");
    page.click({ lang: "en-US" });
    expect(page.html()).toContain("Missing C/C++ header");
    page.action("theme");
    expect(page.document.documentElement.dataset.theme).toBe("light");
    expect([...page.storage.values()].sort()).toEqual(["en-US", "light"]);
    page.action("forum");
    // Let the VM consume the host clipboard promise before checking its UI update.
    await setImmediate();
    expect(page.copied[0]).toContain("Missing C/C++ header");
    expect(page.copied[0]).not.toContain("ci@example.invalid");
    expect(page.find("#toast").textContent).toBe("Copied");
    page.action("summary");
    expect(page.copied[1]).toContain("Missing C/C++ header");
  });

  it("runs the bundled audit, compares both directions and preserves the input across tabs", () => {
    const page = browser();
    page.click({ tab: "audit" });
    page.action("conflict");
    expect(page.html()).toContain("网络服务包冲突");
    page.click({ group: "modularPackages" });
    expect(page.html()).toContain(">tcpdump<");
    page.click({ tab: "diff" });
    page.action("upgrade");
    expect(page.html()).toContain("mediatek → rockchip");
    page.action("swap");
    expect(page.html()).toContain("rockchip → mediatek");
    page.change({ id: "unset", checked: true });
    expect(page.html()).toContain("CONFIG_EXPERIMENTAL");
    page.action("none");
    expect(page.find("#diff-table").innerHTML).toContain("没有匹配");
    page.click({ category: "kmod" });
    expect(page.find("#diff-table").innerHTML).toContain("CONFIG_PACKAGE_kmod-usb-core");
    page.click({ tab: "audit" });
    expect(page.html()).toContain("网络服务包冲突");
  });

  it("offers selectable text when the clipboard is unavailable", () => {
    const page = browser();
    Reflect.deleteProperty(page.navigator, "clipboard");
    page.action("image");
    page.action("forum");
    expect(page.find("dialog").open).toBe(true);
    expect(page.find("#manual").value).toContain("ath79");
    page.action("close");
    expect(page.find("dialog").open).toBe(false);
  });

  it("diagnoses pasted and dropped inputs and exports both JSON formats locally", async () => {
    const page = browser();
    page.paste("log", page.api.logSamples.header);
    page.action("json");
    const log = await page.downloads[0]!.body.text();
    expect(JSON.parse(log).primaryIssue.ruleId).toBe("missing-header-file");
    expect(log).not.toContain("ci@example.invalid");
    page.click({ tab: "audit" });
    page.drop("audit", page.api.auditSamples.healthy);
    await setImmediate();
    page.action("json");
    expect(JSON.parse(await page.downloads[1]!.body.text()).score).toBe(100);
    page.click({ tab: "diff" });
    page.drop("before", page.api.diffSample.before);
    page.drop("after", page.api.diffSample.after);
    await setImmediate();
    expect(page.html()).toContain("mediatek → rockchip");
  });

  it("rejects oversized files before reading and ignores outdated file completions", async () => {
    const page = browser();
    let read = false;
    page.file("log", 15 * 1024 * 1024 + 1, async () => { read = true; return ""; });
    expect(read).toBe(false);
    expect(page.find('[data-field="log"] .notice').textContent).toContain("15 MB");
    page.file("log", 42, async () => page.api.logSamples.header);
    page.action("patch");
    await setImmediate();
    expect(page.html()).toContain("mesh-view");
    page.file("log", 42, async () => "Build succeeded");
    await setImmediate();
    expect(page.html()).toContain("构建成功");
  });
});

it("previews only the known assets on loopback and handles HEAD", async () => {
  const server = createPreviewServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected an HTTP port");
    const probe = (path: string, method = "GET") => new Promise<[number | undefined, number]>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: address.port, path, method }, response => {
        let bytes = 0;
        response.on("data", chunk => { bytes += chunk.length; });
        response.on("end", () => resolve([response.statusCode, bytes]));
      });
      req.on("error", reject);
      req.end();
    });
    expect(await probe("/")).toEqual([200, statSync(asset("index.html")).size]);
    expect(await probe("/app.js?v=1")).toEqual([200, statSync(asset("app.js")).size]);
    expect(await probe("/styles.css", "HEAD")).toEqual([200, 0]);
    expect(await probe("/../package.json")).toEqual([404, 0]);
    expect(await probe("/%2e%2e/package.json")).toEqual([404, 0]);
    expect(await probe("/", "POST")).toEqual([405, 0]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
