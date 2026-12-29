# [开源自荐] wrt-build-doctor：OpenWrt / ImmortalWrt 云编译日志诊断、.config 体检与对比工具（纯前端离线 + GitHub Action + CLI）

> **开源声明**：本项目采用 **MIT 协议全量开源**，零第三方运行时依赖、纯本地运行无数据上报，已在 GitHub 仓库 README（顶部社区徽章 + 底部社区友链）及在线体验页页脚添加 [LINUX DO](https://linux.do/) 友情链接。

LINUX DO 的佬友们好！

每次用 GitHub Actions 云编译 OpenWrt / ImmortalWrt，跑了半天最后翻车，满屏往往全是 `make` 逐层退出的 `Error 2`；想往上找真正第一处报错很费眼神，升版本对比 `.config` 也容易漏掉包冲突或分区超限；发帖求助前还得手工检查日志里有没有夹带自己的路径、邮箱和内网 IP。

为了省点折腾时间，顺手做了这个开源小工具 **wrt-build-doctor**，一套核心引擎打通 **在线网页版 + GitHub Action + 命令行 CLI**。

---

## 🔗 项目地址与在线体验

- **GitHub 仓库（MIT 开源）**：https://github.com/kenxu888/wrt-build-doctor
- **最新发行版**：https://github.com/kenxu888/wrt-build-doctor/releases/tag/v0.1.0
- **在线免安装试用（纯浏览器本地算 · 零上传）**：
  - 日志诊断：https://kenxu888.github.io/wrt-build-doctor/#log
  - `.config` 体检：https://kenxu888.github.io/wrt-build-doctor/#audit
  - `.config` 对比：https://kenxu888.github.io/wrt-build-doctor/#diff

---

## 🖼️ 实机效果预览

> 发帖时直接上传仓库 `docs/assets/` 下的 3 张原图替换下面占位即可：
> - `docs/assets/screenshot-log.png`（日志诊断：自动跳过递归 `Error 2` 噪声，高亮根因行与修复清单）
> - `docs/assets/screenshot-audit.png`（`.config` 体检：健康分、目标平台、包分组搜索与冲突提示）
> - `docs/assets/screenshot-diff.png`（`.config` 对比：平台变化警示、软件包增删/模式切换汇总与分类筛选）

---

## ✨ 核心功能与亮点

- **18 条常见编译日志诊断规则**：自动剥离 ANSI 颜色和 GitHub Actions 时间戳，过滤尾部递归 `make Error 2` 噪声，直指第一处根因（补丁冲突、缺头文件/链接库、SHA256 校验失败、固件分区超限、磁盘满、OOM、内核 API 不兼容、Go/Rust/CMake 失败等），附中英双语修复建议；
- **8 条 `.config` 体检规则 + 双文件 Diff**：刷机前提前发现 `firewall`/`firewall4` 或 `dnsmasq`/`dnsmasq-full` 冲突、三套 TLS 臃肿、小根分区塞进 `dockerd`、开启调试符号、LuCI 缺中文包等问题，并按 9 大分类直观对比新旧 `.config`；
- **一键生成脱敏求助摘要**：内置脱敏器（路径用户名、邮箱、私有 IP、常见凭据格式），支持一键复制脱敏 Markdown 发帖求助；
- **极致轻量零依赖**：整套仓库零第三方运行时依赖，单文件 GitHub Action `action.cjs` 仅约 **77.45 KiB**，纯前端静态产物 Gzip 合计仅约 **37.48 KiB**，带 **428 项单元测试**（Ubuntu Node 20/22 + Windows Node 22 CI 全绿）。

---

## 🚀 快速开始

### 1. 网页端直接试用（3 秒体验）
打开 https://kenxu888.github.io/wrt-build-doctor/#log ，点击「试用示例」即可直接看效果，也支持把编译日志或 `.config` 拖进去分析。全部在浏览器本地计算，不上传任何数据。

### 2. 给现有 GitHub Actions 云编译加一行
在你的云编译 workflow 同一个 job 的 `steps` 末尾加上这一步，编译翻车后直接在 **Job Summary** 看诊断报告并一键展开复制脱敏求助摘要：

```yaml
- name: Diagnose OpenWrt build
  if: ${{ !cancelled() }}
  uses: kenxu888/wrt-build-doctor@v0.1.0
  with:
    log-file: build.log
    allow-missing-log: "true"
    forum-summary: "true"
```

想同时顺便体检 `.config`，在 `with` 里加 `config-file: openwrt/.config` 即可。

### 3. 本地 CLI 命令行
在仓库根目录（Node.js 22.12+ / 20.19+）构建后直接运行：

```sh
npm ci
npm run build
node packages/cli/dist/bin.js diagnose build.log --redact --format forum -o help.md
node packages/cli/dist/bin.js audit .config
node packages/cli/dist/bin.js diff old.config .config --category image,kmod
node packages/cli/dist/bin.js redact build.log --summary -o clean.log
```

> **安全提醒**：自动脱敏虽然会处理常见凭据、邮箱、私有 IP 和路径用户名，但发帖分享前仍建议人工逐行复核，只公开最小报错片段。

---

## 🤝 欢迎共建 & 社区致谢

规则引擎难免覆盖不到所有冷门包和新版工具链报错，欢迎佬友们在评论区贴几行**手动复核过的脱敏报错片段**，或者直接到 GitHub [提一条新规则 Issue](https://github.com/kenxu888/wrt-build-doctor/issues/new?template=new-rule.yml) 一起把规则库越做越全！

感谢 [LINUX DO](https://linux.do/) 社区——**真诚、友善、团结、专业，共建你我引以为荣之社区**！觉得有用的话欢迎去 GitHub 点个 Star 支持一下 ⭐
