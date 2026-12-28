# Session 3 规格说明：`@wrt-build-doctor/cli` 命令行工具与集成测试

## 1. 背景与目标

本会话基于已完成的 `@wrt-build-doctor/core` 实现跨平台命令行工具 `packages/cli`（可执行名 `wrt-build-doctor`），**仅使用 Node.js 内置模块**（`node:fs`、`node:path`、`node:util` 等）与 `@wrt-build-doctor/core`，**不新增任何第三方运行时依赖**。

> **安全与范围约束**：
> - 仅在 `F:\pirten-workspace\wrt-build-doctor` 内部读写文件；
> - 全部测试样例均为**原创合成数据**，禁止引入 GPL 源码；
> - 严禁在源码、测试、注释或终端输出中出现形似真实密钥/凭据的字面串（测试 `redact` 命令时优先使用路径 `/home/builder/src`、示例邮箱 `ci@example.invalid`、私有 IP `192.168.10.20` 等，若需测前缀样式必须拆分动态拼接且不要打印原始输入）。

## 2. 模块设计与命令接口

请在 `packages/cli/src/` 下模块化实现（遵循 ESM `NodeNext` `.js` 后缀导入）：

### 2.1 `src/color.ts`（轻量终端配色器）
- 自动遵循 `NO_COLOR` 环境变量、`FORCE_COLOR`、`--no-color` 标志以及 `isTTY`；
- 提供清晰语义高亮（如 `red` / `green` / `yellow` / `cyan` / `bold` / `dim`），仅在纯文本终端输出模式下启用，Markdown 和 JSON 模式绝不混入 ANSI 转义符。

### 2.2 `src/args.ts`（命令行参数解析与帮助文档）
支持以下全局选项与 4 个子命令（含简短别名与中英双语帮助文案，默认 `zh-CN`，支持 `--locale en-US`）：

1. **全局选项**：
   - `-h, --help`：打印总帮助或具体子命令帮助（退出码 `0`）
   - `-v, --version`：打印版本号（退出码 `0`）
   - `--locale <zh-CN|en-US>`：指定输出语言（默认 `zh-CN`）
   - `--no-color`：禁用 ANSI 颜色

2. **`diagnose <file|->`（别名 `diag`）**：诊断 OpenWrt / ImmortalWrt 编译日志
   - 支持文件路径，或 `-`（以及无位置参数且 stdin 非 TTY 时）从标准输入读取；
   - 选项：
     - `-f, --format <text|markdown|forum|json>`（默认 `text`；`forum` 等价于 `formatReportMarkdown(report, { forForum: true })`）
     - `-r, --redact`：启用诊断前脱敏
     - `-c, --context <N>`：上下文行数（默认 `3`）
     - `--max-matches <N>`：最多保留诊断项数量
     - `--no-context`：在 Markdown/Forum 报告中隐藏上下文代码块
     - `--pretty`：JSON 格式美化缩进（默认在终端友好缩进或按 `--pretty` 控制）
     - `-o, --output <file>`：将报告写入文件（同时向 stderr 输出简短写入提示，stdout 保持干净）
     - `--fail-on-error`：若诊断结果为 `failed`，退出码返回 `2`（供 CI / 脚本自动判定）

3. **`diff <before-config> <after-config>`（别名 `diff-config`）**：对比两份 `.config`
   - 选项：
     - `-f, --format <text|markdown|json>`（默认 `text`）
     - `--category <list>`：按分类过滤（支持逗号分隔如 `luci,kmod` 或重复指定，遇到未知分类返回友好错误提示与退出码 `1`）
     - `--include-unset`：将缺失与 `is not set` 视为字面差异
     - `--max-items <N>`：限制详细变更表展示条数
     - `-o, --output <file>`：写入输出文件
     - `--fail-on-change`：若存在差异（`hasChanges === true`），退出码返回 `2`

4. **`audit <config-file|->`（别名 `audit-config`）**：对 `.config` 做健康体检
   - 支持文件路径或 `-`/管道标准输入；
   - 选项：
     - `-f, --format <text|markdown|json>`（默认 `text`）
     - `-o, --output <file>`：写入输出文件
     - `--min-score <N>`：若健康分低于 `N`，退出码返回 `2`

5. **`redact <file|->`**：独立日志脱敏工具（用于安全分享编译日志）
   - 支持文件路径或 `-`/管道标准输入；
   - 选项：
     - `--keep-emails`：保留邮箱不脱敏（`redactEmails: false`）
     - `--keep-private-ips`：保留私有 IP 不脱敏（`redactPrivateIps: false`）
     - `--summary`：向 `stderr` 输出脱敏命中统计（不污染 `stdout` 脱敏正文！）
     - `-o, --output <file>`：将脱敏后内容写入文件

### 2.3 `src/cli.ts`（可注入 IO 的主执行器）
- 导出 `runCli(argv: readonly string[], io?: Partial<CliIo>): Promise<number>`；
- `CliIo` 支持注入 `stdout`、`stderr`、`readStdin`、`readFile`、`writeFile`、`isTTY`、`env`、`version`，便于快速、确定性的单元测试；
- 统一且友好的错误处理（缺少必需参数、未知子命令、未知参数、非法数值参数、文件不存在等一律输出清晰错误提示到 `stderr` 并返回退出码 `1`，绝不抛出未捕获异常堆栈）。

### 2.4 `src/bin.ts` 与 `src/index.ts`
- `src/bin.ts`：以 `#!/usr/bin/env node` 开头，读取 `process.argv.slice(2)` 调用 `runCli` 并设置 `process.exitCode`；
- `src/index.ts`：导出 `runCli`、参数解析函数、类型与 `CLI_PACKAGE_NAME`。

## 3. 测试与验收标准

请在 `packages/cli/tests/` 编写单元测试与真实子进程端到端测试：
1. **`tests/args.test.ts`**：测试全部子命令与别名、短长参数、重复 `--category`、非法参数/缺失参数报错、双语帮助文本；
2. **`tests/cli.test.ts`**：通过内存注入 `CliIo` 测试 4 个子命令的全部格式（`text`/`markdown`/`forum`/`json`）、`--redact`、`--fail-on-error`、`--fail-on-change`、`--min-score`、`--output`、管道 stdin、彩色 vs `--no-color` / `NO_COLOR`、`redact --summary`（确认统计只写 stderr、正文写 stdout）；
3. **`tests/bin.integration.test.ts`**：通过 `node:child_process` 真实运行编译后的 `packages/cli/dist/bin.js`（配合临时测试目录 `os.tmpdir()` 并在测试结束清理），验证真实文件读写、stdin 管道、`--output` 落盘与真实进程退出码（`0` / `1` / `2`）。

验收命令必须全部通过且 0 报错（注意根 `package.json` 的 `build` 要先构建 `core` 再构建 `cli`，如需要请同步确认根构建顺序）：
- `npm run build`
- `npm run typecheck`
- `npm test`
