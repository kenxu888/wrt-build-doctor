简体中文 | [English](./README.en.md)

# wrt-build-doctor

[![MIT](https://img.shields.io/badge/license-MIT-176647)](./LICENSE)
[![Zero Runtime Dependencies](https://img.shields.io/badge/Zero_Runtime_Dependencies-2256cf)](./packages/core/package.json)
[![Tests](https://img.shields.io/badge/Tests-Node_20_%2F_22-46566f)](./.github/workflows/ci.yml)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-0f172a.svg)](https://linux.do)

从 OpenWrt / ImmortalWrt 编译日志中定位可能的失败原因，在刷机前体检和对比 `.config`，在求助前生成脱敏摘要。

**[诊断日志](https://kenxu888.github.io/wrt-build-doctor/#log) · [体检配置](https://kenxu888.github.io/wrt-build-doctor/#audit) · [对比配置](https://kenxu888.github.io/wrt-build-doctor/#diff)**

看到最后一行 `make: *** ... Error 2` 时，先看它前面的证据。比如，`No space left on device` 提示检查构建机的磁盘与 inode，`image is too big` 则提示核对设备的分区上限。两种情况都可能在打包时出现，排查方向完全不同。

| 入口 | 适合做什么 |
| --- | --- |
| [Web](./apps/web) | 在浏览器里粘贴或拖入文件，本地分析、切换中英文、复制 Markdown 或下载 JSON，零上传。 |
| [GitHub Action](./action.yml) | 在云编译后将诊断、体检和 Diff 放入 Job Summary，按需设置失败条件。 |
| [CLI](./packages/cli) | 处理本地文件或管道输入，用退出码做自动化检查。 |
| [Core](./packages/core) | 在 TypeScript 项目里复用 `diagnoseBuildLog`、`auditDotConfig`、`diffDotConfigs` 和 `redactLog`。 |

四个入口共用同一套规则，无第三方运行时依赖。

## 效果预览

### 1. 编译日志诊断（自动跳过递归 `Error 2` 噪声，定位首处根因）

![编译日志诊断效果](./docs/assets/screenshot-log.png)

### 2. `.config` 健康体检（健康分、平台摘要、包分组搜索与冲突检查）

![.config 健康体检效果](./docs/assets/screenshot-audit.png)

### 3. `.config` 双文件对比（平台变化警示、软件包变化汇总与分类筛选）

![.config 双文件对比效果](./docs/assets/screenshot-diff.png)

## 快速上手

### 1. 在线体验或离线预览

打开上方 GitHub Pages 链接，先点内置样例。用 `#log` 查看命中行、失败包和修复建议，用 `#audit` 查看健康分，用 `#diff` 比较改动。例如 `y` 变为 `m` 表示由内置改为模块。搜索只影响屏幕上的行，分类筛选也会影响导出。

如果你 Fork 本仓库并希望自建托管页，在 **Settings → Pages → Build and deployment** 选择 **GitHub Actions**。[Pages 工作流](./.github/workflows/pages.yml) 随 `main` 推送运行，也支持手动部署。

本地使用 Node.js 22.12+（22.x）或 20.19+（20.x），在仓库根目录执行以下命令。

```sh
npm ci
npm run build
npm run preview -w @wrt-build-doctor/web
```

访问 [本地预览](http://127.0.0.1:4173/#log)。也可以直接打开构建后的 `apps/web/dist/index.html` 离线使用。单个文件上限为 15 MiB。

### 2. GitHub Actions 一行接入

已有云编译任务可直接在编译步骤后加 `uses: kenxu888/wrt-build-doctor@v0.1.0`，用 `with` 指定输入。Action 已打包，无需在固件任务里安装 npm 依赖。生产环境建议固定到发行标签或审核过的提交。

以下完整示例假设你的仓库根目录有一份适用于 OpenWrt 24.10 的 `firmware.config`。保存为 `.github/workflows/firmware.yml` 并手动触发。它比较原始配置和 `make defconfig` 展开后的结果，构建日志只写到文件。即使编译失败，只要配置已生成且任务未取消，诊断步骤仍会运行，原有失败状态会保留。

```yaml
name: Build OpenWrt
on: workflow_dispatch
permissions:
  contents: read

jobs:
  firmware:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: actions/checkout@v6
        with:
          repository: openwrt/openwrt
          ref: openwrt-24.10
          path: openwrt
          persist-credentials: false
      - name: Install build tools
        run: |
          sudo apt-get update
          sudo apt-get install -y build-essential clang flex bison g++ gawk \
            gcc-multilib g++-multilib gettext git libelf-dev libncurses-dev \
            libssl-dev python3-setuptools rsync swig unzip zlib1g-dev file wget
      - name: Prepare configuration
        working-directory: openwrt
        run: |
          ./scripts/feeds update -a
          ./scripts/feeds install -a
          cp ../firmware.config .config
          make defconfig
      - name: Build firmware
        working-directory: openwrt
        run: make -j2 V=s > ../build.log 2>&1
      - name: Diagnose, audit and compare
        id: doctor
        if: ${{ !cancelled() && hashFiles('openwrt/.config') != '' }}
        uses: kenxu888/wrt-build-doctor@v0.1.0
        with:
          log-file: build.log
          allow-missing-log: "true"
          forum-summary: "true"
          config-file: openwrt/.config
          before-config: firmware.config
          after-config: openwrt/.config
          diff-categories: target,image,luci,kmod,package
          output-file: reports/doctor.md
```

展开 **Job Summary** 中的求助摘要即可复制。`reports/doctor.md` 只保存在运行器上。请先复核内容，再决定是否留存或分享。下游步骤可通过 `steps.doctor.outputs.audit_score` 等字段读取结果。

#### Action 输入

至少指定 `log-file`、`config-file` 或成对的 `before-config` 与 `after-config`，三种检查可组合。表中「—」表示未设置。`allow-missing-log` 只允许缺少日志，指定的配置文件必须存在。

| Input | 默认值 | 用途 |
| --- | --- | --- |
| `log-file` | — | 日志候选路径，用逗号或换行分隔，读取首个存在的文件。 |
| `allow-missing-log` | `false` | 找不到任何候选日志时跳过诊断，继续检查配置。 |
| `config-file` | — | 要体检的 `.config` 文件。 |
| `before-config` | — | Diff 基准文件，须与 `after-config` 一起提供。 |
| `after-config` | — | Diff 新文件，须与 `before-config` 一起提供。 |
| `locale` | `zh-CN` | 报告语言，支持 `zh-CN` 和 `en-US`。 |
| `redact` | `true` | 对日志和配置报告脱敏。 |
| `context-lines` | `3` | 命中行前后各保留的行数，最少 0 行。 |
| `max-matches` | — | 最多保留的诊断项数，至少 1，省略时不限。 |
| `include-context` | `true` | 在报告和求助摘要中附上日志片段。 |
| `forum-summary` | `true` | 有日志时生成可折叠的求助摘要，始终脱敏。 |
| `diff-categories` | — | 逗号分隔的分类，默认比较全部，取值见 CLI。 |
| `diff-max-items` | `50` | 显示的变更行数上限，可为 0，不影响变更判定。 |
| `write-summary` | `true` | 追加到 Job Summary，按 900 KiB 上限截断。 |
| `annotate` | `true` | 在工作流中标注诊断结果、体检问题与配置变更。 |
| `output-file` | — | 保存完整 Markdown 报告的路径，自动创建父目录。 |
| `fail-on-error` | `false` | 日志状态为 `failed` 时使步骤失败。 |
| `fail-on-config-change` | `false` | 所选分类有变更时使步骤失败。 |
| `min-audit-score` | — | 分数低于阈值时失败，范围 0–100，省略时不限。 |

#### Action 输出

输出均为字符串。触发分数或变更等失败条件时，Action 会先写出报告和输出，再以退出码 `1` 结束。

| Output | 返回值 |
| --- | --- |
| `status` | 日志状态为 `failed`、`succeeded`、`unknown`，无日志时为 `skipped`。 |
| `primary_rule_id` | 首要规则 ID，无命中时为空。 |
| `primary_title` | 首要诊断的本地化标题，无命中时为空。 |
| `failed_packages` | 失败软件包路径去重后的 JSON 数组。 |
| `audit_score` | 体检得分 0–100，未体检时为空。 |
| `config_has_changes` | 所选分类有无变更，值为 `true` 或 `false`，未对比时为空。 |
| `report_markdown` | 合并后的完整 Markdown 报告，不受作业摘要长度限制。 |
| `forum_markdown` | 脱敏后的求助摘要，关闭摘要或无日志时为空。 |
| `output_file` | 传入的 `output-file` 路径，未指定时为空。 |

### 3. CLI 命令行

完成第 1 节的安装和构建后，直接用 Node.js 调用 `wrt-build-doctor` 的入口文件，无需全局安装。下例沿用工作流中的文件名，请按实际路径调整。

```sh
node packages/cli/dist/bin.js diagnose build.log --redact --context 2 --format forum -o help.md
node packages/cli/dist/bin.js diff firmware.config openwrt/.config --category target,image --fail-on-change
node packages/cli/dist/bin.js audit openwrt/.config --min-score 80 --format json --pretty
node packages/cli/dist/bin.js redact build.log --summary -o clean.log
```

没有日志时，可用一行输入试跑。预期首要诊断是「构建磁盘空间不足」。

**Linux / macOS**

```sh
printf '%s\n' 'No space left on device' | node packages/cli/dist/bin.js diagnose - --redact
```

**Windows PowerShell**

```powershell
'No space left on device' | node packages/cli/dist/bin.js diagnose - --redact
```

| 命令 | 参数与行为 |
| --- | --- |
| 全局 | `-h` / `--help`、`-v` / `--version`、`--locale zh-CN`（默认）或 `--locale en-US`、`--no-color`。在子命令后加 `--help` 可查该命令的选项。 |
| 四个命令 | `-o` / `--output` 写入文件，标准输出留空。除 `diff` 需要两个文件路径外，都可用 `-` 读取标准输入，使用管道时可省略文件名。 |
| 三种报告 | `-f` / `--format` 支持 `text`（默认）、`markdown`、`json`。`--pretty` 以两个空格缩进 JSON。 |
| `diagnose` / `diag` | `-r` / `--redact` 在诊断前脱敏。`-c` / `--context` 默认前后各 3 行，可为 0。`--max-matches` 至少为 1。额外支持 `--format forum`，`--no-context` 隐藏 Markdown 或求助摘要的日志片段。`--fail-on-error` 检查构建失败。 |
| `diff` / `diff-config` | `--category` 可重复或用逗号分隔。`--include-unset` 区分显式禁用与缺失。`--max-items` 限制文本和 Markdown 明细行数，可为 0，JSON 和 `--fail-on-change` 仍依据筛选后的全部变更。 |
| `audit` / `audit-config` | `--min-score` 接受 0–100 的整数，等于阈值即通过。 |
| `redact` | `--summary` 将脱敏统计写到标准错误。`--keep-emails`、`--keep-private-ips` 分别保留邮箱、私有 IP，分享前请谨慎使用。 |

Diff 分类可选 `target`、`luci`、`kmod`、`package`、`kernel`、`toolchain`、`image`、`feed`、`other`。例如 `CONFIG_TARGET_ROOTFS_PARTSIZE` 属于 `image`。

**CLI 退出码** — `0` 表示执行完成且未触发失败条件，`1` 表示参数、读写或执行错误，`2` 表示触发了 `--fail-on-error`、`--fail-on-change` 或 `--min-score`。默认情况下，发现问题仍会正常输出报告并返回 `0`。

## 内置规则

### 18 条编译日志规则

按严重度、置信度、行号排序。没有命中具体错误但检测到失败时，使用 `unknown-error` 兜底，它不计入下表。日志证据不足时状态可能是 `unknown`。

| ID | 诊断线索 |
| --- | --- |
| `disk-space-exhausted` | 构建分区容量或 inode 耗尽，检查 `df -h .` 和 `df -i .`。 |
| `oom-killed` | 内存分配失败，或编译器、链接器疑似因内存不足被终止。 |
| `patch-hunk-failed` | 补丁无法应用，核对源码版本、顺序和 `.rej` 文件。 |
| `hash-mismatch` | 下载文件与预期摘要不符，核对缓存、镜像与可信上游。 |
| `download-network-error` | 下载遇到 DNS 解析失败、连接超时、404 或其他网络错误。 |
| `git-clone-failed` | Git 拉取失败，检查仓库路径、分支、连接和读取权限。 |
| `missing-header-file` | 找不到 C/C++ 头文件，检查依赖和头文件搜索路径。 |
| `missing-shared-lib-or-pkg` | 缺少链接库、运行时共享库或 pkg-config 依赖。 |
| `undefined-reference` | 链接器无法解析符号，核对导出符号、库版本和链接顺序。 |
| `kernel-api-incompatible` | 内核或模块引用的函数声明、参数或结构体字段与当前内核不符。 |
| `go-toolchain-version` | Go 版本不满足模块要求，或模块代理下载失败。 |
| `rust-toolchain-error` | Rust 编译、Cargo 构建脚本或 crate 工具链版本出错。 |
| `cmake-config-failed` | CMake 配置出错或找不到必需组件。 |
| `python-or-host-tool-missing` | 宿主机缺少 Python 模块、命令或其他构建前置依赖。 |
| `file-collision-or-overwrite` | 多个软件包试图安装同一路径，检查冲突文件的提供者。 |
| `rootfs-image-too-big` | 固件或根文件系统镜像超过设备分区上限，核对设备布局。 |
| `feed-or-makefile-syntax` | Makefile 缩进异常、目标不存在或 feed 中缺包。 |
| `permission-denied` | 构建用户权限不足，或脚本拒绝以 root 运行。 |

### 8 条 `.config` 体检规则

从 100 分起算，每条 `error` 扣 20 分，`warning` 扣 10 分，`info` 不扣分，最低 0 分。下表的「内置」指 `y`，模块 `m` 单独统计。分数用于提示风险，无法保证镜像可启动。

| ID | 级别 | 触发条件 |
| --- | --- | --- |
| `missing-target-definition` | `error` | 未能从目标板字段或平台选择项推断目标平台。 |
| `duplicate-config-keys` | `warning` | 同一键定义多次，最后一次有效。 |
| `firewall-coexistence-conflict` | `warning` | 同时内置 `firewall` 与 `firewall4`，或 `dnsmasq` 与 `dnsmasq-full`。 |
| `ssl-library-bloat` | `info` | 同时内置 OpenSSL、wolfSSL 和 Mbed TLS 三套库。 |
| `luci-missing-i18n-zh` | `info` | 检测到简体中文需求且内置至少 2 个 LuCI 应用，部分应用未内置对应的中文包。 |
| `small-rootfs-with-heavy-packages` | `warning` | 根分区大小大于 0 且不超过 32 MB，同时内置至少 40 个包，或在该大小范围内内置了 `dockerd`、`samba4-server`、`python3` 中的任一个。 |
| `debug-symbols-enabled` | `warning` | 启用了 `CONFIG_DEBUG` 或 `CONFIG_NO_STRIP`。 |
| `excessive-luci-apps` | `info` | 内置了至少 20 个 LuCI 应用。 |

## 隐私、贡献与许可

- Web 在浏览器内计算，仅在本地存储语言和主题偏好。Core 和 CLI 在本机运行，Action 在作业运行器内执行。工具不上传输入或发送遥测。GitHub 会按工作流设置保存作业摘要、注释和日志。
- Web 日志和 Action 报告默认脱敏，CLI 普通诊断需显式加 `--redact`。求助摘要始终执行脱敏。Web 和 CLI 的配置对比可能包含原始值。
- 脱敏能识别常见凭据格式、邮箱、私有 IP 和部分用户名，仍可能漏掉自定义字段、内网地址和路径。分享前请逐行检查，必要时隐藏上下文，只公开最小片段。

欢迎通过[新规则表单](./.github/ISSUE_TEMPLATE/new-rule.yml)补充漏报或误报。开发流程见[贡献指南](./CONTRIBUTING.md)。项目采用 [MIT 许可](./LICENSE)。

## 社区与友情链接

- [LINUX DO](https://linux.do) — 真诚、友善、团结、专业，共建你我引以为荣之社区（欢迎来 L 站交流 OpenWrt / ImmortalWrt 云编译排错与调优经验）

> 本项目认可并支持 [LINUX DO](https://linux.do/) 社区的开源分享精神，感谢社区为开发者提供技术交流与开源项目展示平台。
