import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const web = fileURLToPath(new URL("../", import.meta.url));
const core = fileURLToPath(new URL("../../../packages/core/src/", import.meta.url));
const sources = new Map();
for (const [name, directory] of [["core", core], ["web", join(web, "src")]]) {
  for (const file of readdirSync(directory).sort()) {
    if (file.endsWith(".ts") && !file.endsWith(".d.ts")) {
      sources.set(name + "/" + file.replace(/\.ts$/, ".js"), join(directory, file));
    }
  }
}

// Only link real CommonJS calls emitted by TypeScript. Strings in rules and samples stay intact.
function linkImports(id) {
  return context => {
    const { factory } = context;
    function visit(node) {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== "require") {
        return ts.visitEachChild(node, visit, context);
      }
      const [argument] = node.arguments;
      if (node.arguments.length !== 1 || !ts.isStringLiteral(argument)) {
        throw new Error("Dynamic dependency in " + id);
      }
      const request = argument.text;
      const target = request === "@wrt-build-doctor/core" ? "core/index.js"
        : request.startsWith("./") ? posix.join(posix.dirname(id), request) : undefined;
      if (!sources.has(target)) throw new Error("Unsupported browser import " + request + " in " + id);
      return factory.createCallExpression(factory.createIdentifier("__load"), undefined, [factory.createStringLiteral(target)]);
    }
    return source => ts.visitNode(source, visit);
  };
}

const output = ['(() => {', '"use strict";', "const modules = {"];
for (const [id, fileName] of sources) {
  const result = ts.transpileModule(readFileSync(fileName, "utf8"), {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      newLine: ts.NewLineKind.LineFeed,
      removeComments: true
    },
    reportDiagnostics: true,
    transformers: { after: [linkImports(id)] }
  });
  for (const diagnostic of result.diagnostics ?? []) {
    if (diagnostic.category === ts.DiagnosticCategory.Error) {
      throw new Error(id + " " + ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    }
  }
  if (result.outputText.includes("node:")) throw new Error("Node reference in " + id);
  output.push(JSON.stringify(id) + "(module, exports) {", result.outputText.trimEnd(), "},");
}
output.push(`};
const cache = new Map();
function __load(id) {
  if (cache.has(id)) return cache.get(id).exports;
  const module = { exports: {} };
  cache.set(id, module);
  modules[id](module, module.exports);
  return module.exports;
}
__load("web/entry.js");
return __load("web/index.js");
})();
`);

const dist = join(web, "dist");
mkdirSync(dist, { recursive: true });
for (const name of ["index.html", "styles.css"]) copyFileSync(join(web, "src", name), join(dist, name));
writeFileSync(join(dist, "app.js"), output.join("\n"));
writeFileSync(join(dist, ".nojekyll"), "");
console.log("Built apps/web/dist");
