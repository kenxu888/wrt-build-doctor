# Session 2 规格说明：`@wrt-build-doctor/core` OpenWrt `.config` 解析、双文件 Diff 与分组体检引擎

## 1. 背景与目标

本会话为 `@wrt-build-doctor/core` 新增 **OpenWrt / ImmortalWrt `.config`（Kconfig 格式）分析与对比能力**，继续保持**零运行时外部依赖**与严格 TypeScript（ESM `NodeNext` `.js` 后缀导入），供后续 CLI、GitHub Action 和纯前端 Web 页共用。

> **安全与范围约束**：
> - 仅在 `F:\pirten-workspace\wrt-build-doctor` 内部读写文件；
> - 全部测试 `.config` 样例均为**原创合成数据**，禁止引入外部 GPL 源码；
> - 本会话完全不涉及密钥/脱敏模块，无需修改 `redactor.ts` 或 `redactor.test.ts`。

## 2. 模块设计与导出接口

请在 `packages/core/src/` 下新增以下模块，并从 `packages/core/src/index.ts` 统一导出（不破坏已有日志诊断 API）：

### 2.1 `src/config-types.ts`（类型定义）
- `ConfigValueKind`: `"tristate-y" | "tristate-m" | "unset" | "string" | "number" | "hex"`
- `ConfigCategory`: `"target" | "luci" | "kmod" | "package" | "kernel" | "toolchain" | "image" | "feed" | "other"`
- `ConfigEntry`:
  - `key`: string（完整符号名，如 `CONFIG_PACKAGE_luci-app-firewall`）
  - `rawValue`: string（原始值，如 `"y"`, `"m"`, `"not-set"`, `"\"x86\""`, `"1024"`, `"0x1000"`）
  - `value`: `boolean | "m" | string | number`（规范化值：`y` → `true`、`not set` → `false`、`m` → `"m"`、带引号字符串去引号、十进制数字转 number、十六进制保持 `"0x..."` 字符串）
  - `kind`: `ConfigValueKind`
  - `category`: `ConfigCategory`
  - `packageName?: string`（若为 `CONFIG_PACKAGE_<name>`，提取 `<name>`）
  - `lineNumber`: number（1-based，重复定义时记录最后生效行号）
- `DuplicateKeyNotice`: `{ key: string; lineNumbers: number[]; finalValue: ConfigEntry["value"] }`
- `ParsedConfig`:
  - `entries`: `Record<string, ConfigEntry>`
  - `orderedKeys`: `string[]`（按首次出现顺序）
  - `totalLines`: `number`
  - `duplicates`: `DuplicateKeyNotice[]`
  - `targetSummary`: `{ target?: string; subtarget?: string; profile?: string; arch?: string; libc?: string }`
  - `packageGroups`: `{ luciApps: string[]; luciThemes: string[]; luciI18n: string[]; kmods: string[]; otherPackages: string[]; modularPackages: string[] }`（仅列出启用为 `y` 的包，其中 `modularPackages` 单独列出 `=m` 的包，所有数组按字典序去重排序）
- `ConfigDiffChangeType`: `"added" | "removed" | "changed" | "mode-changed"`
  - `added`: 旧配置不存在或为 `unset`，新配置启用（`y` / `m` / 字符串 / 数值）
  - `removed`: 旧配置启用，新配置不存在或变为 `unset`
  - `mode-changed`: 在 `y` 和 `m` 之间切换（`true ↔ "m"`）
  - `changed`: 值发生其他变化（如字符串、数值、十六进制变更）
- `ConfigDiffItem`:
  - `key`: `string`
  - `category`: `ConfigCategory`
  - `packageName?: string`
  - `changeType`: `ConfigDiffChangeType`
  - `before?: ConfigEntry`
  - `after?: ConfigEntry`
- `ConfigDiffReport`:
  - `hasChanges`: `boolean`
  - `beforeTarget`: `ParsedConfig["targetSummary"]`
  - `afterTarget`: `ParsedConfig["targetSummary"]`
  - `targetChanged`: `boolean`
  - `counts`: `{ added: number; removed: number; modeChanged: number; changed: number; total: number }`
  - `changes`: `ConfigDiffItem[]`（按重要度排序：`target` → `image` → `luci` → `kmod` → `package` → `kernel` → `toolchain` → `feed` → `other`，同类按 key 字典序）
  - `packageDelta`: `{ added: string[]; removed: string[]; toModule: string[]; toBuiltIn: string[] }`
