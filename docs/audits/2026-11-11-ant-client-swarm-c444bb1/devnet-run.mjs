// node run.mjs <playwright dir> <page port> <devnet serve port> <out.json>
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
const [pwDir, port, devnetPort, out] = process.argv.slice(2);
const { chromium } = createRequire(`${pwDir}/`)("playwright");
const manifest = await (await fetch(`http://127.0.0.1:${devnetPort}/api/browser-manifest.json`)).json();
const info = await (await fetch(`http://127.0.0.1:${devnetPort}/api/info`)).json();
const multiaddr = manifest.endpoints[0].multiaddr;
const rpcUrl = info.evm.rpc_url;
// As ant-client's browser tests do; and, on one macOS host, let pages link over loopback with their IPs shown.
const browser = await chromium.launch({ args: ["--force-fieldtrials=WebRTC-NoSdpMangleUfrag/Enabled/",
  "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
const result = { browser: browser.version(), multiaddr, errors: [] };
const open = async (label) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => result.errors.push(`${label}: ${error.message}`));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof window.read === "function");
  return { context, page };
};
const settle = async (page, condition, ms = 30_000) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await page.evaluate(() => window.statsNow().stats.links);
    if (condition(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};
try {
  const a = await open("seed");
  result.seed = await a.page.evaluate((o) => window.seed(o), { multiaddr, rpcUrl, size: 6 * 1024 * 1024 });
  const b = await open("reader");
  result.read = await b.page.evaluate((o) => window.read(o), { multiaddr, address: result.seed.address });
  result.seedAfterRead = await a.page.evaluate(() => window.statsNow());
  const c = await open("raw");
  result.rawRooms = await c.page.evaluate((o) => window.rawRooms(o), { multiaddr, address: result.seed.address });
  result.rawStats = await c.page.evaluate(() => window.rawStatsNow());
  // Joins and opens cancelled before they join, by a fourth client, while the
  // seed and the reader are in the file's room.
  const d = await open("cancelled");
  result.cancelled = await d.page.evaluate((o) => window.cancelled(o), { multiaddr, address: result.seed.address });
  await d.context.close();
  // Cleanup: the seed closes; the reader's links to it must close.
  const linksBefore = await b.page.evaluate(() => window.statsNow().stats.links);
  result.seedClose = await a.page.evaluate(() => window.closeClient());
  await c.page.evaluate(() => window.closeRaw());
  result.readerLinks = { beforeSeedClosed: linksBefore, afterSeedClosed: await settle(b.page, (links) => links === 0) };
  result.readerClose = await b.page.evaluate(() => window.closeClient());
  for (const { context } of [a, b, c]) await context.close();
} catch (error) {
  result.failure = String(error?.stack ?? error);
} finally {
  await browser.close();
  await writeFile(out, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ failure: result.failure, seedOk: result.seed?.sha === result.seed?.readSha,
    readOk: result.read?.sha === result.seed?.sha, recordsFromPeers: result.read?.stats?.recordsFromPeers,
    served: result.seedAfterRead?.stats?.recordsServed, fromReader: result.read?.fromReader, links: result.readerLinks,
    seedClose: result.seedClose, cancelled: result.cancelled, errors: result.errors }));
}
