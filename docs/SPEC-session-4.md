# Session 4 规格说明：`@wrt-build-doctor/action` 标准 GitHub Action（含单文件独立产物与 `action.yml`）

## 1. 背景与目标

本会话基于 `@wrt-build-doctor/core` 实现一个可直接放进 OpenWrt / ImmortalWrt 云编译 workflow 的标准 **GitHub Action**（根目录 `action.yml` + `packages/action`），**零第三方运行时依赖**（仅使用 Node.js 内置模块与 `@wrt-build-doctor/core`），并内置一个纯 Node/TypeScript Compiler API 单文件打包脚本，产出不依赖 `node_modules` 即可运行的 `packages/action/dist/action.cjs`（供 `action.yml` 的 `runs.using: node20` 直接执行）。

> **安全与范围约束**：
> - 仅在 `F:\pirten-workspace\wrt-build-doctor` 内部读写文件；
> - 全部测试样例均为**原创合成数据**，禁止引入 GPL 源码；
> - 严禁在源码、测试、注释或命令输出中出现任何形似真实密钥/令牌/凭据的字面串（测脱敏行为仅用路径 `/home/builder/src`、示例邮箱 `ci@example.invalid`、私有 IP `192.168.10.20`）。

## 2. 模块设计与行为规范

请在 `packages/action/src/` 与根目录 `action.yml` 按以下规范实现（遵循 ESM `NodeNext` `.js` 后缀导入）：

### 2.1 `packages/action/src/github.ts`（原生 GitHub Actions 协议适配器）
- `getInput(name: string, env: Env): string`：读取 `INPUT_<NAME>`（兼容保留连字符与下划线替换两种写法，例如 `log-file` 同时兼容 `INPUT_LOG-FILE` 与 `INPUT_LOG_FILE`，并 trim）；
- `getBooleanInput(name: string, env: Env, defaultValue: boolean): boolean`：严格解析 `true/false/yes/no/1/0`（大小写不敏感），空值取默认值，非法值抛出清晰错误；
- `getIntegerInput(name: string, env: Env, options?: { min?: number; max?: number }): number | undefined`：解析整数并校验上下界；
- `formatOutputEntry(name: string, value: string): string`：按 GitHub Actions `GITHUB_OUTPUT` 规范格式化单行/多行输出（包含多行值或特殊字符时自动使用不与内容冲突的 heredoc 分隔符 `<<ghadelimiter_...`）；
- `formatWorkflowCommand(level: "error" | "warning" | "notice", message: string, properties?: { title?: string; file?: string; line?: number }): string`：按官方转义规则（`%`、`%0D`、`%0A` 以及属性中的 `%3A`、`%2C`）输出标准 `::error` / `::warning` / `::notice` 工作流注释命令。

### 2.2 `packages/action/src/inputs.ts`（Action 输入模型与解析）
解析并校验以下输入项（对应根目录 `action.yml`）：
- `log-file`：编译日志路径（支持单个路径，或用逗号/换行分隔的候选路径列表，按顺序选取第一个存在的文件；也可为空，当仅运行 `.config` 体检或 Diff 时）
- `config-file`：要做健康体检的 `.config` 文件路径（可选）
- `before-config` / `after-config`：要做 Diff 对比的两份 `.config` 文件路径（必须成对提供，缺其一报清晰错误）
- 至少提供 `log-file`、`config-file` 或 (`before-config` + `after-config`) 三项任务之一，否则报错提示；
- `locale`：`zh-CN`（默认）或 `en-US`
- `redact`：boolean（默认 `true`——在 CI 公共 Job Summary 里默认脱敏更安全！）
- `context-lines`：integer（默认 `3`）
- `max-matches`：integer（可选，`>= 1`）
- `include-context`：boolean（默认 `true`）
- `forum-summary`：boolean（默认 `true`——在 Job Summary 底部附带可折叠的「一键复制社区/L 站脱敏求助摘要」`<details>` 块，并同步写入 `forum_markdown` output）
- `diff-categories`：逗号分隔的 `.config` 分类过滤（可选，校验合法分类）
- `diff-max-items`：integer（可选，默认 `50`）
- `write-summary`：boolean（默认 `true`，当存在 `GITHUB_STEP_SUMMARY` 时自动追加写入）
- `annotate`：boolean（默认 `true`，向 stdout 输出简洁的 `::error` / `::warning` 注释）
- `output-file`：可选文件路径，将完整合并后的 Markdown 报告落盘保存（如配合上传 Artifact）
- `fail-on-error`：boolean（默认 `false`，避免在 `if: failure()` 步骤里造成二次失败，用户显式开启后当构建日志诊断为 `failed` 时返回退出码 `1`）
- `fail-on-config-change`：boolean（默认 `false`，开启且 `diff` 存在变更时返回退出码 `1`）
- `min-audit-score`：integer `0–100`（可选，当 `audit` 得分低于该阈值时返回退出码 `1`）