- `ConfigAuditSeverity`: `"error" | "warning" | "info"`
- `ConfigAuditFinding`:
  - `id`: `string`
  - `severity`: `ConfigAuditSeverity`
  - `title`: `string`
  - `summary`: `string`
  - `suggestions`: `string[]`
  - `relatedKeys`: `string[]`
- `ConfigAuditReport`:
  - `locale`: `Locale`
  - `score`: `number`（0–100 健康分，随 error/warning 扣分，不低于 0）
  - `targetSummary`: `ParsedConfig["targetSummary"]`
  - `packageStats`: `{ totalEnabled: number; luciApps: number; luciThemes: number; luciI18n: number; kmods: number; modular: number; other: number }`
  - `findings`: `ConfigAuditFinding[]`

### 2.2 `src/config-parser.ts`
实现 `parseDotConfig(rawConfig: string): ParsedConfig`：
- 兼容 `\r\n` / `\r` / `\n` 与 UTF-8 BOM；
- 正确解析全部标准 Kconfig 语法：
  - `CONFIG_FOO=y`、`CONFIG_FOO=m`
  - `# CONFIG_FOO is not set`
  - `CONFIG_FOO="escaped \"string\" value"`（支持转义引号与反斜杠）
  - `CONFIG_FOO=12345`（十进制整数，含负数）、`CONFIG_FOO=0x1000`（十六进制）
  - 忽略普通 `# 注释` 与空行；
- 识别重复 key 定义并记录到 `duplicates`（以后出现的值覆盖最终生效值）；
- 自动分类 `ConfigCategory`：
  - `CONFIG_TARGET_*` / `CONFIG_ARCH` / `CONFIG_TARGET_BOARD` / `CONFIG_TARGET_SUBTARGET` → `"target"`
  - `CONFIG_PACKAGE_luci-*` / `CONFIG_LUCI_*` → `"luci"`
  - `CONFIG_PACKAGE_kmod-*` → `"kmod"`
  - 其他 `CONFIG_PACKAGE_*` → `"package"`
  - `CONFIG_KERNEL_*` / `CONFIG_LINUX_*` → `"kernel"`
  - `CONFIG_TOOLCHAIN*` / `CONFIG_GCC_*` / `CONFIG_LIBC*` / `CONFIG_USE_MUSL` / `CONFIG_USE_GLIBC` / `CONFIG_USE_UCLIBC` → `"toolchain"`
  - `CONFIG_TARGET_ROOTFS_*` / `CONFIG_TARGET_IMAGES_*` / `CONFIG_GRUB_*` / `CONFIG_VMDK_*` / `CONFIG_ISO_*` → `"image"`
  - `CONFIG_FEED_*` → `"feed"`
  - 其余 → `"other"`
- 提取 `targetSummary`：
  - 支持常见 OpenWrt 形态，例如 `CONFIG_TARGET_BOARD="mediatek"` 或 `CONFIG_TARGET_mediatek=y`、`CONFIG_TARGET_SUBTARGET="filogic"` 或 `CONFIG_TARGET_mediatek_filogic=y`、`CONFIG_TARGET_mediatek_filogic_DEVICE_demo_router=y`（解析出 `profile: "demo_router"`）、`CONFIG_ARCH="aarch64"`、`CONFIG_LIBC="musl"` 或 `CONFIG_USE_MUSL=y`；
- 按规则汇总 `packageGroups`（`luci-app-*`、`luci-theme-*`、`luci-i18n-*`、`kmod-*`、其余内置包、以及 `=m` 模块包）。

