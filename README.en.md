[简体中文](./README.md) | English

# wrt-build-doctor

[![MIT](https://img.shields.io/badge/license-MIT-176647)](./LICENSE)
[![Zero Runtime Dependencies](https://img.shields.io/badge/Zero_Runtime_Dependencies-2256cf)](./packages/core/package.json)
[![Tests](https://img.shields.io/badge/Tests-Node_20_%2F_22-46566f)](./.github/workflows/ci.yml)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-0f172a.svg)](https://linux.do)

Find likely causes in OpenWrt and ImmortalWrt build logs, audit and compare `.config` files before flashing, and prepare a redacted summary when you need help.

**[Diagnose a log](https://kenxu888.github.io/wrt-build-doctor/#log) · [Audit a config](https://kenxu888.github.io/wrt-build-doctor/#audit) · [Compare configs](https://kenxu888.github.io/wrt-build-doctor/#diff)**

When the last line says `make: *** ... Error 2`, look for the evidence above it. For example, `No space left on device` points to storage or inodes on the build host. An `image is too big` message points to the device partition limit. Both can appear during packaging and call for different fixes.

| Interface | What you can do |
| --- | --- |
| [Web](./apps/web) | Paste or drop files, analyze them locally, switch languages, copy Markdown or download JSON. No uploads. |
| [GitHub Action](./action.yml) | Add diagnosis, audit and diff results to the job summary and choose when to fail a step. |
| [CLI](./packages/cli) | Process files or piped input and use exit codes in automated checks. |
| [Core](./packages/core) | Use `diagnoseBuildLog`, `auditDotConfig`, `diffDotConfigs` and `redactLog` in TypeScript projects. |

All four interfaces share the same rules and have zero third-party runtime dependencies.

## Screenshots

### 1. Build Log Doctor (skip cascading `Error 2` noise and highlight the first root cause)

![Build Log Doctor screenshot](./docs/assets/screenshot-log.png)

### 2. `.config` Audit (health score, target summary, package search and conflict checks)

![Config Audit screenshot](./docs/assets/screenshot-audit.png)

### 3. `.config` Diff (target change alert, package delta summary and category filters)

![Config Diff screenshot](./docs/assets/screenshot-diff.png)

## Quick start

### 1. Try the site or preview it offline

Open a GitHub Pages link above and select a built-in sample. Use `#log` to see matching lines, failed packages and fixes, `#audit` for a health score and `#diff` for changes. For example, `y` to `m` means a built-in package became a module. Search affects visible rows only. Category filters also apply to exports.

If you fork this repository and want to host your own copy on GitHub Pages, select **GitHub Actions** under **Settings → Pages → Build and deployment**. The [Pages workflow](./.github/workflows/pages.yml) runs on pushes to `main` and supports manual deployment.

For local use, run these commands at the repository root with Node.js 22.12+ on 22.x or 20.19+ on 20.x.

```sh
npm ci
npm run build
npm run preview -w @wrt-build-doctor/web
```

Visit the [local preview](http://127.0.0.1:4173/#log) or open the built `apps/web/dist/index.html` directly for offline use. The file size limit is 15 MiB per file.

### 2. Add one GitHub Action

In an existing build job, add `uses: kenxu888/wrt-build-doctor@v0.1.0` after compilation and supply inputs under `with`. The bundled Action needs no npm installation in the firmware job. Pin a release tag or reviewed commit for production.

This complete workflow assumes a `firmware.config` for OpenWrt 24.10 at the repository root. Save it as `.github/workflows/firmware.yml` and run it manually. It compares your original configuration with the result of `make defconfig` and sends compiler output to a local file. If compilation fails, the diagnostic step still runs when the config exists and the job has not been cancelled. The build failure is preserved.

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

Expand the forum summary in **Job Summary** to copy it. The file `reports/doctor.md` stays on the runner. Review it before retaining or sharing it. Later steps can read fields such as `steps.doctor.outputs.audit_score`.

#### Action inputs

Supply at least one of `log-file`, `config-file` or the `before-config` and `after-config` pair. You can combine all three checks. A dash means the input is unset. The `allow-missing-log` option applies only to logs. All specified config files must exist.

| Input | Default | Purpose |
| --- | --- | --- |
| `log-file` | — | Comma- or newline-separated paths. Reads the first existing log. |
| `allow-missing-log` | `false` | Skip diagnosis if no candidate exists and continue checking configs. |
| `config-file` | — | Path to the `.config` to audit. |
| `before-config` | — | Diff baseline. Requires `after-config`. |
| `after-config` | — | New config. Requires `before-config`. |
| `locale` | `zh-CN` | Report language, either `zh-CN` or `en-US`. |
| `redact` | `true` | Redact log and configuration reports. |
| `context-lines` | `3` | Lines on each side of a match, minimum 0. |
| `max-matches` | — | Issue limit, at least 1. Unlimited if omitted. |
| `include-context` | `true` | Include excerpts in the report and forum summary. |
| `forum-summary` | `true` | Add a collapsible, always-redacted summary when a log is available. |
| `diff-categories` | — | Comma-separated categories from the CLI list. Defaults to all. |
| `diff-max-items` | `50` | Limit visible rows, minimum 0. Change detection still uses all selected rows. |
| `write-summary` | `true` | Append to the job summary, truncated to a 900 KiB budget. |
| `annotate` | `true` | Emit workflow annotations for diagnosis, audit findings and changes. |
| `output-file` | — | Write the full Markdown report here, creating parent directories. |
| `fail-on-error` | `false` | Fail the step if the log status is `failed`. |
| `fail-on-config-change` | `false` | Fail on changes in the selected categories. |
| `min-audit-score` | — | Fail below this score, 0–100. Disabled if omitted. |

#### Action outputs

All outputs are strings. When a configured failure condition is met, the Action writes the report and outputs before exiting with code `1`.

| Output | Value |
| --- | --- |
| `status` | Log status of `failed`, `succeeded` or `unknown`, or `skipped` without a log. |
| `primary_rule_id` | Primary rule ID, empty without a match. |
| `primary_title` | Localized primary title, empty without a match. |
| `failed_packages` | JSON array of unique failed package paths. |
| `audit_score` | Audit score from 0 to 100, empty if skipped. |
| `config_has_changes` | `true` or `false` for the filtered diff, empty if skipped. |
| `report_markdown` | Full combined Markdown report, independent of summary truncation. |
| `forum_markdown` | Redacted forum summary, empty if disabled or no log was read. |
| `output_file` | Supplied `output-file` path, empty if omitted. |

### 3. Use the CLI

After the install and build commands in section 1, run the `wrt-build-doctor` entry point directly with Node.js. No global install is needed. These examples use the paths from the workflow above. Adjust them to match your files.

```sh
node packages/cli/dist/bin.js diagnose build.log --redact --context 2 --format forum -o help.md
node packages/cli/dist/bin.js diff firmware.config openwrt/.config --category target,image --fail-on-change
node packages/cli/dist/bin.js audit openwrt/.config --min-score 80 --format json --pretty
node packages/cli/dist/bin.js redact build.log --summary -o clean.log
```

Try a one-line input without a log file. Expect the Chinese title “构建磁盘空间不足”. Append `--locale en-US` to get “Build disk is full”.

**Linux / macOS**

```sh
printf '%s\n' 'No space left on device' | node packages/cli/dist/bin.js diagnose - --redact
```

**Windows PowerShell**

```powershell
'No space left on device' | node packages/cli/dist/bin.js diagnose - --redact
```

| Command | Options and behavior |
| --- | --- |
| Global | `-h` / `--help`, `-v` / `--version`, `--locale zh-CN` (default) or `--locale en-US`, `--no-color`. Append `--help` to a command for its options. |
| All four commands | `-o` / `--output` writes a file and leaves stdout empty. `diff` requires two file paths. The others accept `-` for stdin, or you can omit the filename when piping. |
| All three reports | `-f` / `--format` accepts `text` (default), `markdown` or `json`. Use `--pretty` for two-space JSON indentation. |
| `diagnose` / `diag` | `-r` / `--redact` redacts before analysis. `-c` / `--context` defaults to 3 lines on each side, minimum 0. `--max-matches` must be at least 1. Also accepts `--format forum`. Use `--no-context` to hide log excerpts in Markdown or forum reports and `--fail-on-error` to flag a failed build. |
| `diff` / `diff-config` | Repeat `--category` or supply a comma-separated list. `--include-unset` distinguishes explicitly disabled entries from missing ones. `--max-items` limits text and Markdown rows, minimum 0. JSON and `--fail-on-change` still use all filtered changes. |
| `audit` / `audit-config` | `--min-score` takes an integer from 0 to 100. A score equal to the threshold passes. |
| `redact` | `--summary` writes counts to stderr. Use `--keep-emails` and `--keep-private-ips` with care as they preserve email addresses and private IPs respectively. |

Diff categories are `target`, `luci`, `kmod`, `package`, `kernel`, `toolchain`, `image`, `feed` and `other`. For example, `CONFIG_TARGET_ROOTFS_PARTSIZE` belongs to `image`.

**CLI exit codes** — `0` means execution completed without triggering a failure condition. `1` indicates an argument, I/O or execution error. `2` means `--fail-on-error`, `--fail-on-change` or `--min-score` triggered. By default, finding a problem still produces a report and returns `0`.

## Built-in rules

### 18 build log rules

Issues are ranked by severity, confidence and line number. If a failure has no specific match, `unknown-error` serves as a fallback outside this list. Insufficient evidence can yield an `unknown` status.

| ID | What to check |
| --- | --- |
| `disk-space-exhausted` | The build filesystem ran out of space or inodes. Check `df -h .` and `df -i .`. |
| `oom-killed` | Allocation failed or the compiler or linker may have been killed under memory pressure. |
| `patch-hunk-failed` | A patch failed to apply. Check the source revision, patch order and `.rej` files. |
| `hash-mismatch` | An archive failed checksum validation. Verify the cache, mirror and upstream source. |
| `download-network-error` | A download hit DNS, timeout, HTTP 404 or other network errors. |
| `git-clone-failed` | Git could not fetch a repository. Check the path, branch, connectivity and read access. |
| `missing-header-file` | A C/C++ header is missing. Check dependencies and include paths. |
| `missing-shared-lib-or-pkg` | A link library, runtime shared object or pkg-config dependency is missing. |
| `undefined-reference` | An unresolved symbol stopped linking. Check exports, library versions and link order. |
| `kernel-api-incompatible` | A kernel or module build uses an incompatible declaration, signature or struct field. |
| `go-toolchain-version` | The Go version fails module requirements or a module proxy request failed. |
| `rust-toolchain-error` | Rust compilation, a Cargo build script or a crate toolchain requirement failed. |
| `cmake-config-failed` | CMake configuration failed or a required component could not be found. |
| `python-or-host-tool-missing` | The host lacks a Python module, command or other build prerequisite. |
| `file-collision-or-overwrite` | Packages install the same path. Identify both providers of the conflicting file. |
| `rootfs-image-too-big` | The firmware or rootfs exceeds the device partition limit. Verify the image layout. |
| `feed-or-makefile-syntax` | A Makefile separator, build target or feed package is missing. |
| `permission-denied` | The build user lacks permission or a script refuses to run as root. |

### 8 `.config` audit rules

Start at 100 and subtract 20 per `error` and 10 per `warning`, with a floor of 0. An `info` finding costs no points. Built-in means `y` and modules (`m`) are counted separately. The score highlights risks and cannot guarantee a bootable image.

| ID | Severity | When it fires |
| --- | --- | --- |
| `missing-target-definition` | `error` | No target could be inferred from board settings or platform selectors. |
| `duplicate-config-keys` | `warning` | A key has multiple definitions. The last one wins. |
| `firewall-coexistence-conflict` | `warning` | Both `firewall` and `firewall4`, or both `dnsmasq` and `dnsmasq-full`, are built in. |
| `ssl-library-bloat` | `info` | OpenSSL, wolfSSL and Mbed TLS are all built in. |
| `luci-missing-i18n-zh` | `info` | Chinese support is requested and at least 2 LuCI apps are built in, with some Chinese translations missing. |
| `small-rootfs-with-heavy-packages` | `warning` | Rootfs is above 0 and at most 32 MB, with at least 40 built-in packages or any of `dockerd`, `samba4-server`, `python3` built in. |
| `debug-symbols-enabled` | `warning` | Either `CONFIG_DEBUG` or `CONFIG_NO_STRIP` is enabled. |
| `excessive-luci-apps` | `info` | At least 20 LuCI apps are built in. |

## Privacy, contributing and license

- The Web app processes files in the browser and stores only language and theme preferences in local storage. Core and CLI run locally. The Action runs on the job runner. The tools do not upload inputs or send telemetry. GitHub retains job summaries, annotations and logs according to your workflow settings.
- Web log analysis and Action reports enable redaction by default. Pass `--redact` for ordinary CLI diagnosis. Forum summaries always apply redaction. Web and CLI config diffs can contain raw values.
- Redaction recognizes common credential formats, email addresses, private IPs and some usernames. Custom fields, internal addresses and paths can still slip through. Review every line, hide context if needed and share only the smallest useful excerpt.

Report missed cases and false positives through the [rule form](./.github/ISSUE_TEMPLATE/new-rule.yml). See the [contributing guide](./CONTRIBUTING.md) for development steps. Released under the [MIT License](./LICENSE).

## Community & Friendly Links

- [LINUX DO](https://linux.do) — Sincere, friendly, united, and professional developer community (welcome to discuss OpenWrt / ImmortalWrt cloud build diagnostics and share feedback).

> This project recognizes and supports the open-source sharing spirit of the [LINUX DO](https://linux.do/) community.
