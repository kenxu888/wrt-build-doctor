import { parseDotConfig } from "./config-parser.js";
import type { ConfigAuditReport, ConfigAuditSeverity, ParsedConfig } from "./config-types.js";
import type { Locale } from "./types.js";

const penalty: Record<ConfigAuditSeverity, number> = { error: 20, warning: 10, info: 0 };
type Message = [title: string, summary: string, suggestion: string];

function packageKey(name: string): string {
  return "CONFIG_PACKAGE_" + name;
}

export function auditDotConfig(
  rawOrParsed: string | ParsedConfig, options: { locale?: Locale } = {}
): ConfigAuditReport {
  const locale = options.locale ?? "zh-CN";
  const config = typeof rawOrParsed === "string" ? parseDotConfig(rawOrParsed) : rawOrParsed;
  const { targetSummary, entries, duplicates, packageGroups: groups } = config;
  const { luciApps, luciThemes, luciI18n, kmods, otherPackages, modularPackages } = groups;
  const packageStats = {
    totalEnabled: luciApps.length + luciThemes.length + luciI18n.length + kmods.length + otherPackages.length,
    luciApps: luciApps.length, luciThemes: luciThemes.length, luciI18n: luciI18n.length,
    kmods: kmods.length, modular: modularPackages.length, other: otherPackages.length
  };
  const enabled = (key: string) => entries[key]?.kind === "tristate-y";
  const builtIn = (name: string) => enabled(packageKey(name));
  const findings: ConfigAuditReport["findings"] = [];
  function add(id: string, severity: ConfigAuditSeverity, relatedKeys: string[], zh: Message, en: Message) {
    const [title, summary, suggestion] = locale === "zh-CN" ? zh : en;
    findings.push({ id, severity, title, summary, suggestions: [suggestion], relatedKeys });
  }

  if (!targetSummary.target) {
    add("missing-target-definition", "error", ["CONFIG_TARGET_BOARD"],
      ["缺少目标平台", "未找到目标板配置，.config 可能不完整。", "在 make menuconfig 中选择目标平台和设备，再运行 make defconfig。"],
      ["Missing target definition", "No target board was found. The .config file may be incomplete.",
        "Select the target and device in make menuconfig, then run make defconfig."]);
  }
  if (duplicates.length) {
    add("duplicate-config-keys", "warning", duplicates.map(d => d.key),
      ["配置键重复", duplicates.length + " 个键有多处定义，只有最后一处生效。", "检查追加的配置片段，每个键只保留期望的定义。"],
      ["Duplicate configuration keys", "Only the last definition of each repeated key takes effect.",
        "Check appended configuration fragments and keep one definition per key."]);
  }
  const conflicts = [["firewall", "firewall4"], ["dnsmasq", "dnsmasq-full"]].filter(pair => pair.every(builtIn));
  if (conflicts.length) {
    const pairs = conflicts.map(pair => pair.join(" / ")).join(", ");
    add("firewall-coexistence-conflict", "warning", conflicts.flat().map(packageKey),
      ["网络服务包冲突", "同时内置了互斥的服务包 " + pairs + "。", "按固件版本和功能需求，每组仅保留一个实现。"],
      ["Conflicting network services", "The image includes conflicting packages " + pairs + ".",
        "Keep one implementation from each pair that fits your release and feature requirements."]);
  }
  const tls = ["libopenssl", "libwolfssl", "libmbedtls"];
  if (tls.every(builtIn)) {
    add("ssl-library-bloat", "info", tls.map(packageKey),
      ["内置了三套 TLS 库", "同时打包 OpenSSL、wolfSSL 和 Mbed TLS 会增加固件体积。", "检查依赖，尽量选择使用同一 TLS 库的软件包变体。"],
      ["Three TLS libraries selected", "Bundling OpenSSL, wolfSSL and Mbed TLS increases image size.",
        "Review dependencies and choose package variants that share a TLS library where possible."]);
  }

  const wantsChinese = enabled("CONFIG_LUCI_LANG_zh_Hans") || builtIn("luci-i18n-base-zh-cn") ||
    (builtIn("luci") && luciI18n.some(name => name.endsWith("-zh-cn")));
  if (luciApps.length >= 2 && wantsChinese) {
    const missing = luciApps.map(app => "luci-i18n-" + app.slice("luci-app-".length) + "-zh-cn")
      .filter(name => !builtIn(name));
    if (missing.length) {
      add("luci-missing-i18n-zh", "info", missing.map(packageKey),
        ["LuCI 应用缺少中文语言包", "部分应用可能仍显示英文。", "检查软件源是否提供这些包并按需添加 " + missing.join("、") + "。"],
        ["Missing Chinese translations for LuCI apps", "Some apps may still display English text.",
          "Check your feeds and add these translations where available " + missing.join(", ") + "."]);
    }
  }

  const sizeKey = "CONFIG_TARGET_ROOTFS_PARTSIZE";
  const size = entries[sizeKey]?.value;
  const heavy = ["dockerd", "samba4-server", "python3"].filter(builtIn);
  if (typeof size === "number" && size > 0 && size <= 32 && (packageStats.totalEnabled >= 40 || heavy.length > 0)) {
    add("small-rootfs-with-heavy-packages", "warning", [sizeKey, ...heavy.map(packageKey)],
      ["根文件系统分区可能过小", size + " MB 的分区可能无法容纳所选软件包。", "核对设备容量后增大根分区，或将大型组件改为模块。"],
      ["Root filesystem may be too small", "The selected packages may exceed the " + size + " MB root partition.",
        "Check device capacity and enlarge the root partition or build large packages as modules."]);
  }
  const debug = ["CONFIG_DEBUG", "CONFIG_NO_STRIP"].filter(enabled);
  if (debug.length) {
    add("debug-symbols-enabled", "warning", debug,
      ["启用了调试符号", "保留调试信息可能增大固件并延长构建时间。", "发布固件前关闭调试选项并启用符号剥离。"],
      ["Debug symbols enabled", "Debug information can increase image size and build time.",
        "Disable debugging and enable symbol stripping for release images."]);
  }
  if (luciApps.length >= 20) {
    add("excessive-luci-apps", "info", luciApps.map(packageKey),
      ["LuCI 应用较多", "内置了 " + luciApps.length + " 个应用，可能出现依赖冲突或分区空间不足。", "移除不用的应用并核对镜像大小。"],
      ["Many LuCI apps selected", "The " + luciApps.length + " built-in apps may conflict or exceed partition capacity.",
        "Remove unused apps and check the final image size."]);
  }

  const score = Math.max(0, findings.reduce((sum, finding) => sum - penalty[finding.severity], 100));
  return { locale, score, targetSummary, packageStats, findings };
}
