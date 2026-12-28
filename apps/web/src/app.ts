import {
  auditDotConfig, diagnoseBuildLog, diffDotConfigs, formatConfigAuditMarkdown,
  formatConfigDiffMarkdown, formatReportJson, formatReportMarkdown, parseDotConfig,
  type ConfigAuditReport, type ConfigCategory, type ConfigDiffReport,
  type DiagnosisReport, type Locale, type ParsedConfig
} from "@wrt-build-doctor/core";
import { messages } from "./i18n.js";
import {
  categories, renderAuditView, renderDiagnosisView, renderDiffTable, renderDiffView,
  renderPackageList, renderShell, renderThemeButton, tabs,
  type Field, type Group, type Tab, type Theme
} from "./render.js";
import { auditSamples, diffSample, logSamples } from "./samples.js";

const sizeLimit = 15 * 1024 * 1024;
const preferencePrefix = "wrt-build-doctor.";

function readPreference(key: "locale" | "theme"): string | null {
  try {
    return localStorage.getItem(preferencePrefix + key);
  } catch {
    return null;
  }
}

function savePreference(key: "locale" | "theme", value: Locale | Theme): void {
  try {
    localStorage.setItem(preferencePrefix + key, value);
  } catch {
    // Storage may be disabled, especially when opened directly from disk.
  }
}

