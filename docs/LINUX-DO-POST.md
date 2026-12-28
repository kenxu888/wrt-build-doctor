# [开源] 编 OpenWrt 又只剩一行 Error 2？我做了个能离线看日志、查 .config 的小工具

LINUX DO 的佬友们好。云编译跑了几个小时，最后一屏全是 `make` 逐层退出的 `Error 2`。往上翻，几十个包的输出又穿插在一起。想发帖问问，复制之前还得检查里面有没有自己的路径和账号。

我把这几步做成了 **wrt-build-doctor**，支持 OpenWrt 和 ImmortalWrt，MIT 开源。

整个工具**零第三方运行时依赖**。这版 GitHub Action 打包成了约 **77 KiB** 的单文件，云编译时不用再装 npm 包。体验页是纯前端，HTML、CSS 和 JavaScript 分别用 Gzip 压缩后合计约 **37 KiB**。

**[在线试用](https://<your-username>.github.io/wrt-build-doctor/#log) · [GitHub 仓库](https://github.com/<your-username>/wrt-build-doctor)**

## 先拿两行日志试试

打开网页，不用安装，下面两行分开粘进去试一次。

```text
No space left on device
image is too big
```

第一条会提醒你在构建目录查 `df -h .` 和 `df -i .`。第二条要看设备分区上限和选进固件的包。都是空间不够，一个要查构建机，一个要查路由器。

现在有 18 条编译日志规则，命中后能看到行号、上下文和建议。还有两个我觉得在升级固件时很实用的入口。

- [配置体检](https://<your-username>.github.io/wrt-build-doctor/#audit) 有 8 条检查。比如只给根分区留了 32 MB，却又选了内置 `dockerd`，会提醒你核对容量。
- [配置对比](https://<your-username>.github.io/wrt-build-doctor/#diff) 里点「演示升级对比」，能看到哪些包从 `y` 变成了 `m`，以及根分区大小改了多少。

网页在浏览器里本地分析，日志和配置不会上传。也可以把构建后的 `apps/web/dist` 整个目录带走，离线打开。

## 给云编译加一步

如果编译步骤在仓库根目录留下了 `build.log`，把下面这一步放在同一个 job 的 `steps` 末尾。按实际情况改日志路径。

```yaml
- name: Diagnose OpenWrt build
  if: ${{ !cancelled() }}
  uses: <your-username>/wrt-build-doctor@main
  with:
    log-file: build.log
    allow-missing-log: "true"
    forum-summary: "true"
```

即使编译失败也能看 Job Summary，缺日志就跳过。想一起检查配置，可以在 `with` 里加 `config-file: openwrt/.config`，前提是文件确实存在。

## 本地跑也行

在工具仓库根目录用 Node.js 22.12+ 构建，把文件名换成自己的路径。

```sh
npm ci
npm run build
node packages/cli/dist/bin.js diagnose build.log --redact --format forum -o help.md
node packages/cli/dist/bin.js audit .config
node packages/cli/dist/bin.js diff old.config .config --category image,kmod
node packages/cli/dist/bin.js redact build.log --summary -o clean.log
```

求助摘要会做脱敏，仍请逐行复查，尤其是自定义字段、内网地址和私有路径。不要发完整日志、整份配置或源码。

## 想请佬友们帮忙补几个漏网的报错

规则靠日志线索判断，遇到新工具链、冷门包，难免漏报或猜错。欢迎在评论里贴几行**手动复核过的脱敏报错**，或者[提一条新规则](https://github.com/<your-username>/wrt-build-doctor/issues/new?template=new-rule.yml)。带上分支、目标平台、第一条有用的报错和最后怎么修好的就够了。相似但不该命中的例子也很有用。

你最近一次编译失败，真正有用的那行提示藏在哪里？
