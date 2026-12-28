import type { DiagnosticCategory, DiagnosticRule } from "./types.js";

type Advice = [title: string, summary: string, ...suggestions: string[]];

function rule(
  id: string, category: DiagnosticCategory, confidence: number,
  match: DiagnosticRule["match"], zh: Advice, en: Advice
): DiagnosticRule {
  const message = ([title, summary, ...suggestions]: Advice) => ({ title, summary, suggestions });
  return {
    id, category, severity: "error", confidence, match,
    messages: { "zh-CN": message(zh), "en-US": message(en) }
  };
}

const gitFailure = /fatal:\s*(?:unable to access|repository .+not found|could not read from remote repository)/i;
const goFailure = /requires go\s*>=|go\.mod file indicates|go:.*proxy\.golang\.org/i;
const downloadFailure = /curl:\s*\((?:6|7|18|22|28|35|56)\)|\b(?:ERROR|HTTP(?:\/[\d.]+)?)\s+404\b|failed to connect|could not resolve host|connection timed out|temporary failure in name resolution/i;
const kernelError = /\berror:.*(?:implicit declaration of function|has no member named|too many arguments to function)/i;
const kernelContext = /build_dir\/target-[^/\s]+\/linux-|\/linux-\d+\.\d+\/|\b(?:CC|LD)\s+\[M\]|\bkmod-|package\/kernel\/|\/include\/linux\//i;

