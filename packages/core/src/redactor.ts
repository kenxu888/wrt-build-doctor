import { stripAnsi } from "./preprocess.js";
import type { RedactionOptions, RedactionRuleId, RedactionSummary } from "./types.js";

const hidden = "[REDACTED]";
const octet = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const privateIpPattern = new RegExp(
  `(\\b)(?:10\\.${octet}|172\\.(?:1[6-9]|2\\d|3[01])|192\\.168)(?:\\.${octet}){2}\\b`,
  "g"
);
const prefixedTokenPattern = new RegExp(
  `(\\b)(?:${["github", "_pat_"].join("")}|${["gh", "p_"].join("")}|${["s", "k-"].join("")})[A-Za-z0-9_-]+`,
  "g"
);

/** All substitutions are line-local so the original log coordinates remain valid. */
export function redactLog(raw: string, options: RedactionOptions = {}) {
  const summary: RedactionSummary = { total: 0, counts: {} };
  let text = stripAnsi(raw);

  function mask(id: RedactionRuleId, pattern: RegExp, replacement = hidden) {
    text = text.replace(pattern, (full: string, prefix: string) => {
      const masked = prefix + replacement;
      if (full !== masked) {
        summary.total++;
        summary.counts[id] = (summary.counts[id] ?? 0) + 1;
      }
      return masked;
    });
  }

  // Match whole credentials first so an embedded token is counted only once.
  mask("authorization", /(\bAuthorization[ \t]*:[ \t]*)(?:"[^"\r\n]*"|'[^'\r\n]*'|(?:(?:Basic|Bearer|Token)[ \t]+)?[^\s"',;]+)/gi);
  mask("bearer", /(\bBearer[ \t]+)[^\s"',;]+/gi);
  mask("assignment", /(\b(?:[\w]+_)?(?:PASS(?:WORD|WD)?|TOKEN|SECRET|API_KEY|ACCESS_KEY)[ \t]*=[ \t]*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"'\x60,;(&|]+)/gi);
  mask("url-credentials", /(:\/\/)[^\s/"'<>]+@(?=[\w[])/g, hidden + "@");
  mask("token", prefixedTokenPattern);
  mask("username", /(\/(?:home|Users)\/|[a-z]:[\\/]Users[\\/])[^\\/\r\n"'<>]+(?=[\\/])/gi, "<USER>");

  if (options.redactEmails !== false) {
    mask("email", /(\b)[\w.+%-]+@(?:[\w-]+\.)+[a-z]{2,}\b/gi, "<EMAIL>");
  }
  if (options.redactPrivateIps !== false) {
    mask("private-ip", privateIpPattern, "<PRIVATE_IP>");
  }
  return { text, summary };
}
