// Serves the devnet page, this branch's SDK build at /sdk/ and its ethers dependency at /nm/.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const [port, page, dist, nodeModules] = process.argv.slice(2);
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".html": "text/html", ".json": "application/json", ".map": "application/json" };
createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  const file = pathname === "/" ? page
    : pathname.startsWith("/sdk/") ? join(dist, normalize(pathname.slice(5)))
    : pathname.startsWith("/nm/") ? join(nodeModules, normalize(pathname.slice(4))) : undefined;
  if (!file || file.includes("..")) { res.writeHead(404).end(); return; }
  try { res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
}).listen(Number(port), "127.0.0.1");
