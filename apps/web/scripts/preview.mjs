import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const host = "127.0.0.1";
const assets = new Map([
  ["/index.html", "text/html"],
  ["/styles.css", "text/css"],
  ["/app.js", "text/javascript"]
]);

export function createPreviewServer() {
  // The request selects a known asset. No request path is passed to the filesystem.
  const files = new Map();
  for (const [path, type] of assets) {
    files.set(path, { type, body: readFileSync(new URL("../dist" + path, import.meta.url)) });
  }
  return createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const path = request.url.split("?")[0];
    const asset = files.get(path === "/" ? "/index.html" : path);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": asset.type + "; charset=utf-8",
      "Content-Length": asset.body.length,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    });
    response.end(request.method === "HEAD" ? undefined : asset.body);
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid preview port");
  createPreviewServer().listen(port, host, () => console.log(`Preview http://${host}:${port}/`));
}
