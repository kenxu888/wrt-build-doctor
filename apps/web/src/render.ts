import type {
  ConfigAuditReport, ConfigCategory, ConfigDiffReport, ConfigEntry, DiagnosisReport,
  DiagnosticMatch, Locale, ParsedConfig
} from "@wrt-build-doctor/core";
import { escapeHtml as h } from "./escape.js";
import { messages, type Messages } from "./i18n.js";

const paths = {
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  shield: "M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5z M8 12l3 3 5-6",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z",
  log: "M3 4h18v16H3z M7 9l3 3-3 3m6 0h4",
  audit: "M8 5H5v16h14V5h-3M8 3h8v4H8z M8 13l3 3 5-5",
  diff: "M5 4h6v16H5z M15 4h4v16h-4 M2 12h6m-3-3v6m9-3h7",
  file: "M5 3h9l5 5v13H5z M14 3v6h5M9 13h6m-6 4h4",
  upload: "M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6",
  download: "M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5",
  play: "M6 4v16l13-8z",
  swap: "M3 7h17l-4-4M21 17H4l4 4",
  copy: "M9 9h12v12H9z M15 5V3H3v12h2",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6",
  check: "M5 12l5 5L20 6",
  alert: "M12 3 2 21h20zM12 10v4m0 3v.1",
  patch: "M5 3v14m0 0a2 2 0 1 0 .01 0M19 7a2 2 0 1 0-.01 0M19 7v2c0 5-7 2-11 7",
  header: "m7 6-5 6 5 6m10-12 5 6-5 6M14 4l-4 16",
  image: "M4 6h16v12H4zM14 6v12M8 10v4m3-4v4",
  disk: "M3 14l3-9h12l3 9v5H3z M3 14h18m-5 2.5h1"
};

