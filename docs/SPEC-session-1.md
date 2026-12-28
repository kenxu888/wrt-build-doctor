# Session 1 规格说明：`@wrt-build-doctor/core` 日志解析、诊断引擎、脱敏器与报告格式化

## 1. 背景与目标

`wrt-build-doctor` 是一个 MIT 开源工具包，用于诊断 OpenWrt / ImmortalWrt / LEDE 云编译（如 GitHub Actions `make -j1 V=s` / `make -j$(nproc)`）失败日志、分析 `.config` 并生成脱敏求助摘要。

本会话（Session 1）专注于实现核心包 `packages/core`（**零运行时外部依赖**，保证后续既能跑在 Node CLI / GitHub Action，又能直接打包进浏览器纯前端页面！）。

> **安全与合规硬约束**：
> - 严禁读写 `F:\pirten-workspace\wrt-build-doctor` 之外的任何文件；
> - 全部测试日志样例均为**原创合成数据**，禁止引入 GPL 源码，禁止写入任何真实密钥、真实域名凭据或个人隐私信息。

## 2. 模块划分与目录结构

请在 `packages/core/src/` 下按清晰模块化方式实现（所有内部相对导入遵循 ESM `NodeNext` `.js` 后缀规范）：

1. **`src/types.ts`**：完整导出核心 TypeScript 类型：
   - `Severity`: `"error" | "warning" | "info"`
   - `DiagnosticCategory`: `"dependency" | "patch" | "hash" | "network" | "disk" | "toolchain" | "kernel" | "config" | "permission" | "memory" | "syntax" | "package" | "unknown"`
   - `Locale`: `"zh-CN" | "en-US"`
   - `LogLine`: 含 `lineNumber`（1-based）、`raw`、`clean`（已剥离 ANSI 转义符与时间戳前缀如 GitHub Actions `2026-01-01T00:00:00.1234567Z `）
   - `DiagnosticMatch`: 含 `ruleId`、`category`、`severity`、`title`、`summary`、`suggestions: string[]`、`confidence`（0–1）、`lineNumber`、`matchedLine`、`contextBefore: string[]`、`contextAfter: string[]`、`failedPackage?: string`、`evidence: string[]`
   - `FailedPackageInfo`: 含 `packagePath`（如 `package/feeds/luci/luci-app-foo`）、`packageName`、`stage`（如 `compile` / `install` / `host/compile` / `download`）、`lineNumber`、`exitCode?: number`
   - `RedactionRuleId` & `RedactionSummary`: 脱敏统计（命中类型与次数）
   - `DiagnoseOptions`: `{ locale?: Locale; contextLines?: number; redact?: boolean; maxMatches?: number; customRules?: DiagnosticRule[] }`
   - `DiagnosticRule`: 可扩展规则接口（支持正则、多行窗口或自定义匹配函数，便于用户与社区贡献新规则）
   - `DiagnosisReport`: 完整诊断结果，含：
     - `status`: `"failed" | "succeeded" | "unknown"`
     - `locale`: `Locale`
     - `totalLines`: `number`
     - `primaryIssue`: `DiagnosticMatch | null`（最重要的第一根因，自动跳过尾部递归 `make[2] Error 2` 噪声！）
     - `issues`: `DiagnosticMatch[]`（去重并按置信度/严重度/根因优先级排序）
     - `failedPackages`: `FailedPackageInfo[]`
     - `buildMetadata`: `{ target?: string; subtarget?: string; arch?: string; makeJobs?: string; durationHint?: string }`
     - `redaction`: `RedactionSummary`
     - `rawExcerpt`: `string[]`（若开启 `redact`，需为已脱敏后的关键报错上下文）

2. **`src/preprocess.ts`**：日志预处理与噪声剥离：
   - 统一换行符（`\r\n` / `\r` → `\n`）；
   - 剥离 ANSI 颜色/控制转义序列；
   - 剥离 GitHub Actions 行首时间戳（如 `2026-05-01T12:34:56.7890123Z `）及 `##[error]` / `##[warning]` 标记（保留错误提示语义）；
   - 识别构建元数据（`TARGET`、`SUBTARGET`、`ARCH`、`-j` 并行度）以及 `ERROR: package/... failed to build`、`make[3]: *** [Makefile:...] Error 2` 等包级失败记录；
   - 识别并区分「尾部递归包装噪声」（如外层 `make[1]`, `make[2]`, `package/Makefile` 的级联 `Error 2`）与「真正第一处根因报错」。