### 2.3 `src/config-diff.ts`
实现 `diffDotConfigs(beforeRaw: string | ParsedConfig, afterRaw: string | ParsedConfig, options?: { includeUnsetToMissing?: boolean; categories?: ConfigCategory[] }): ConfigDiffReport`：
- 允许直接传原始字符串或已解析的 `ParsedConfig`；
- 默认将「不存在」与「`# CONFIG_X is not set`」视为语义等价（未启用），不产生无意义噪声差异（仅当 `includeUnsetToMissing: true` 时才报告 `unset` 与缺失之间的字面差异）；
- 精确区分 `added` / `removed` / `mode-changed`（`y ↔ m`）/ `changed`；
- 正确计算 `targetChanged` 与 `packageDelta`（新增内置/模块包、移除包、`y → m`、`m → y`）；
- 支持按 `categories` 过滤输出并同步计算 `counts`。

### 2.4 `src/config-audit.ts`
实现 `auditDotConfig(rawOrParsed: string | ParsedConfig, options?: { locale?: Locale }): ConfigAuditReport`：
- 至少内置 **8 条实用 OpenWrt `.config` 体检规则**（同时支持 `zh-CN` 和 `en-US` 双语提示与可操作建议）：
  1. `missing-target-definition`（`error`）：未检测到目标平台（`target`）配置，可能是截断或不完整的 `.config`
  2. `duplicate-config-keys`（`warning`）：存在重复定义的 `CONFIG_*` 键（常见于手动拼接 `diy-part2.sh` 追加片段）
  3. `firewall-coexistence-conflict`（`warning`）：同时启用了 `firewall`（fw3）与 `firewall4`（fw4），或混用 `dnsmasq` 与 `dnsmasq-full`
  4. `ssl-library-bloat`（`info`）：同时启用了多套大型 TLS 库（如 `libopenssl` + `libwolfssl` + `libmbedtls` 中的全部三套），会显著增大固件体积
  5. `luci-missing-i18n-zh`（`info`）：启用了多个 `luci-app-*` 且启用了中文基础包或 `luci`，但部分 `luci-app-*` 未配对 `luci-i18n-<app>-zh-cn`（仅在已选任意 `luci-i18n-*-zh-cn` 时提示缺失的中文语言包，避免对纯英文固件误报！）
  6. `small-rootfs-with-heavy-packages`（`warning`）：`CONFIG_TARGET_ROOTFS_PARTSIZE` 较小（例如 `<= 32` MB）但启用了大量包（例如 `totalEnabled >= 40` 或包含大型组件如 `dockerd` / `samba4-server` / `python3`）
  7. `debug-symbols-enabled`（`warning`）：开启了 `CONFIG_DEBUG=y` 或 `CONFIG_NO_STRIP=y`，会大幅膨胀固件体积与编译耗时
  8. `excessive-luci-apps`（`info`）：启用了过多 `luci-app-*`（如 `>= 20` 个），提醒注意依赖冲突和分区容量

### 2.5 `src/config-formatter.ts`
实现双语格式化输出（支持 `zh-CN` / `en-US`）：
- `formatConfigDiffMarkdown(report: ConfigDiffReport, options?: { locale?: Locale; maxItems?: number }): string`
- `formatConfigDiffText(report: ConfigDiffReport, options?: { locale?: Locale; maxItems?: number }): string`
- `formatConfigAuditMarkdown(report: ConfigAuditReport): string`
- `formatConfigAuditText(report: ConfigAuditReport): string`

## 3. 测试与验收标准

请在 `packages/core/tests/` 新增全面单元测试：
- `tests/config-parser.test.ts`：覆盖所有 Kconfig 值类型、转义字符串、BOM/CRLF、重复键记录、多种 `TARGET/SUBTARGET/DEVICE` 提取、包分组归类；
- `tests/config-diff.test.ts`：覆盖 `unset` 与缺失等价性、四类变更、`packageDelta`、目标切换检测、类别过滤与排序；
- `tests/config-audit.test.ts`：覆盖全部 8 条体检规则的命中与非误报边界（特别是 `luci-missing-i18n-zh` 在无中文包时不误报）、健康分计算与双语输出；
- `tests/config-formatter.test.ts`：覆盖 Diff 和 Audit 的 Markdown 与纯文本双语渲染、截断 `maxItems` 与无变化场景；
- 全部验收命令必须通过且 0 错误：
  - `npm run typecheck`
  - `npm run build`
  - `npm test`
