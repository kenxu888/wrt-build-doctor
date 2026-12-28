import { stripAnsi } from "@wrt-build-doctor/core";

export type ColorEnv = Readonly<Record<string, string | undefined>>;

// Match the bilingual labels emitted by the core text formatters.
const context = /^(?:关键日志上下文|Log context)$/;
const sections = new Set([
  "受影响的软件包", "Affected packages", "修复建议", "Suggested fixes", "其他诊断", "Other issues",
  "软件包变化", "Package changes", "建议", "Suggestions"
]);
const conclusion = /^(?:首要根因|Primary cause) · |^(?:变更总数|Total changes|健康分|Health score) \d+/;
const detail = /^(?:日志行数|Log lines|诊断项|Issues|脱敏次数|Redactions|相关配置|Related keys|已省略的变更数|Changes omitted) /;
const clearResults = new Set([
  "没有变化。", "No changes.", "所选分类没有变化。", "No changes in the selected categories.", "未发现问题。", "No issues found."
]);

export function createColors(isTTY: boolean, env: ColorEnv, noColor = false) {
  const force = env.FORCE_COLOR;
  const enabled = isTTY && !noColor && env.NO_COLOR === undefined && force !== "0" && force !== "false";
  const style = (code: number) => (text: string) =>
    enabled ? `\x1b[${code}m${text}\x1b[0m` : text;
  const colors = {
    red: style(31), green: style(32), yellow: style(33),
    cyan: style(36), bold: style(1), dim: style(2)
  };

  function highlightReport(text: string, title: (line: string) => string): string {
    const plain = stripAnsi(text);
    if (!enabled) return plain;
    const lines = plain.split("\n");
    lines[0] = title(lines[0]!);
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (context.test(line)) {
        lines[i] = colors.cyan(line);
        break; // The rest is user-supplied log content, even if it looks like a heading.
      }
      if (sections.has(line) || /^(?:提示|Info) · /.test(line)) lines[i] = colors.cyan(line);
      else if (conclusion.test(line)) lines[i] = colors.bold(line);
      else if (detail.test(line)) lines[i] = colors.dim(line);
      else if (clearResults.has(line)) lines[i] = colors.green(line);
      else if (/^(?:错误|Error) · /.test(line)) lines[i] = colors.red(line);
      else if (/^(?:警告|Warning) · |^(?:目标配置已变化|Target configuration changed)$/.test(line)) lines[i] = colors.yellow(line);
    }
    return lines.join("\n");
  }
  return { ...colors, highlightReport };
}
