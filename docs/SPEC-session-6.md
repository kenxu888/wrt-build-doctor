# Session 6 规格说明：开源发布收官（UI 窄屏微调、CI/CD、中英双语 README、贡献模板与社区发帖草稿）

## 1. 背景与目标

`wrt-build-doctor` 的核心引擎（`@wrt-build-doctor/core`）、命令行（`@wrt-build-doctor/cli`）、独立 GitHub Action（`@wrt-build-doctor/action` + `action.yml`）与纯前端离线体验页（`@wrt-build-doctor/web`）均已实现并通过 413 项测试。

本会话（Session 6）负责将整个仓库打磨到 **可直接 `git push` 发 GitHub 开源、自动部署 GitHub Pages 并分享到技术社区（如 LINUX DO）** 的完整发布状态。

> **安全与范围约束**：
> - 仅在 `F:\pirten-workspace\wrt-build-doctor` 内部读写文件；
> - 不修改 `packages/core`、`packages/cli`、`packages/action` 的既有业务逻辑（可调整根 `package.json` 校验脚本、`apps/web/src/styles.css` 样式以及新增文档/CI/测试）；
> - 严禁在任何文档、模板、工作流、注释或测试中写入形似真实密钥/令牌/凭据的字面串。

## 2. 交付内容

### 2.1 `apps/web/src/styles.css` 窄屏 Diff 表格视觉微调（并重编 `apps/web/dist/`）
针对实机验收在 ~778px 宽度发现的两个细节做定向优化：
1. Diff 表格中「变更类型」列的徽章（尤其是英文 `Value changed` / `Mode changed`）保持 `white-space: nowrap`，并与相邻 `Before` / `After` 列之间保持清晰水平留白，不再贴边挤压；
2. 配置键（`CONFIG_TARGET_ROOTFS_PARTSIZE` 等）在可横向滚动的 `.scroll` 表格内优先保持完整不中途劈字（结合 `min-width` 与合理列宽分配，在宽/窄屏均整洁易读，且页面外层依然零横向溢出）。

### 2.2 GitHub Actions 自动化工作流与仓库协作文件
1. **`.github/workflows/ci.yml`**：
   - 触发条件：`push`（`main`）与 `pull_request`；
   - `permissions`: `contents: read`（最小权限原则）；
   - 运行 Node 20 与 Node 22 矩阵（Ubuntu 上跑完整 `npm ci` → `npm run build` → `npm run typecheck` → `npm test`，并额外校验 `git diff --exit-code packages/action/dist/action.cjs` 确保提交的单文件 Action 产物与源码完全一致；另加一组 `windows-latest` + Node 22 验证跨平台兼容）；
2. **`.github/workflows/pages.yml`**：
   - 触发条件：`push` 到 `main` 与 `workflow_dispatch`；
   - 正确配置 `permissions`（`contents: read`、`pages: write`、`id-token: write`）与 `concurrency`；
   - 构建 `apps/web/dist` 并使用 `actions/configure-pages@v5`、`actions/upload-pages-artifact@v3`、`actions/deploy-pages@v4` 自动发布到 GitHub Pages；
3. **`.github/ISSUE_TEMPLATE/new-rule.yml`**：
   - 结构化 GitHub Issue 表单，方便社区用户提交脱敏后的 OpenWrt/ImmortalWrt 编译报错日志，一起扩充规则库（包含醒目的脱敏提醒）；
4. **`CONTRIBUTING.md`**：
   - 中英双语简洁贡献指南：本地环境要求、如何新增一条诊断规则或 `.config` 体检规则、必须遵守的 MIT 协议与脱敏/零 GPL 原则、以及提 PR 前的验收命令。

### 2.3 中英双语高颜值 README 与 L 站发帖草稿
1. **`README.md`（简体中文主文档）**：
   - 顶部语言切换链接（`简体中文 | [English](./README.en.md)`）、MIT / Zero Runtime Dependencies / Tests 信息与项目一句话定位；
   - 核心特性一览（4 端一体：Core / CLI / GitHub Action / 纯前端零上传 Web）；
   - **快速上手 — 3 种用法**：
     1. 在线体验（GitHub Pages 占位链接 + 本地 `npm run preview -w @wrt-build-doctor/web` 预览命令，支持 `#log` / `#audit` / `#diff` 直达）；
     2. **GitHub Actions 一行接入**（完整的 OpenWrt 云编译 workflow 接入 YAML 示例，展示 `allow-missing-log`、`forum-summary`、`.config` 体检与 Diff，以及所有核心 inputs/outputs 速查表）；
     3. **CLI 命令行用法**（`diagnose`、`diff`、`audit`、`redact` 的真实用法示例与退出码说明 `0/1/2`）；
   - **内置规则总览**（完整列出全部 18 条编译日志规则 ID 与说明 + 8 条 `.config` 体检规则 ID 与说明，与 `packages/core` 源码保持 100% 一致）；
   - **隐私与安全边界说明**（纯本地执行、无数据上报、脱敏能力边界、MIT 开源协议）。
2. **`README.en.md`（完整英文版）**：与 `README.md` 结构、命令、规则 ID 与能力保持严格同步。
3. **`docs/LINUX-DO-POST.md`**：
   - 一份真诚、精炼、干货满满、适合直接发布到 **LINUX DO（L 站）** 的开源分享帖草稿（用 `<your-username>` 占位 GitHub 用户名方便用户一键替换）：包含痛点切入、在线免安装体验引导、GitHub Actions 一键接入片段、CLI 演示、以及欢迎佬友丢脱敏报错日志共建规则库的互动结尾。

### 2.4 发布资产一致性自动测试
请在 `apps/web/tests/release-assets.test.ts` 新增自动校验测试，防止文档、工作流和代码漂移：
- 校验 `README.md` 和 `README.en.md` 中覆盖了 `builtInRules` 的全部 **18 个规则 ID** 以及全部 **8 个 `.config` 体检规则 ID**（直接从 `@wrt-build-doctor/core` 读取并比对，确保文档与代码 100% 同步！）；
- 校验 `.github/workflows/ci.yml`、`.github/workflows/pages.yml`、`.github/ISSUE_TEMPLATE/new-rule.yml`、`CONTRIBUTING.md`、`docs/LINUX-DO-POST.md`、`LICENSE`、`action.yml` 均存在、非空且包含关键配置字段（如 `action.cjs` 漂移检查、`deploy-pages`、`apps/web/dist`）；
- 校验 `apps/web/dist/styles.css` 与 `apps/web/src/styles.css` 同步且包含窄屏表格防挤占规则。

## 3. 验收标准
按顺序运行以下全部命令且 0 报错：
- `npm run build`
- `npm run typecheck`
- `npm test`
