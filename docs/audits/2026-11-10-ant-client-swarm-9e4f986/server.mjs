// Serves the smoke page and two SDK builds: /sdk/new/ (this branch) and /sdk/old/ (0.1.5, main).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const [port, page, newDist, oldDist] = process.argv.slice(2);
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".html": "text/html", ".json": "application/json", ".map": "application/json" };
createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file;
  if (url.pathname === "/") file = page;
  else if (url.pathname.startsWith("/sdk/new/")) file = join(newDist, normalize(url.pathname.slice(9)));
  else if (url.pathname.startsWith("/sdk/old/")) file = join(oldDist, normalize(url.pathname.slice(9)));
  if (!file || file.includes("..")) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(Number(port), "127.0.0.1");
