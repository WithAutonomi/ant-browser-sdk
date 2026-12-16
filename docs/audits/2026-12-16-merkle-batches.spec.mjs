// Run in an isolated copy of ant-core/browser-tests with a 20-node local
// devnet and this SDK's dist directory copied to sdk. See the accompanying audit.
import { test, expect } from "@playwright/test";

for (const [visibility, inject] of [["public", false], ["private", false], ["public", true]]) {
  test(`SDK ${visibility} batch with ${inject ? "an injected lookup timeout" : "working lookups"}`, async ({ page, request }) => {
    const base = "http://127.0.0.1:35000/api";
    const manifest = await (await request.get(`${base}/browser-manifest.json`)).json();
    const info = await (await request.get(`${base}/info`)).json();
    expect(info.evm.network).toBe("local-anvil");
    expect(manifest.payment.chain_id).toBe(31337);
    expect(["127.0.0.1", "localhost"]).toContain(new URL(info.evm.rpc_url).hostname);
    await page.goto("/");
    const result = await page.evaluate(async ({ manifest, rpcUrl, visibility, inject }) => {
      const { AutonomiClient } = await import("/sdk/index.js");
      const { createEthersPaymentProvider } = await import("/sdk/ethers.js");
      const { JsonRpcProvider } = await import("/node_modules/ethers/dist/ethers.min.js");
      const { endpoints, payment } = manifest;
      const client = await AutonomiClient.connectNetwork({
        id: "local-anvil", seeds: endpoints.map(endpoint => endpoint.multiaddr),
        payment: {
          chainId: payment.chain_id, paymentTokenAddress: payment.payment_token_address,
          paymentVaultAddress: payment.payment_vault_address,
        },
      });
      const rpc = new JsonRpcProvider(rpcUrl);
      const timer = globalThis.setTimeout;
      let collecting = false, switched = false;
      try {
        const bytes = Array.from({ length: visibility === "private" ? 23 : 17 },
          () => crypto.getRandomValues(new Uint8Array(4096)));
        const files = bytes.map((data, i) => new File([data], `${i}.bin`));
        // Expire only cached and seeded candidate walks. Keep preflight, quote,
        // payment and storage on ordinary timers.
        if (inject) globalThis.setTimeout = (cb, delay, ...args) =>
          timer(cb, collecting && [60000, 120000].some(ms => delay <= ms && delay > ms - 5000) ? 0 : delay, ...args);
        const upload = await client.uploadBatch(files, {
          visibility, paymentMode: "auto",
          payment: createEthersPaymentProvider({ getSigner: () => rpc.getSigner(0) }),
          onProgress({ message }) {
            if (message.startsWith("Collecting payment quote pools")) collecting = true;
            if (message.includes("Switching to per-record quotes")) {
              collecting = false;
              switched = /Merkle candidate pool [12] of 16 lookup: lookup deadline elapsed/.test(message);
            }
          },
        });
        globalThis.setTimeout = timer;
        for (const [i, file] of upload.files.entries()) {
          if (file.name !== `${i}.bin` || ("dataMap" in file) !== (visibility === "private")) {
            throw new Error(`Wrong metadata at index ${i}`);
          }
          const downloaded = await client.download(file);
          if (downloaded.bytes.length !== bytes[i].length || downloaded.bytes.some((b, j) => b !== bytes[i][j])) {
            throw new Error(`Download mismatch at index ${i}`);
          }
        }
        return {
          payments: upload.payments.map(p => p.merkle ? "merkle" : p.quotes.length),
          mode: upload.paymentMode, records: upload.records, files: upload.files.length,
          publicFiles: client.files.length, pending: client.pendingUploads.length, switched,
        };
      } finally {
        globalThis.setTimeout = timer;
        client.close();
        rpc.destroy();
      }
    }, { manifest, rpcUrl: info.evm.rpc_url, visibility, inject });
    expect(result).toEqual({
      payments: inject ? [64, 4] : ["merkle"], mode: inject ? "single" : "merkle",
      records: visibility === "private" ? 69 : 68, files: visibility === "private" ? 23 : 17,
      publicFiles: visibility === "private" ? 0 : 17, pending: 0, switched: inject,
    });
  });
}