export const builtInRules: readonly DiagnosticRule[] = [
  rule("disk-space-exhausted", "disk", 1, /no space left on device/i, [
    "构建磁盘空间不足", "写入构建产物时，工作分区的可用空间或 inode 已耗尽。",
    "在构建目录执行 df -h . 和 df -i .，检查空间和 inode。",
    "清理过期的构建缓存或扩大工作分区，再重试失败步骤。"
  ], [
    "Build disk is full", "The filesystem ran out of free space or inodes while writing build artifacts.",
    "Run df -h . and df -i . in the build directory.",
    "Remove stale build caches or enlarge the workspace, then retry the failed step."
  ]),
  rule("oom-killed", "memory", 0.99,
    /killed signal terminated program (?:cc1(?:plus)?|lto1)|(?:ld|linker) terminated (?:with|by) signal 9|cannot allocate memory|out of memory: killed process/i, [
      "编译器或链接器可能因内存不足被终止", "内存分配失败或进程收到信号 9，高并发构建可能超过运行环境的内存限制。",
      "检查运行环境的内存上限和内核 OOM 日志。",
      "改用 make -j1 V=s 重试，必要时增加内存或交换空间。"
    ], [
      "Possible out-of-memory termination", "Allocation failed or a process received signal 9. Parallel jobs may exceed the runner's memory limit.",
      "Check the runner's memory limit and kernel OOM events.",
      "Retry with make -j1 V=s and increase RAM or swap if needed."
    ]),
  rule("patch-hunk-failed", "patch", 0.99,
    /hunk #\d+ failed at|patch\b.*does not apply|quilt\b.*\bfailed|patch failed:|failed to apply patch/i, [
      "补丁应用失败", "补丁中的上下文与当前源码不一致，可能是版本变化或补丁顺序冲突。",
      "核对源码版本、补丁序号和失败位置附近的 .rej 文件。",
      "在对应版本上刷新补丁，清理该包后单独执行 prepare 验证。"
    ], [
      "Patch failed to apply", "The source context no longer matches the patch, often after a version or patch order change.",
      "Check the source revision, patch order and the rejected hunks in .rej files.",
      "Refresh the patch on the intended revision and rerun the package's prepare target from a clean tree."
    ]),
  rule("hash-mismatch", "hash", 0.99,
    /(?:hash|checksum|sha256(?:sum)?|md5(?:sum)?)\b.*(?:does not match|mismatch|did not match|failed|wrong checksum)|(?:wrong|invalid|bad) (?:hash|checksum)|\bhash\b.*\bexpected\b.*\bgot\b/i, [
      "下载文件校验失败", "下载内容与包定义中的校验值不同，可能是缓存损坏、镜像异常或上游文件变化。",
      "移除 dl 中对应的缓存文件，从可信上游重新下载并核对摘要。",
      "核实版本和来源后再更新 PKG_HASH，保留完整性检查。"
    ], [
      "Source checksum mismatch", "The archive differs from the expected digest. A stale cache, a mirror error or an upstream change can cause this.",
      "Remove the affected file from dl and verify a fresh download against a trusted upstream digest.",
      "Only update PKG_HASH after confirming the source and version. Keep verification enabled."
    ]),
  rule("download-network-error", "network", 0.92,
    ({ line: { clean } }) => downloadFailure.test(clean) && !gitFailure.test(clean) && !goFailure.test(clean), [
      "源码下载失败", "构建机无法解析或连接下载站点，或请求的文件已不存在。",
      "从构建机检查域名解析、代理设置和文件 URL 的 HTTP 状态。",
      "确认镜像包含指定版本后，单独重试 make download V=s。"
    ], [
      "Source download failed", "The runner could not resolve or reach the host, or the archive URL is unavailable.",
      "Check DNS, proxy settings and the archive's HTTP status from the runner.",
      "Verify that the mirror carries the pinned version and retry make download V=s."
    ]),
  rule("git-clone-failed", "network", 0.97, gitFailure, [
    "Git 仓库拉取失败", "仓库地址无效、访问权限不足或构建机无法连接远端。",
    "检查 feeds.conf 或包定义中的仓库地址和分支。",
    "在同一构建环境用 git ls-remote 验证只读访问权限和网络连通性。"
  ], [
    "Git repository fetch failed", "The remote may be unreachable, incorrectly named or inaccessible to the runner.",
    "Check the repository URL and branch in feeds.conf or the package definition.",
    "Run git ls-remote in the build environment to verify connectivity and read access."
  ]),
  rule("missing-header-file", "dependency", 0.99,
    /fatal error:\s*.+\.(?:h|hpp|hxx|hh)(?:[>'"])?\s*:\s*no such file or directory/i, [
      "缺少 C/C++ 头文件", "编译器在当前头文件搜索路径中找不到所需文件。",
      "查明提供该头文件的包，并核对 DEPENDS 或 PKG_BUILD_DEPENDS。",
      "检查 staging_dir 中的头文件和编译命令的 -I 参数，再单独重编该包。"
    ], [
      "Missing C/C++ header", "The compiler could not find a required header on its include path.",
      "Identify the provider and check DEPENDS or PKG_BUILD_DEPENDS.",
      "Verify the header in staging_dir and the compiler's -I flags, then rebuild the package."
    ]),
  rule("missing-shared-lib-or-pkg", "dependency", 0.98,
    /cannot find -l\S+|no package ['"]?.+?['"]? found|package .+ is missing dependencies for the following libraries|package .+ was not found in the pkg-config search path|error while loading shared libraries:/i, [
      "缺少链接库或 pkg-config 依赖", "目标库、运行时依赖或 .pc 文件尚未安装到正确的构建环境。",
      "核对提供库的包是否已选中，并检查 DEPENDS 和开发文件安装步骤。",
      "检查目标 staging_dir 下的库、.pc 文件以及链接命令的 -L 参数。"
    ], [
      "Missing library or pkg-config dependency", "A library, runtime dependency or .pc file is missing from the relevant build environment.",
      "Check the provider package, its development files and the consumer's DEPENDS.",
      "Verify the target staging_dir libraries, .pc files and linker -L paths."
    ]),
  rule("undefined-reference", "dependency", 0.98, /undefined reference to\b/i, [
    "链接时存在未定义符号", "链接器无法从当前对象文件或依赖库解析被调用的符号。",
    "用目标工具链的 nm 检查依赖库是否导出缺失符号。",
    "核对库版本、编译选项、链接顺序及 -l 参数。"
  ], [
    "Undefined linker reference", "The linked objects and libraries do not provide a required symbol.",
    "Use the target toolchain's nm to check which library exports the missing symbol.",
    "Check library versions, build flags, link order and -l options."
  ]),
  rule("kernel-api-incompatible", "kernel", 0.98,
    ({ line, window }) => kernelError.test(line.clean) && kernelContext.test(window(6, 2)), [
      "内核模块与内核 API 不兼容", "编译内核或模块时引用的函数签名、声明或结构体字段与所选内核不匹配。",
      "核对目标内核版本、模块分支及相关内核配置。",
      "选择兼容的模块版本或移植对应 API 补丁，单独重编该模块。"
    ], [
      "Kernel module API mismatch", "A function signature, declaration or struct field differs from the selected kernel's API.",
      "Check the target kernel version, module branch and required kernel configuration.",
      "Select a compatible module revision or port the API changes and rebuild just the module."
    ]),
  rule("go-toolchain-version", "toolchain", 0.97, goFailure, [
    "Go 版本或模块下载异常", "当前 Go 工具链未满足 go.mod 的要求，或构建机无法从模块代理获取依赖。",
    "对比构建时 go version 与 go.mod 要求，使用匹配的 Go 工具链。",
    "若拉取模块失败，检查 GOPROXY 和构建机到模块代理的连接。"
  ], [
    "Go version or module download error", "The selected Go toolchain does not meet go.mod requirements or the module proxy failed.",
    "Compare the build's go version with go.mod and select a compatible toolchain.",
    "For fetch errors, check GOPROXY and verify access to the module proxy from the runner."
  ]),
  rule("rust-toolchain-error", "toolchain", 0.97,
    /rustc\b.*not supported by the following package|error\[E\d{4}\]|cargo build\b.*(?:failed|exit (?:code|status))|error:\s*could not compile\b|failed to run custom build command for/i, [
      "Rust 或 Cargo 构建失败", "crate 的工具链要求、编译错误或构建脚本阻止了 Cargo 完成构建。",
      "对比 rustc --version 和 crate 的 rust-version，检查 Cargo.lock 锁定的版本。",
      "查看首个 Rust 错误编号及源码位置，核对交叉编译目标与启用的特性。"
    ], [
      "Rust or Cargo build failed", "A compiler error, build script or crate version requirement stopped Cargo.",
      "Compare rustc --version with the crate's rust-version and the versions pinned in Cargo.lock.",
      "Inspect the first Rust error code and source location, then verify the cross target and features."
    ]),
  rule("cmake-config-failed", "config", 0.93, /CMake Error (?:at|in)|CMake Error:|Could NOT find\b/i, [
    "CMake 配置失败", "配置阶段未找到必需组件，或工具与依赖版本不符合项目要求。",
    "查看首个 CMake Error 附近的组件名称、版本和查找路径。",
    "核对构建依赖及 CMake 工具链文件，清理该包的配置缓存后重试。"
  ], [
    "CMake configuration failed", "A required component was not found or its version failed a configuration check.",
    "Check the component, version and search paths around the first CMake Error.",
    "Verify build dependencies and the CMake toolchain file, then clear the package's configuration cache and retry."
  ]),
  rule("python-or-host-tool-missing", "toolchain", 0.96,
    /ModuleNotFoundError:\s*No module named|command not found|prerequisite check failed|build dependency:.*(?:install|missing)/i, [
      "缺少宿主机构建工具或 Python 模块", "构建环境缺少脚本需要的命令、Python 模块或前置依赖。",
      "在执行构建的同一环境中检查 PATH、Python 解释器和缺失的模块。",
      "补齐宿主机依赖后执行 make prereq V=s 验证。"
    ], [
      "Missing host tool or Python module", "A build script cannot find a command, Python module or other prerequisite.",
      "Check PATH, the Python interpreter and module availability in the actual build environment.",
      "Install the missing host prerequisites and verify them with make prereq V=s."
    ]),
  rule("file-collision-or-overwrite", "package", 0.99,
    /but that file is already provided by package|check_data_file_clashes|trying to overwrite .+which is also in package/i, [
      "软件包安装文件冲突", "多个软件包尝试向根文件系统安装同一路径的文件。",
      "从冲突行找出文件路径和两个提供者，在 menuconfig 中只选择一个实现。",
      "若两者都需要，修改安装路径或为软件包声明正确的互斥关系。"
    ], [
      "Package file collision", "Two packages try to install a file at the same root filesystem path.",
      "Identify both providers in the conflict message and select one implementation in menuconfig.",
      "If both are required, fix the install paths or declare the appropriate package conflicts."
    ]),
  rule("rootfs-image-too-big", "disk", 0.99,
    ({ line, window }) => /\bimage\b.*\b(?:is )?too big|exceeds (?:the )?maximum size/i.test(line.clean) ||
      (/not enough space/i.test(line.clean) && /\b(?:mktplinkfw|padjffs2)\b/i.test(window(2))), [
      "固件镜像超过分区上限", "生成的镜像超出了设备配置指定的固件或根文件系统空间。",
      "核对设备型号、镜像布局及 IMAGE_SIZE 等容量限制。",
      "从 menuconfig 移除不必要的大包后重新打包，并核对最终镜像大小。"
    ], [
      "Firmware image exceeds the partition limit", "The image is larger than the firmware or root filesystem space defined for this device.",
      "Verify the device profile, partition layout and IMAGE_SIZE limit.",
      "Remove unnecessary large packages in menuconfig, rebuild and check the resulting image size."
    ]),
  rule("feed-or-makefile-syntax", "syntax", 0.96,
    /missing separator|no rule to make target|package .+ is not available/i, [
      "Makefile 语法或软件源路径错误", "构建目标缺失、包不可用或 Makefile 中的命令缩进错误。",
      "检查报错行的目标路径及命令前的 Tab 缩进。",
      "核对 feeds 分支和包名，更新并安装所需 feed 后执行 make defconfig。"
    ], [
      "Makefile syntax or feed path error", "A build target or package is missing, or a Makefile recipe has invalid indentation.",
      "Check the failing target path and leading tabs in Makefile recipes.",
      "Verify feed branches and package names, update and install the required feeds, then run make defconfig."
    ]),
  rule("permission-denied", "permission", 0.97,
    /permission denied|you should not run configure as root|do not run (?:make|configure) as root/i, [
      "构建权限错误", "当前用户无权访问所需文件，或配置脚本拒绝以 root 身份运行。",
      "检查工作目录的属主、脚本执行位及文件系统挂载选项。",
      "使用拥有工作目录读写权限的普通用户重新构建。"
    ], [
      "Build permission error", "The build user lacks access to a file or the configure script refuses to run as root.",
      "Check workspace ownership, script execute permissions and mount options.",
      "Run the build as a non-root user with read and write access to the workspace."
    ])
];