### 2.3 `packages/action/src/action.ts`（可注入 IO 的 Action 执行器）
导出 `runAction(io?: Partial<ActionIo>): Promise<ActionResult>`：
- `ActionIo` 支持注入 `env`、`stdout`、`stderr`、`fileExists`、`readFile`、`writeFile`、`appendFile`、`cwd`，便于完全确定性的单元测试；
- 支持单次运行同时执行「日志诊断 + `.config` 体检 + `.config` 对比」任意组合，并拼装为一份结构清晰、层次分明的 **GitHub Actions Job Summary Markdown**；
- 将结构化结果写入 `GITHUB_OUTPUT`（若环境变量存在）：
  - `status`（`failed` / `succeeded` / `unknown` / `skipped`）
  - `primary_rule_id`
  - `primary_title`
  - `failed_packages`（JSON 数组字符串）
  - `audit_score`（数字字符串或空）
  - `config_has_changes`（`true` / `false` / 空）
  - `report_markdown`
  - `forum_markdown`
  - `output_file`
- 异常与错误场景（缺少输入、文件不存在、非法布尔/数字/分类等）统一向 stdout 输出 `::error::...` 并向 stderr 打印清晰单行错误，返回 `{ exitCode: 1, ... }`，不抛未捕获堆栈。

### 2.4 `packages/action/src/main.ts`、`src/index.ts` 与 `scripts/bundle.mjs`
- `src/main.ts`：入口脚本，调用 `runAction()` 并设置 `process.exitCode`；
- `src/index.ts`：导出 `ACTION_PACKAGE_NAME`、`runAction`、`parseActionInputs`、`github.ts` 工具函数与类型；
- `packages/action/scripts/bundle.mjs`：**零子进程、纯 Node + TypeScript Compiler API（`typescript` 已在根 devDependencies）的单文件打包脚本**：
  - 将 `packages/core/src/*.ts` 与 `packages/action/src/*.ts` 经 `ts.transpileModule` 编译为 CommonJS 模块表，写入单个独立文件 `packages/action/dist/action.cjs`（仅调用 Node 内置 `node:*` 模块，**完全不依赖 `node_modules`**）；
  - 更新 `packages/action/package.json` 的 `"build": "tsc -p tsconfig.json && node scripts/bundle.mjs"`，让根 `npm run build` 自动产出并刷新 `packages/action/dist/action.cjs`。

### 2.5 根目录 `action.yml`
在仓库根目录创建标准 GitHub Action 清单 [action.yml](file:///F:/pirten-workspace/wrt-build-doctor/action.yml)：
- `name`、`description`、`author`、`branding`（如 `icon: activity`, `color: blue`）
- 完整声明全部 `inputs`（含中文/英文清晰描述与默认值）与 `outputs`
- `runs`:
  ```yaml
  runs:
    using: "node20"
    main: "packages/action/dist/action.cjs"
  ```

## 3. 测试与验收标准

请在 `packages/action/tests/` 编写全面单元与独立运行集成测试：
1. **`tests/github.test.ts`**：测试 `getInput`（连字符/下划线兼容）、`getBooleanInput`、`getIntegerInput`、`formatOutputEntry`（含多行与分隔符冲突防护）、`formatWorkflowCommand`（全字符转义）；
2. **`tests/action.test.ts`**：通过内存 `ActionIo` 覆盖日志诊断、多候选路径回退、`.config` 体检、`.config` Diff、三者组合报告、`forum-summary`、默认脱敏、`GITHUB_STEP_SUMMARY`、`GITHUB_OUTPUT`、`output-file`、annotations、`fail-on-error` / `fail-on-config-change` / `min-audit-score` 与各种错误输入；
3. **`tests/bundle.integration.test.ts`**：将编译打包出的 `packages/action/dist/action.cjs` 复制到临时目录（遵循与 `packages/cli` 一致的 `node_modules/.cache` 回退及 Windows 沙盒 `EPERM` 兼容，且测试结束彻底清理），在**没有 `node_modules` 的隔离临时目录**里用 `node` 直接运行它，真实验证 `GITHUB_OUTPUT`、`GITHUB_STEP_SUMMARY` 文件写入与退出码！

验收命令必须全部通过且 0 报错：
- `npm run build`
- `npm run typecheck`
- `npm test`