function initialTheme(): Theme {
  const saved = readPreference("theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function tabFromHash(): Tab | undefined {
  const hash = window.location?.hash;
  return tabs.find(tab => hash === "#" + tab);
}

function downloadJson(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name + ".json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountApp(root: HTMLElement): void {
  const state = {
    locale: (readPreference("locale") === "en-US" ? "en-US" : "zh-CN") as Locale,
    theme: initialTheme(),
    tab: tabFromHash() ?? "log",
    redact: true, context: 3, includeUnsetToMissing: false
  };
  const inputs: Record<Field, string> = { log: "", audit: "", before: "", after: "" };
  const pending = new Map<Field, File>();
  const checked = new Set<number>();
  let auditFilter = { group: "builtIn" as Group, query: "" };
  const diffFilter = { categories: [...categories], query: "", expanded: false };
  let diagnosis: DiagnosisReport | null = null;
  let audit: ConfigAuditReport | null = null;
  let groups: ParsedConfig["packageGroups"] | undefined;
  let diff: ConfigDiffReport | null = null;
  let debounce: number | undefined;
  let toastTimer: number | undefined;

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const editor = (field: Field) => find<HTMLTextAreaElement>("#" + field);
  const text = () => messages[state.locale];

  function notice(field: Field, message: string): void {
    const target = root.querySelector<HTMLElement>(`[data-field="${field}"] .notice`);
    if (target) target.textContent = message;
  }

  function drawReport(): void {
    const { locale, tab } = state;
    const report = find("#report");
    if (tab === "log") report.innerHTML = renderDiagnosisView(diagnosis, { locale, checked });
    if (tab === "audit") report.innerHTML = renderAuditView(audit, { locale, groups, ...auditFilter });
    if (tab === "diff") report.innerHTML = renderDiffView(diff, { locale, ...diffFilter });
  }

  function analyze(): void {
    if (debounce !== undefined) window.clearTimeout(debounce);
    debounce = undefined;
    const { tab, locale, context, redact, includeUnsetToMissing } = state;
    try {
      if (tab === "log") {
        diagnosis = inputs.log.trim() ? diagnoseBuildLog(inputs.log, { locale, contextLines: context, redact }) : null;
      } else if (tab === "audit") {
        const config = inputs.audit.trim() ? parseDotConfig(inputs.audit) : null;
        groups = config?.packageGroups;
        audit = config ? auditDotConfig(config, { locale }) : null;
      } else {
        diff = inputs.before.trim() && inputs.after.trim()
          ? diffDotConfigs(inputs.before, inputs.after, { includeUnsetToMissing }) : null;
      }
    } catch {
      find("#report").textContent = text().invalid;
      return;
    }
    drawReport();
  }

  function drawShell(): void {
    document.documentElement.lang = state.locale;
    document.documentElement.dataset.theme = state.theme;
    root.innerHTML = renderShell(state);
    for (const area of root.querySelectorAll<HTMLTextAreaElement>(".editor textarea")) {
      const field = area.id as Field;
      area.value = inputs[field];
      if (pending.has(field)) notice(field, text().reading);
    }
    analyze();
  }

  function edit(field: Field, value: string, typing = false): void {
    pending.delete(field);
    const area = editor(field);
    if (value.length > sizeLimit / 3 && new Blob([value]).size > sizeLimit) {
      if (area) area.value = inputs[field];
      notice(field, text().tooLarge);
      return;
    }
    inputs[field] = value;
    if (field === "log") checked.clear();
    if (field === "audit" && !typing) auditFilter = { group: "builtIn", query: "" };
    if (field === "before" || field === "after") diffFilter.expanded = false;
    if (!area) return;
    notice(field, "");
    if (!typing) {
      area.value = value;
      analyze();
    } else {
      window.clearTimeout(debounce);
      find("#report").textContent = text().running;
      debounce = window.setTimeout(analyze, 250);
    }
  }

  function replacePair(before: string, after: string): void {
    for (const field of ["before", "after"] as const) {
      pending.delete(field);
      inputs[field] = field === "before" ? before : after;
      editor(field).value = inputs[field];
      notice(field, "");
    }
    diffFilter.expanded = false;
    analyze();
  }

  async function loadFile(field: Field, file: File): Promise<void> {
    pending.delete(field);
    if (file.size > sizeLimit) {
      notice(field, text().tooLarge);
      return;
    }
    pending.set(field, file);
    notice(field, text().reading);
    try {
      const value = await file.text();
      // A newer drop, edit or sample takes precedence over a slow read.
      if (pending.get(field) === file) edit(field, value);
    } catch {
      if (pending.get(field) === file) {
        pending.delete(field);
        notice(field, text().readError);
      }
    }
  }

  async function copy(content: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const dialog = find<HTMLDialogElement>("dialog");
      const area = find<HTMLTextAreaElement>("#manual");
      area.value = content;
      dialog.showModal();
      area.select();
      try {
        if (!document.execCommand?.("copy")) return;
      } catch {
        return; // Keep the selected report available for a manual copy.
      }
      dialog.close();
    }
    const toast = find("#toast");
    toast.textContent = text().copied;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.textContent = ""; }, 1800);
  }

  function changeTab(tab: Tab): void {
    state.tab = tab;
    if (tabFromHash() !== tab) {
      try {
        window.history.replaceState(window.history.state, "", "#" + tab);
      } catch {
        // Embedded pages and local files may restrict history updates.
      }
    }
    drawShell();
    find("#tab-" + tab).focus();
  }

  window.addEventListener?.("hashchange", () => {
    const tab = tabFromHash();
    if (tab && tab !== state.tab) changeTab(tab);
  });

  function diffForExport(): ConfigDiffReport | null {
    if (!diff || diffFilter.categories.length === categories.length) return diff;
    // The core recomputes counts and package deltas. Search and pagination only affect the table.
    return diffDotConfigs(inputs.before, inputs.after, {
      includeUnsetToMissing: state.includeUnsetToMissing,
      categories: diffFilter.categories
    });
  }

  function updateTable(): void {
    if (!diff) return;
    for (const chip of root.querySelectorAll<HTMLElement>("[data-category]")) {
      chip.setAttribute("aria-pressed", String(diffFilter.categories.includes(chip.dataset.category as ConfigCategory)));
    }
    find("#diff-table").innerHTML = renderDiffTable(diff, { ...diffFilter, locale: state.locale });
  }

  root.addEventListener("input", event => {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (target.matches(".editor textarea")) edit(target.id as Field, target.value, true);
    if (target.id === "package-query") {
      auditFilter.query = target.value;
      find("#package-list").innerHTML = renderPackageList({ ...auditFilter, groups, locale: state.locale });
    }
    if (target.id === "diff-query") {
      diffFilter.query = target.value;
      diffFilter.expanded = false;
      updateTable();
    }
  });

  root.addEventListener("change", event => {
    const target = event.target as HTMLInputElement;
    if (target.type === "file") {
      const file = target.files?.[0];
      if (file) void loadFile(target.closest<HTMLElement>(".editor")!.dataset.field as Field, file);
      target.value = "";
    } else if (target.dataset.fix !== undefined) {
      const index = Number(target.dataset.fix);
      if (target.checked) checked.add(index);
      else checked.delete(index);
    } else {
      if (target.id === "redact") state.redact = target.checked;
      else if (target.id === "context") state.context = Number(target.value);
      else if (target.id === "unset") state.includeUnsetToMissing = target.checked;
      else return;
      analyze();
    }
  });

  root.addEventListener("keydown", event => {
    if (!(event.target as Element).matches("[role=tab]")) return;
    const current = tabs.indexOf(state.tab);
    const keys: Record<string, number> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 };
    const index = keys[event.key];
    if (typeof index !== "number") return;
    event.preventDefault();
    changeTab(tabs[(index + tabs.length) % tabs.length]!);
  });

  root.addEventListener("click", event => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const { action, tab, lang, group, category } = button.dataset;
    if (tab) return changeTab(tab as Tab);
    if (lang) {
      state.locale = lang as Locale;
      savePreference("locale", state.locale);
      drawShell();
      find("[data-lang=" + lang + "]").focus();
      return;
    }
    if (group) {
      auditFilter.group = group as Group;
      drawReport();
      find("[data-group=" + group + "]").focus();
      return;
    }
    if (category || action === "all" || action === "none") {
      if (category) {
        const key = category as ConfigCategory;
        const selected = diffFilter.categories;
        diffFilter.categories = selected.includes(key) ? selected.filter(item => item !== key) : [...selected, key];
      } else diffFilter.categories = action === "all" ? [...categories] : [];
      diffFilter.expanded = false;
      updateTable();
      return;
    }
    switch (action) {
      case "theme":
        state.theme = state.theme === "light" ? "dark" : "light";
        savePreference("theme", state.theme);
        document.documentElement.dataset.theme = state.theme;
        find("#theme-button").innerHTML = renderThemeButton(state.theme, text());
        find("#theme-button button").focus();
        break;
      case "clear":
      case "pick": {
        const section = button.closest<HTMLElement>(".editor")!;
        const field = section.dataset.field as Field;
        if (action === "clear") {
          edit(field, "");
          editor(field).focus();
        } else section.querySelector("input")!.click();
        break;
      }
      case "patch": case "header": case "image": case "disk":
        edit("log", logSamples[action]);
        break;
      case "healthy": case "conflict":
        edit("audit", auditSamples[action]);
        break;
      case "upgrade":
        diffFilter.categories = [...categories];
        diffFilter.query = "";
        replacePair(diffSample.before, diffSample.after);
        break;
      case "swap":
        replacePair(inputs.after, inputs.before);
        break;
      case "run":
        analyze();
        find(".results").focus();
        find(".results").scrollIntoView?.({ block: "nearest" });
        break;
      case "expand":
        diffFilter.expanded = true;
        updateTable();
        break;
      case "forum": case "summary":
        if (diagnosis) void copy(action === "forum"
          ? formatReportMarkdown(diagnosis, { forForum: true }) : formatReportMarkdown(diagnosis));
        break;
      case "copy-audit":
        if (audit) void copy(formatConfigAuditMarkdown(audit));
        break;
      case "copy-diff": {
        const report = diffForExport();
        if (report) void copy(formatConfigDiffMarkdown(report, { locale: state.locale }));
        break;
      }
      case "json":
        if (state.tab === "log" && diagnosis) downloadJson("build-diagnosis", formatReportJson(diagnosis, true));
        if (state.tab === "audit" && audit) downloadJson("config-audit", JSON.stringify(audit, null, 2));
        if (state.tab === "diff") {
          const report = diffForExport();
          if (report) downloadJson("config-diff", JSON.stringify(report, null, 2));
        }
        break;
      case "close":
        find<HTMLDialogElement>("dialog").close();
        break;
    }
  });

  function clearDragging(): void {
    for (const section of root.querySelectorAll(".editor.dragging")) section.classList.remove("dragging");
  }

  document.addEventListener("dragend", clearDragging);
  for (const type of ["dragover", "dragleave", "drop"] as const) {
    document.addEventListener(type, event => {
      if (type === "drop") clearDragging();
      if (type !== "dragleave" && !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      const section = (event.target as Element | null)?.closest?.<HTMLElement>(".editor");
      if (!section || !root.contains(section)) return;
      if (type === "dragover") {
        section.classList.add("dragging");
      } else if (type === "dragleave") {
        if (!section.contains(event.relatedTarget as Node | null)) section.classList.remove("dragging");
      } else {
        const file = event.dataTransfer?.files[0];
        if (file) void loadFile(section.dataset.field as Field, file);
      }
    });
  }

  drawShell();
}
