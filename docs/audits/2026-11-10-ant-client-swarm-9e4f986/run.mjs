// node run.mjs <playwright dir> <port> <rounds> <files.json> <out.jsonl>: alternate arms in fresh contexts.
import { createRequire } from "node:module";
import { appendFile, readFile } from "node:fs/promises";
const [pwDir, port, rounds, filesPath, out] = process.argv.slice(2);
const { chromium } = createRequire(`${pwDir}/`)("playwright");
const files = JSON.parse(await readFile(filesPath, "utf8"));
const browser = await chromium.launch();
try {
  for (let round = 0; round < Number(rounds); round++) {
    const arms = round % 2 === 0 ? ["new", "old"] : ["old", "new"];
    for (const arm of arms) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`http://127.0.0.1:${port}/?arm=${arm}&files=${encodeURIComponent(JSON.stringify(files))}`);
      const summary = await page.evaluate(() => window.result).catch((e) => ({ arm, failed: String(e) }));
      const line = { round, ...summary, pageErrors: errors, browser: browser.version(), at: new Date().toISOString() };
      await appendFile(out, JSON.stringify(line) + "\n");
      console.log(JSON.stringify({ round, arm, ok: summary.downloads?.map((d) => d.ok), ms: summary.downloads?.map((d) => d.ms), fromNode: summary.fromNode, fromCache: summary.fromCache, fromReader: summary.fromReader, bare: summary.bareChunk, rooms: summary.swarm?.stats?.rooms, announces: summary.swarm?.stats?.discovery?.announces }));
      await context.close();
    }
  }
} finally { await browser.close(); }