function icon(name: keyof typeof paths): string {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" class="icon" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

function button(action: string, label: string, symbol?: keyof typeof paths, style = ""): string {
  return `<button type="button" data-action="${h(action)}" class="${style}">${symbol ? icon(symbol) : ""}${h(label)}</button>`;
}

export const tabs = ["log", "audit", "diff"] as const;
export type Tab = typeof tabs[number];
export type Field = "log" | "audit" | "before" | "after";
export type Theme = "light" | "dark";

export function renderThemeButton(theme: Theme, t: Messages): string {
  const title = theme === "light" ? t.dark : t.light;
  return `<button type="button" data-action="theme" aria-label="${title}" title="${title}">${icon(theme === "light" ? "moon" : "sun")}</button>`;
}

function editor(field: Field, t: Messages): string {
  const log = field === "log";
  const title = log ? t.logInput : field === "audit" ? t.auditInput : t[field];
  return `<section class="editor" data-field="${field}">
    <div class="row"><h2><label for="${field}">${icon("file")}${title}</label></h2>${button("clear", t.clear, undefined, "quiet")}</div>
    <div class="well">
      <textarea id="${field}" rows="10" placeholder="${log ? t.logHint : t.configHint}" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
      <div class="drop"><span>${icon("upload")}${log ? t.dropLog : t.dropConfig} · 15 MB</span>
        <input type="file" hidden>${button("pick", t.pick)}
      </div>
    </div>
    <p class="notice" role="status"></p>
  </section>`;
}

interface ShellOptions {
  tab: Tab;
  locale: Locale;
  theme: Theme;
  redact: boolean;
  context: number;
  includeUnsetToMissing: boolean;
}

export function renderShell({ tab, locale, theme, redact, context, includeUnsetToMissing }: ShellOptions): string {
  const t = messages[locale];
  const isLog = tab === "log";
  const samples = isLog
    ? (["patch", "header", "image", "disk"] as const).map(key => button(key, t[key], key))
    : [button("conflict", t.conflict, "alert"), button("healthy", t.healthy, "check")];
  const controls = tab === "diff" ? `
    <div class="row wrap">
      <div class="actions">${button("upgrade", t.upgrade, "play")}${button("swap", t.swap, "swap")}</div>
      <label><input type="checkbox" id="unset" ${includeUnsetToMissing ? "checked" : ""}>${t.unset}</label>
    </div>
    <div class="pair">${editor("before", t)}${editor("after", t)}</div>
    ${button("run", t.compare, "diff", "primary")}` : `
    ${editor(tab, t)}
    ${isLog ? `<div class="row options">
      <label><input type="checkbox" id="redact" role="switch" ${redact ? "checked" : ""}>${t.redact}</label>
      <label>${t.context}<select id="context">${[1, 3, 5, 10].map(n =>
        `<option${context === n ? " selected" : ""}>${n}</option>`).join("")}</select></label>
    </div>` : ""}
    ${button("run", isLog ? t.diagnose : t.inspect, "pulse", "primary")}
    <section class="samples"><h3>${t.samples}</h3><div>${samples.join("")}</div></section>`;

  return `<header><div class="container">
    <div class="brand"><span class="logo">${icon("pulse")}</span><div><h1>wrt-build-doctor</h1><p>${t.subtitle}</p></div></div>
    <div class="preferences"><span class="privacy">${icon("shield")}${t.privacy}</span>
      <div class="languages" role="group" aria-label="${t.language}">
        <button type="button" lang="zh-CN" data-lang="zh-CN" aria-pressed="${locale === "zh-CN"}">中文</button>
        <button type="button" lang="en-US" data-lang="en-US" aria-pressed="${locale === "en-US"}">EN</button>
      </div><div id="theme-button">${renderThemeButton(theme, t)}</div>
    </div>
  </div></header>
  <main class="container">
    <nav role="tablist" aria-label="${t.tools}">${tabs.map(id =>
      `<button role="tab" id="tab-${id}" aria-selected="${tab === id}" aria-controls="workspace" tabindex="${tab === id ? 0 : -1}" data-tab="${id}">${icon(id)}${t[id]}</button>`
    ).join("")}</nav>
    <div class="workspace ${tab}" id="workspace" role="tabpanel" aria-labelledby="tab-${tab}">
      <div class="panel inputs">${controls}</div>
      <section class="panel results" tabindex="-1" aria-labelledby="result-title">
        <h2 id="result-title">${icon("pulse")}${isLog ? t.result : tab === "audit" ? t.auditResult : t.diffResult}</h2>
        <div id="report"></div>
      </section>
    </div>
  </main>
  <footer class="site-footer"><div class="container">
    <span>MIT · <a href="https://github.com/kenxu888/wrt-build-doctor" target="_blank" rel="noopener noreferrer">${t.footerRepo}</a></span>
    <span class="friend-links">${t.footerLinks}${locale === "zh-CN" ? "：" : ": "}<a href="https://linux.do/" target="_blank" rel="noopener noreferrer">${t.linuxDo}</a></span>
  </div></footer>
  <div id="toast" role="status"></div>
  <dialog><div class="row"><label for="manual">${t.manual}</label>${button("close", t.close)}</div>
    <textarea id="manual" readonly spellcheck="false"></textarea>
  </dialog>`;
}

function empty(title: string, description: string): string {
  return `<div class="empty">
    <svg viewBox="0 0 200 132" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
      <rect x="46" y="22" width="113" height="86" rx="10" fill="var(--soft)" opacity=".52"/>
      <rect x="36" y="14" width="113" height="86" rx="10" fill="var(--panel)"/>
      <path d="M36 35h113M49 25h1m7 0h1m7 0h1M50 81h25m6 0h5" opacity=".5"/>
      <path d="M50 62h16l6-12 9 22 7-15 4 5h16" stroke-width="3"/>
      <circle cx="133" cy="81" r="26" fill="var(--soft)" stroke-width="4"/>
      <path d="m152 100 17 17" stroke-width="8"/>
      <path d="M121 81h6l4-9 5 17 4-8h5" stroke-width="2.5"/>
      <path d="M20 45h6m-3-3v6m141-10h10m-5-5v10M78 118h6" opacity=".65"/>
    </svg>
    <h3>${title}</h3><p>${description}</p>
  </div>`;
}

function tags(values: readonly string[]): string {
  return values.map(value => `<code class="tag">${h(value)}</code>`).join("");
}

function metrics(values: [string, number][]): string {
  return `<dl class="metrics">${values.map(([label, count]) =>
    `<div><dt>${label}</dt><dd>${h(count)}</dd></div>`).join("")}</dl>`;
}

function contextView(issue: DiagnosticMatch): string {
  const lines = [...issue.contextBefore, issue.matchedLine, ...issue.contextAfter];
  const first = issue.lineNumber - issue.contextBefore.length;
  return `<pre tabindex="0"><code>${lines.map((line, i) =>
    `<span class="code-line${i === issue.contextBefore.length ? " hit" : ""}"><span>${h(first + i)}</span>${h(line)}</span>`
  ).join("")}</code></pre>`;
}

interface ViewOptions {
  locale?: Locale;
}

export function renderDiagnosisView(report: DiagnosisReport | null, options: ViewOptions & { checked?: ReadonlySet<number> } = {}): string {
  const t = messages[options.locale ?? report?.locale ?? "zh-CN"];
  if (!report) return empty(t.readyLog, t.emptyLog);
  const { status, primaryIssue: issue, buildMetadata: meta, failedPackages, issues } = report;
  const platform = [meta.target, meta.subtarget].filter(Boolean).join("/");
  const details = [platform && "Target " + platform, meta.arch && "Arch " + meta.arch, meta.makeJobs && "-j " + meta.makeJobs];
  return `<div class="row wrap"><strong class="badge ${h(status)}">${t[status]}</strong>
    <div class="tags">${tags(details.filter((v): v is string => !!v))}</div></div>
    ${metrics([[t.lines, report.totalLines], [t.issues, issues.length], [t.redactions, report.redaction.total]])}
    ${issue ? `<article class="cause">
      <div class="eyebrow">${icon("alert")}${t.primary}</div>
      <h3>${h(issue.title)}</h3>
      <div class="tags">${tags([t.confidence + " " + Math.round(issue.confidence * 100) + "%",
        t.line + " " + issue.lineNumber, t.hits + " " + issue.evidence.length, ...(issue.failedPackage ? [issue.failedPackage] : [])])}</div>
      <p>${h(issue.summary)}</p>
      ${contextView(issue)}
      <h4>${t.fixes}</h4>
      ${issue.suggestions.map((text, i) => `<label class="fix"><input type="checkbox" data-fix="${i}" ${options.checked?.has(i) ? "checked" : ""}><span>${h(text)}</span></label>`).join("")}
    </article>` : `<p class="note">${status === "succeeded" ? t.noFailure : t.noSignal}</p>`}
    ${failedPackages.length ? `<h3>${t.affected}</h3><div class="tags">${tags(failedPackages.map(pkg =>
      pkg.packagePath + " · " + pkg.stage + " · L" + pkg.lineNumber))}</div>` : ""}
    ${issues.length > 1 ? `<h3>${t.secondary}</h3>${issues.slice(1).map(item =>
      `<details><summary>${h(item.title)} · ${t.line} ${h(item.lineNumber)}</summary><p>${h(item.summary)}</p>${contextView(item)}</details>`
    ).join("")}` : ""}
    <div class="actions exports">${button("forum", t.forum, "copy")}${button("summary", t.summary, "copy")}${button("json", t.json, "download")}</div>`;
}

function search(id: string, label: string, query: string): string {
  return `<label class="search">${icon("search")}<input type="search" id="${id}" placeholder="${label}" aria-label="${label}" value="${h(query)}"></label>`;
}

type Groups = ParsedConfig["packageGroups"];
export type Group = "builtIn" | keyof Groups;
export interface AuditOptions extends ViewOptions {
  groups?: Groups;
  group?: Group;
  query?: string;
}

export function renderPackageList({ groups, group = "builtIn", query = "", locale = "zh-CN" }: AuditOptions): string {
  if (!groups) return "";
  const names = group === "builtIn" ? [
    ...groups.luciApps, ...groups.luciThemes, ...groups.luciI18n, ...groups.kmods, ...groups.otherPackages
  ] : groups[group];
  const needle = query.trim().toLowerCase();
  const matching = names.filter(name => name.toLowerCase().includes(needle));
  return matching.length ? tags(matching) : `<p>${messages[locale].noMatch}</p>`;
}

const targetKeys = ["target", "subtarget", "profile", "arch", "libc"] as const;

export function renderAuditView(report: ConfigAuditReport | null, options: AuditOptions = {}): string {
  const locale = options.locale ?? report?.locale ?? "zh-CN";
  const t = messages[locale];
  if (!report) return empty(t.readyAudit, t.emptyAudit);
  const { score, packageStats: stats, targetSummary, findings } = report;
  const rating = score >= 85 ? "good" : score >= 60 ? "caution" : "poor";
  const counts: [Group, number][] = [
    ["builtIn", stats.totalEnabled], ["luciApps", stats.luciApps], ["luciThemes", stats.luciThemes],
    ["luciI18n", stats.luciI18n], ["kmods", stats.kmods], ["otherPackages", stats.other], ["modularPackages", stats.modular]
  ];
  const symbols = { error: "×", warning: "!", info: "i" };
  return `<div class="score ${rating}">
      <div class="row"><h3>${t.score}</h3><span><b>${h(score)}</b> / 100</span></div>
      <progress aria-label="${t.score}" value="${h(score)}" max="100"></progress>
    </div>
    <h3>${t.platform}</h3><div class="tags">${tags(targetKeys.map(key => key + " " + (targetSummary[key] ?? "—")))}</div>
    <h3>${t.packages}</h3>
    <div class="groups">${counts.map(([key, count]) =>
      `<button data-group="${key}" aria-pressed="${key === (options.group ?? "builtIn")}">${t[key]}<b>${h(count)}</b></button>`
    ).join("")}</div>
    ${options.groups ? `${search("package-query", t.packageSearch, options.query ?? "")}
      <div class="tags package-list" id="package-list">${renderPackageList({ ...options, locale })}</div>` : ""}
    <h3>${t.findings} · ${findings.length}</h3>
    ${findings.map(finding => `<article class="finding">
      <h4><span class="badge ${h(finding.severity)}">${symbols[finding.severity]} ${t[finding.severity]}</span>${h(finding.title)}</h4>
      <p>${h(finding.summary)}</p><div class="tags">${tags(finding.relatedKeys)}</div>
      ${finding.suggestions.map(text => `<p class="suggestion">${icon("check")}${h(text)}</p>`).join("")}
    </article>`).join("") || `<p class="note">${t.clean}</p>`}
    <div class="actions exports">${button("copy-audit", t.copyAudit, "copy")}${button("json", t.json, "download")}</div>`;
}

export const categories: readonly ConfigCategory[] = [
  "target", "image", "luci", "kmod", "package", "kernel", "toolchain", "feed", "other"
];

export interface DiffOptions extends ViewOptions {
  categories?: readonly ConfigCategory[];
  query?: string;
  expanded?: boolean;
}

function configValue(entry: ConfigEntry | undefined, t: Messages): string {
  if (!entry || entry.kind === "unset") return `<em>${entry ? t.unsetValue : t.missing}</em>`;
  return `<code>${h(entry.rawValue)}</code>`;
}

const rowLimit = 200;

export function renderDiffTable(report: ConfigDiffReport, options: DiffOptions = {}): string {
  const t = messages[options.locale ?? "zh-CN"];
  const needle = options.query?.trim().toLowerCase();
  const rows = report.changes.filter(row =>
    (!options.categories || options.categories.includes(row.category)) &&
    (!needle || row.key.toLowerCase().includes(needle) || row.packageName?.toLowerCase().includes(needle))
  );
  if (!rows.length) return `<p class="note">${report.hasChanges ? t.noMatch : t.same}</p>`;
  const truncated = !options.expanded && rows.length > rowLimit;
  const visible = truncated ? rows.slice(0, rowLimit) : rows;
  return `<div class="row"><span>${t.matches} ${rows.length}</span>
      ${truncated ? `<span>${t.showing} ${rowLimit} / ${rows.length} ${button("expand", t.expand)}</span>` : ""}
    </div>
    <div class="scroll"><table><thead><tr>${[t.category, t.key, t.change, t.before, t.after].map(label =>
      `<th scope="col">${label}</th>`).join("")}</tr></thead>
      <tbody>${visible.map(row => `<tr>
        <td>${h(t.categories[row.category])}</td><td><code>${h(row.key)}</code></td>
        <td><span class="badge ${h(row.changeType)}">${t[row.changeType]}</span></td>
        <td>${configValue(row.before, t)}</td><td>${configValue(row.after, t)}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
}

export function renderDiffView(report: ConfigDiffReport | null, options: DiffOptions = {}): string {
  const t = messages[options.locale ?? "zh-CN"];
  if (!report) return empty(t.readyDiff, t.emptyDiff);
  const { counts, packageDelta, beforeTarget, afterTarget } = report;
  const deltas: [string, string[]][] = [
    [t.addedPackages, packageDelta.added], [t.removedPackages, packageDelta.removed],
    [t.toModule, packageDelta.toModule], [t.toBuiltIn, packageDelta.toBuiltIn]
  ];
  const changed = targetKeys.filter(key => beforeTarget[key] !== afterTarget[key]);
  return `${report.targetChanged ? `<div class="warning note"><strong>${icon("alert")}${t.targetChanged}</strong>
      <div class="tags">${tags(changed.map(key => key + " " + (beforeTarget[key] ?? "—") + " → " + (afterTarget[key] ?? "—")))}</div>
    </div>` : ""}
    ${metrics([[t.total, counts.total], [t.added, counts.added], [t.removed, counts.removed],
      [t["mode-changed"], counts.modeChanged], [t.changed, counts.changed]])}
    <h3>${t.packageDelta}</h3>
    <div class="deltas">${deltas.map(([label, names]) => `<div>
      <strong>${label} · ${names.length}</strong>
      <div class="tags">${tags(names.slice(0, 8))}${names.length > 8 ? " +" + (names.length - 8) : ""}</div>
    </div>`).join("")}</div>
    <div class="row"><h3>${t.category}</h3><div class="actions">${button("all", t.all, undefined, "quiet")}${button("none", t.none, undefined, "quiet")}</div></div>
    <div class="actions categories">${categories.map(key =>
      `<button data-category="${key}" aria-pressed="${(options.categories ?? categories).includes(key)}">${t.categories[key]}</button>`
    ).join("")}</div>
    ${search("diff-query", t.search, options.query ?? "")}
    <div id="diff-table">${renderDiffTable(report, options)}</div>
    <div class="actions exports">${button("copy-diff", t.copyDiff, "copy")}${button("json", t.json, "download")}</div>`;
}
