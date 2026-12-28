import ts from "typescript";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { preserveSymlinks: true },
  esbuild: false,
  plugins: [{
    name: "in-process-typescript",
    transform(code, id) {
      if (!id.endsWith(".ts")) return;
      return ts.transpile(code, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
    }
  }],
  test: {
    pool: "threads",
    include: ["tests/**/*.test.ts"],
    environment: "node"
  }
});
