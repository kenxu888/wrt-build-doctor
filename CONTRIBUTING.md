# 参与贡献 · Contributing

## 简体中文

**先分享最小复现。** 用 [新规则表单](./.github/ISSUE_TEMPLATE/new-rule.yml) 描述版本、平台、实际结果和期望诊断。只需第一条有效错误及前后几行，或能触发问题的几项配置。若有误报，请说明哪些相似输入应当通过。

### 本地开发

用 Git、npm 和 Node.js 22.12+（22.x）或 20.19+（20.x）。在仓库根目录运行 `npm ci`，然后运行下方的验收命令。Web 预览用 `npm run preview -w @wrt-build-doctor/web`。

### 新增规则

1. **日志诊断** — 在 [rules.ts](./packages/core/src/rules.ts) 的 `builtInRules` 中添加唯一、稳定的短横线 ID、分类、置信度、匹配条件和中英文标题、原因与修复建议。优先匹配具体错误，必要时用有限的上下文区分场景。到 [rules.test.ts](./packages/core/tests/rules.test.ts) 覆盖命中和误报反例。
2. **配置体检** — 在 [config-audit.ts](./packages/core/src/config-audit.ts) 的 `auditDotConfig` 中调用 `add`，提供 ID、严重度、关联键和双语文案。在 [config-audit.test.ts](./packages/core/tests/config-audit.test.ts) 验证临界值、`y` 与 `m` 的区别、关联键和分数。
3. 同步 [中文](./README.md) 和 [英文](./README.en.md) 规则表。更新 [发布校验](./apps/web/tests/release-assets.test.ts) 中的预期数量和体检样例，确认能触发全部规则。修改 Core 或 Action 后，随 PR 提交构建生成的 `packages/action/dist/action.cjs`，切勿手改产物。

### 隐私与许可

贡献按 [MIT](./LICENSE) 授权。遵守零 GPL 原则，不引入 GPL、AGPL 或 LGPL 源码、补丁或测试素材。自行编写最小样例。用 `redact` 在本地脱敏后，仍须逐行复查，删去凭据、身份信息、内部路径和私有地址。文档、截图、日志、测试与 PR 中都禁止真实或仿真的凭据。

## English

**Start with a minimal reproduction.** Use the [rule form](./.github/ISSUE_TEMPLATE/new-rule.yml) to describe the version, platform, actual result and expected diagnosis. Include the first useful error with a few surrounding lines or a minimal configuration. A similar case that should pass helps prevent false positives.

### Local setup

Use Git, npm and Node.js 22.12+ on 22.x or 20.19+ on 20.x. Run `npm ci` at the repository root, then the checks below. Preview the site with `npm run preview -w @wrt-build-doctor/web`.

### Adding a rule

1. **Build logs** — Extend `builtInRules` in [rules.ts](./packages/core/src/rules.ts) with a stable, unique kebab-case ID, category, confidence, matcher and bilingual titles, explanations and fixes. Match a specific error and use a bounded context window when necessary. Cover both a match and a near miss in [rules.test.ts](./packages/core/tests/rules.test.ts).
2. **Configuration audits** — Call `add` inside `auditDotConfig` in [config-audit.ts](./packages/core/src/config-audit.ts) with an ID, severity, related keys and both translations. Test boundary values, `y` versus `m`, keys and scores in [config-audit.test.ts](./packages/core/tests/config-audit.test.ts).
3. Update the [Chinese](./README.md) and [English](./README.en.md) tables. Adjust the expected counts and audit fixture in the [release checks](./apps/web/tests/release-assets.test.ts) so every rule is covered. After Core or Action changes, include the rebuilt `packages/action/dist/action.cjs` in the PR. Never edit the bundle by hand.

### Privacy and licensing

Contributions are licensed under [MIT](./LICENSE). Keep GPL, AGPL and LGPL code, patches and fixtures out of this repository. Write original examples. Review every line after `redact` and remove credentials, personal details, internal paths and private addresses. Real or realistic credentials are prohibited in docs, screenshots, logs, tests and PRs.

## 提交 PR 前 · Before opening a PR

```sh
npm run build
npm run typecheck
npm test
npm run check:bundle
```

提 PR 前可单独运行 `npm run check:bundle`。它会重新构建 Core 和 Action，再用 `git diff --exit-code packages/action/dist/action.cjs` 比较新产物与 Git 暂存区。如有差异，请审查变更，将更新后的产物一并暂存，再次运行检查。请在 PR 中附上验证结果和已知局限。

You can run `npm run check:bundle` on its own before opening a PR. It rebuilds Core and the Action, then runs `git diff --exit-code packages/action/dist/action.cjs` to compare the generated bundle with the Git index. If they differ, review and stage the updated bundle, then rerun the check. Include your verification results and any known limitations in the PR.
