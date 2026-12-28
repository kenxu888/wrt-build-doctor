# Session 5 规格说明：`@wrt-build-doctor/web` 纯前端离线在线体验版（GitHub Pages 就绪）

## 1. 背景与目标

本会话为 `wrt-build-doctor` 实现一个**纯浏览器本地运行、零后端上传、零第三方框架依赖**的静态 Web 应用 `apps/web`，供 GitHub Pages / Cloudflare Pages 直接托管，让桌面端和手机端用户（例如从 GitHub README 或技术社区点开链接）免安装即可拖拽或粘贴编译日志与 `.config` 立即体验完整诊断、体检和对比功能。

为避免 Windows 沙盒 `esbuild` 子进程受限问题，构建脚本 `apps/web/scripts/build.mjs` 沿用 `packages/action/scripts/bundle.mjs` 的**纯 Node + TypeScript Compiler API（AST 重写导入）**方式，将 `packages/core/src/*.ts` 与 `apps/web/src/*.ts` 打包为单个浏览器 IIFE 脚本 `apps/web/dist/app.js`，并输出 `apps/web/dist/index.html`、`apps/web/dist/styles.css` 与 `apps/web/dist/.nojekyll`（全部采用相对路径 `./styles.css`、`./app.js`，兼容 GitHub Pages 子路径部署如 `/wrt-build-doctor/`！）。

> **安全与范围约束**：
> - 仅在 `F:\pirten-workspace\wrt-build-doctor` 内部读写文件；
> - 全部示例日志与 `.config` 样例均为**原创合成数据**，禁止引入 GPL 源码；
> - 严禁在源码、测试、内置示例或注释中写入任何形似真实密钥/令牌/凭据的字面串（测脱敏演示请仅使用路径 `/home/builder/openwrt/...`、示例邮箱 `ci@example.invalid`、私有 IP `192.168.10.20`）；
> - 所有渲染进 DOM 的用户输入文本必须经过严格 HTML 转义，防止日志内容引发 XSS！

## 2. 功能与页面设计

### 2.1 全局顶栏与视觉风格
- **品牌头**：`wrt-build-doctor` 标题 + 副标题（OpenWrt / ImmortalWrt 云编译日志诊断 & `.config` 体检对比工具）+ 醒目隐私徽章（「纯浏览器本地运行 · 零上传」/ `100% Client-Side · No Upload`）；
- **全局控制**：
  - 语言切换：`中文` / `EN`（默认 `zh-CN`，记忆到 `localStorage`，切换时实时重绘所有文案与报告语言）；
  - 主题切换：浅色 / 深色（默认读取 `localStorage` 或 `prefers-color-scheme`，使用 CSS 自定义变量实现干净的现代开发者工具质感，兼顾高对比度与移动端自适应）；
- **三大功能页签（Tabs）**：
  1. **日志诊断（Build Log Doctor）**
  2. **`.config` 体检（Config Audit）**
  3. **`.config` 对比（Config Diff）**

### 2.2 Tab 1：编译日志诊断
- **输入方式**：大文本框粘贴 + 文件选择按钮 + 拖拽区（支持 `.log` / `.txt` / 无后缀日志文件，超过安全体积如 15 MB 给友好提示）；
- **内置合成示例快捷按钮（至少 4 个）**：
  1. `补丁冲突 + 递归噪声`（带 GitHub Actions 时间戳、ANSI 颜色码、40 行尾部 `make[2] Error 2`）
  2. `缺少头文件`（带 `/home/builder/...` 路径与示例邮箱，直观展示脱敏效果）
  3. `固件分区超限`（`Image ... is too big` + target 元数据）
  4. `磁盘空间不足`（`No space left on device`）
- **交互选项**：
  - 默认开启「启用脱敏（`redact`）」开关
  - 上下文行数选择（`1` / `3` / `5` / `10`）
- **结果展示**：
  - 概览条：构建状态徽章（失败 / 成功 / 未知）、总行数、命中诊断数、脱敏次数、解析出的 Target / Arch / `-j` 元数据；
  - **首要根因高亮卡**：标题、置信度/行号/命中次数、受影响软件包、原因摘要、可勾选交互式修复建议清单、以及**行号对齐且高亮命中行**的上下文代码视图；
  - 受影响软件包列表 + 其他次要诊断项列表；
  - 快捷操作按钮：
    - **「复制 L 站 / 社区脱敏求助帖」**（`formatReportMarkdown(report, { forForum: true })`）
    - **「复制 GitHub Summary Markdown」**（`formatReportMarkdown(report)`）
    - **「下载 JSON 报告」**
    - 带清晰的「已复制」即时反馈（无 `navigator.clipboard` 时优雅降级）。

