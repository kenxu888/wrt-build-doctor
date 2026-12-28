import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseActionInputs, runAction, type Env } from "../src/index.js";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
const manifest = readFileSync(join(workspace, "action.yml"), "utf8").replaceAll("\r\n", "\n");

// The manifest uses two-space mappings with quoted scalar defaults.
function section(name: string): string {
  const parts = manifest.split("\n" + name + ":\n");
  expect(parts).toHaveLength(2);
  return parts[1]!.split(/\n(?=\S)/)[0]!.trimEnd();
}

function declarations(group: "inputs" | "outputs") {
  const fields = new Map<string, string | undefined>();
  for (const block of section(group).split(/\n(?=  \S)/)) {
    const name = /^  ([\w-]+):\n/.exec(block)?.[1];
    if (!name || fields.has(name)) throw new Error("Invalid or duplicate field in " + group);
    expect(block).toMatch(/^    description: ".+"$/m);
    if (group === "inputs") expect(block).toMatch(/^    required: false$/m);
    const defaults = [...block.matchAll(/^    default: (.+)$/gm)];
    expect(defaults.length).toBeLessThanOrEqual(1);
    fields.set(name, defaults.length ? JSON.parse(defaults[0]![1]!) : undefined);
  }
  return fields;
}

describe("root action.yml", () => {
  it("declares exactly the inputs read by the parser, with matching defaults", () => {
    const names = new Set<string>();
    const env = new Proxy<Env>({}, {
      get(_target, key: string) {
        expect(key).toMatch(/^INPUT_/);
        const name = key.slice(6).toLowerCase();
        names.add(name);
        return name === "log-file" ? "example.log" : "";
      }
    });
    const parsed = parseActionInputs(env);
    const inputs = declarations("inputs");
    expect([...inputs.keys()].sort()).toEqual([...names].sort());
    for (const [field, value] of Object.entries(parsed)) {
      const name = field === "logFiles" ? "log-file" : field.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
      expect(inputs.has(name)).toBe(true);
      const expected = name === "log-file" || value === undefined ? undefined : String(value);
      expect(inputs.get(name), name).toBe(expected);
    }
  });

  it("declares exactly the outputs returned to the runner", async () => {
    const result = await runAction({
      env: { INPUT_LOG_FILE: "example.log" }, fileExists: () => true, readFile: () => "Build succeeded"
    });
    expect(result.exitCode).toBe(0);
    expect([...declarations("outputs").keys()].sort()).toEqual(Object.keys(result.outputs!).sort());
  });

  it("points to an existing Node 20 entry that Git can include in releases", () => {
    const runs = section("runs");
    expect(runs).toMatch(/^  using: "node20"$/m);
    const main = /^  main: "([^"]+)"$/m.exec(runs)?.[1];
    expect(main).toBe("packages/action/dist/action.cjs");
    expect(statSync(join(workspace, main!)).isFile()).toBe(true);
    // --no-index tests the ignore rules even after the bundle is tracked.
    const git = spawnSync("git", ["check-ignore", "--no-index", main!], {
      cwd: workspace, stdio: "ignore", windowsHide: true, timeout: 5000
    });
    if (git.error) throw git.error;
    expect(git.status).toBe(1);
  });
});