3. **`src/redactor.ts`**：日志与求助摘要脱敏引擎（用于 `--redact` 和发帖分享）：
   - 纯文本脱敏，返回 `{ text, summary }`（仅使用合成占位格式测试，绝不含真实密钥）；
   - 覆盖场景：
     - 常见认证凭据模式（Bearer token、Authorization header、`ghp_`/`github_pat_`/`sk-` 前缀样式字符串、URL 中的 `user:pass@host`、常见 `PASSWORD=`/`TOKEN=`/`SECRET=` 赋值）；
     - 本地敏感路径用户名（`/home/<user>/`、`C:\Users\<user>\`、`/Users/<user>/` → 替换为 `/home/<USER>/` 等）；
     - 私有 IPv4 / 邮箱地址（可选开关，默认对邮箱和明显私密 URL 凭据脱敏，保留常见构建镜像域名如 `github.com` / `downloads.openwrt.org`）。

4. **`src/rules.ts`**：内置规则库（**至少 16 条高质量规则**，每条同时提供清晰的 `zh-CN` 和 `en-US` 标题、原因摘要与可操作修复建议）：
   1. `disk-space-exhausted`: 磁盘空间不足（`No space left on device`）
   2. `oom-killed`: 内存耗尽被 OOM Kill（`Killed signal terminated program cc1` / `collect2: fatal error: ld terminated with signal 9` / `Cannot allocate memory`）
   3. `patch-hunk-failed`: 补丁冲突（`Hunk #N FAILED at ...` / `Patch ... does not apply` / `quilt ... failed`）
   4. `hash-mismatch`: 源码包校验失败（`HASH does not match` / `sha256sum` / `Download failed` + hash mismatch）
   5. `download-network-error`: 源码下载失败/超时/404（`curl: (22)` / `curl: (28)` / `ERROR 404` / `Failed to connect` / `Could not resolve host`）
   6. `git-clone-failed`: Git 仓库拉取失败（`fatal: unable to access` / `fatal: repository ... not found` / `fatal: Could not read from remote repository`）
   7. `missing-header-file`: C/C++ 头文件缺失（`fatal error: xxx.h: No such file or directory`）
   8. `missing-shared-lib-or-pkg`: 链接缺库或 `pkg-config` 缺失（`cannot find -lxxx` / `No package 'xxx' found` / `Package xxx is missing dependencies for the following libraries`）
   9. `undefined-reference`: 链接未定义符号（`undefined reference to ...`）
   10. `kernel-api-incompatible`: 内核版本/API 不兼容（`error: implicit declaration of function` / `has no member named` / `too many arguments to function` 且上下文位于 `build_dir/target-.../linux-` 或内核模块编译）
   11. `go-toolchain-version`: Go 版本不满足或模块拉取失败（`requires go >= ...` / `go.mod file indicates` / `go: ... proxy.golang.org`）
   12. `rust-toolchain-error`: Rust / Cargo 工具链或 crate 编译失败（`rustc ... is not supported by the following package` / `error[E0...]` / `cargo build` 失败）
   13. `cmake-config-failed`: CMake 依赖或版本检查失败（`CMake Error at ...` / `Could NOT find ...`）
   14. `python-or-host-tool-missing`: 宿主机工具或 Python 模块缺失（`ModuleNotFoundError: No module named` / `command not found` / `Prerequisite check failed`）
   15. `file-collision-or-overwrite`: 文件冲突/重复安装（`but that file is already provided by package` / `check_data_file_clashes`）
   16. `rootfs-image-too-big`: 固件分区超限（`Image ... is too big` / `exceeds maximum size` / `not enough space` in `mktplinkfw` / `padjffs2`）
   17. `feed-or-makefile-syntax`: Feeds 或 Makefile 语法/路径错误（`missing separator` / `No rule to make target` / `Package ... is not available`）
   18. `permission-denied`: 权限错误或禁止 root 编译提示（`Permission denied` / `configure: error: you should not run configure as root`）

5. **`src/diagnose.ts`**：主诊断函数 `diagnoseBuildLog(rawLog: string, options?: DiagnoseOptions): DiagnosisReport`：
   - 串联预处理 →（可选脱敏）→ 规则扫描 → 包归属关联（把报错行与最近的 `package/...` 或 `build_dir/...` 路径关联起来）→ 根因排序与去重；
   - 智能判定 `primaryIssue`：优先选择最接近根因的高置信度具体错误（例如 `missing-header-file` / `patch-hunk-failed` / `disk-space-exhausted`），而不是宽泛兜底错误；
   - 支持合并重复的同规则邻近报错（防止刷屏 50 次同一个错），同时保留 `evidence` 计数；
   - 若日志中出现构建成功特征（如无根因错误且有 `Signing package index` / `Build completed` 等）返回 `status: "succeeded"`；有报错但未命中内置规则时仍能回退定位 `ERROR: package/... failed to build` 或首个 `error:` 行作为 `unknown` 类别的 `primaryIssue`（避免返回空报告！）。

6. **`src/formatter.ts`**：多格式报告渲染器：
   - `formatReportMarkdown(report: DiagnosisReport, options?: { forForum?: boolean; includeContext?: boolean }): string`
     - 默认模式：适合 **GitHub Actions Job Summary** 的清晰 Markdown（状态徽章/概要表格、第一根因高亮、受影响包列表、修复建议 checklist、折叠上下文 `<details>`）；
     - `forForum: true` 模式：适合发到技术社区（如 LINUX DO / GitHub Issue）求助的精简脱敏 Markdown 模板（明确标注“已脱敏摘要”）；
   - `formatReportText(report: DiagnosisReport): string`：适合终端阅读的纯文本结构化摘要；
   - `formatReportJson(report: DiagnosisReport, pretty?: boolean): string`：标准 JSON 序列化。

7. **`src/index.ts`**：统一导出所有类型、内置规则、诊断函数、脱敏器与格式化器。

## 3. 测试与验收标准

请在 `packages/core/tests/` 编写全面且真实的单元测试（使用 Vitest）：
- 覆盖至少 **16 种**不同合成 OpenWrt/ImmortalWrt 报错日志场景（包括带 GitHub Actions 时间戳、ANSI 颜色码、尾部几十行递归 `make[2] Error 2` 噪声的复杂多包日志）；
- 覆盖多错误同时出现时的根因排序（例如先发生 `patch-hunk-failed` 或 `missing-header-file`，后面紧跟 `make` 级联退出，确认 `primaryIssue` 命中根因）；
- 覆盖未命中内置规则时的 fallback 诊断能力；
- 覆盖 `redactLog` 各种敏感凭据/路径脱敏与安全域名保留；
- 覆盖 `zh-CN` 与 `en-US` 双语输出、Markdown（Job Summary & Forum 模式）、Text 与 JSON 格式化输出；
- 验收命令必须全部通过且 0 错误：
  - `npm run typecheck`
  - `npm run build`
  - `npm test`