### 2.3 Tab 2：`.config` 健康体检
- **输入方式**：粘贴或拖拽 `.config` 文件 + 至少 2 个内置演示样例（「冲突与小分区问题样例」「健康精简样例」）；
- **结果展示**：
  - **健康分进度条与分数卡**（0–100，按分数段着色：≥85 绿 / 60–84 黄 / <60 红）；
  - **目标平台信息徽章**：`target` / `subtarget` / `profile` / `arch` / `libc`；
  - **软件包分组统计卡**（内置总数、LuCI 应用、主题、语言包、kmod、其他、模块 `=m`）+ **可按分组切换并支持关键字筛选的包名清单**；
  - **体检发现列表**（按严重度图标展示错误 / 警告 / 提示、相关 `CONFIG_*` 键徽章、修复建议）；
  - 操作按钮：**「复制 Markdown 体检报告」**、**「下载 JSON」**。

### 2.4 Tab 3：`.config` 双文件对比（Diff）
- **输入方式**：左右双栏（变更前 Before / 变更后 After）各支持粘贴、文件选择、拖拽 + 一键载入「演示升级对比」+ 「交换左右」按钮；
- **过滤控制**：
  - 9 大分类切换筛选芯片（`target` / `image` / `luci` / `kmod` / `package` / `kernel` / `toolchain` / `feed` / `other`，支持全选/清除）；
  - 关键字即时搜索框（按 `key` 或 `packageName` 实时过滤表格）；
  - 「区分未设置与缺失（`includeUnsetToMissing`）」勾选框；
- **结果展示**：
  - 目标平台变化警示条（当 `targetChanged === true`）；
  - 统计数字卡（总数 / 新增 / 移除 / 模式切换 / 值变更）；
  - **软件包变化汇总徽章区**（`packageDelta`: 新增包 / 移除包 / 改为模块 / 改为内置）；
  - 响应式差异表格（清晰展示分类、配置键、变更类型标签、变更前、变更后，支持超出 200 行时“展开全部”按钮防止超大 `.config` 卡顿页面）；
  - 操作按钮：**「复制 Markdown Diff 报告」**。

## 3. 模块架构与可测试设计

请在 `apps/web/src/` 下保持清晰分层（逻辑/渲染与 DOM 事件分离，便于 Node 环境下直接做 Vitest 单元测试）：
- `src/escape.ts`：HTML 转义与安全文本格式化工具；
- `src/i18n.ts`：完整中英双语 UI 文案表；
- `src/samples.ts`：原创合成演示样例库（4 份日志 + 2 份体检配置 + 1 组对比配置，**零真实凭据或假密钥字面串**）；
- `src/render.ts`：纯函数 HTML 视图渲染器（`renderDiagnosisView`, `renderAuditView`, `renderDiffView`，带 XSS 防护、关键字过滤与 `packageDelta` 展示）；
- `src/app.ts`：浏览器端状态管理、Tab 切换、拖拽/文件读取、剪贴板复制与下载、主题/语言持久化及初始化入口 `mountApp(root)`；
- `src/index.ts`：统一导出纯函数模块与 `WEB_APP_NAME`（方便单元测试直接导入，不触发浏览器自动挂载）；
- `src/entry.ts`：极简浏览器启动入口（仅在 `document` 存在时调用 `mountApp`）；
- `src/index.html` 与 `src/styles.css`：语义化 HTML 模板与现代响应式中英文友好样式（支持深浅主题 CSS 变量）；
- `scripts/build.mjs`：纯 Node + TypeScript AST 打包脚本，输出 `apps/web/dist/index.html`、`styles.css`、`app.js`、`.nojekyll`，并严格拒绝任何 `node:` 导入混入浏览器产物；
- `scripts/preview.mjs`：轻量纯 `node:http` 静态文件预览服务（仅监听 `127.0.0.1`，默认端口 `4173`，支持安全路径防穿越）。

## 4. 测试与验收标准

请在 `apps/web/tests/` 编写全面测试：
1. **`tests/render.test.ts`**：测试 `escapeHtml` XSS 防护（验证日志中的 `<script>` / `<img onerror=...>` 全部被转义）、三套视图渲染（中英文、空态、失败/成功、脱敏、分类/关键字过滤、超大 Diff 截断提示、包分组搜索）及全部内置 `samples` 均能被 `@wrt-build-doctor/core` 正确解析并命中预期规则；
2. **`tests/build.test.ts`**：测试 `apps/web/scripts/build.mjs` 生成的 `apps/web/dist/` 产物完整存在（`index.html`、`styles.css`、`app.js`、`.nojekyll`），使用相对资源路径、`app.js` 不含 `node:` 引用、语法合法，并可在 `node:vm` 模拟最小浏览器上下文中加载且导出/执行核心渲染逻辑无报错。

验收命令必须全部通过且 0 报错：
- `npm run build`
- `npm run typecheck`
- `npm test`
