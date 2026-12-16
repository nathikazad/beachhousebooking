// Serve only the in-memory example bundle on a free loopback port.
import { createServer } from "node:http";
import { build } from "vite";
import { resolve } from "node:path";

process.chdir(resolve(import.meta.dirname, "../.."));
const result = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  envPrefix: [],
  build: { write: false, rollupOptions: { input: "dev/crm-ui/index.html" } },
});
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  woff2: "font/woff2",
};
const server = createServer((req, res) => {
  const path = req.url === "/" ? "dev/crm-ui/index.html" : req.url.slice(1);
  const file = result.output.find((item) => item.fileName === path);
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[path.split(".").pop()],
    "Cache-Control": "no-store",
  });
  res.end(file.type === "chunk" ? file.code : file.source);
});
server.listen(0, "127.0.0.1", () =>
  console.log("CRM gallery http://127.0.0.1:" + server.address().port + "/"),
);
