import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManualPaymentRequest } from "../src/manual-payment.js";
import type {
  PaymentProvider,
  PublicFile,
  SaveFileHandle,
} from "../src/types.js";

const state = vi.hoisted(() => ({
  // Native self-encryption stand-in: three data records followed by the DataMap record.
  encrypt: vi.fn((content: Uint8Array) => ({
    address: "33".repeat(32), blake3: "44".repeat(32), data_map_size: 100,
    chunks: [{ index: 0, dst_hash: "55".repeat(32), src_hash: "66".repeat(32), src_size: content.byteLength }],
    records: ["aa", "bb", "cc", "33"].map((byte) => ({ address: byte.repeat(32), content: content.slice(0, 1) })),
  })),
  failedSeeds: [] as string[],
  attemptedSeeds: [] as string[],
  defaultSeeds: [] as string[],
  connectWait: undefined as Promise<void> | undefined,
  hello: {
    type: "hello",
    protocol: "autonomi.web.poc.v5",
    peer_id: "ab".repeat(32),
    endpoint: { multiaddr: "/ip4/127.0.0.1/udp/24000/mock" },
    max_chunk_size: 4_194_304,
    capabilities: ["get_chunk", "put_chunk", "chunk_protocol"],
    payment: {
      chain_id: 31337,
      payment_token_address: `0x${"11".repeat(20)}`,
      payment_vault_address: `0x${"22".repeat(20)}`,
    },
  },
  networks: [] as Array<{
    endpoints: unknown;
    closed: boolean;
    freed: boolean;
    findClosest: ReturnType<typeof vi.fn>;
    openPublicFile: ReturnType<typeof vi.fn>;
    uploadRecords: ReturnType<typeof vi.fn>;
    downloadPublicFile: ReturnType<typeof vi.fn>;
    downloadPrivateFile: ReturnType<typeof vi.fn>;
    openPrivateFile: ReturnType<typeof vi.fn>;
    reconcileFailedUploadPayment: ReturnType<typeof vi.fn>;
    getPointer: ReturnType<typeof vi.fn>;
    createPointer: ReturnType<typeof vi.fn>;
    joinSwarm: ReturnType<typeof vi.fn>;
    stopSwarm: ReturnType<typeof vi.fn>;
    swarmStats: ReturnType<typeof vi.fn>;
    swarmRoomStats: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("../src/internal/runtime.js", () => {
  class NetworkClient {
    endpoints: unknown;
    closed = false;
    freed = false;
    findClosest = vi.fn(async () => ({ nodes: [], queried: [], failures: [] }));
    openPublicFile = vi.fn(async () => Promise.reject(new Error("not used")));
    uploadRecords = vi.fn();
    downloadPublicFile = vi.fn();
    downloadPrivateFile = vi.fn();
    openPrivateFile = vi.fn();
    reconcileFailedUploadPayment = vi.fn();
    getPointer = vi.fn();
    createPointer = vi.fn();
    joinSwarm = vi.fn(async () => undefined);
    stopSwarm = vi.fn();
    swarmStats = vi.fn();
    swarmRoomStats = vi.fn(() => []);

    constructor(endpoints: unknown) {
      this.endpoints = endpoints;
      state.networks.push(this);
    }

    async connect(expected?: { chain_id: number; payment_token_address: string; payment_vault_address: string }): Promise<unknown> {
      await state.connectWait;
      let last: unknown = new Error("Seed unavailable");
      for (const endpoint of this.endpoints as Array<{multiaddr: string}>) {
        state.attemptedSeeds.push(endpoint.multiaddr);
        if (state.failedSeeds.includes(endpoint.multiaddr)) continue;
        if (!state.hello.capabilities.includes("chunk_protocol")) { last = new Error("Bootstrap node does not support chunk_protocol"); continue; }
        if (expected && Object.entries(expected).some(([key, value]) => String(value).toLowerCase() !== String(state.hello.payment[key as keyof typeof state.hello.payment]).toLowerCase())) {
          last = new Error("NETWORK_MISMATCH: Authenticated payment network does not match expectedPaymentNetwork"); continue;
        }
        return { ...state.hello, endpoint };
      }
      throw last;
    }

    close(): void {
      this.closed = true;
    }
    free(): void {
      this.freed = true;
    }
  }

  return {
    initializeClientWasm: vi.fn(async (source?: unknown) => source),
    getBindings: () => ({
      mainnetNetworkDefaults: () => ({ id: "mainnet", seeds: state.defaultSeeds, payment: state.hello.payment, rpc_url: "https://rpc.example" }),
      BrowserNetworkClient: NetworkClient,
      encryptPublicFile: state.encrypt,
      recoverPointerPayment: () => ({ record: Uint8Array.of(1), proof: Uint8Array.of(2) }),
      parseWebRtcDirectMultiaddr: (endpoint: unknown) => {
        if (typeof endpoint !== "string" || !endpoint.includes("/webrtc-direct/")) {
          throw new Error("invalid WebRTC Direct multiaddress");
        }
        return { multiaddr: endpoint };
      },
    }),
  };
});

import {
  AutonomiClient,
  AutonomiError,
  UploadError,
  createManualPaymentProvider,
  SDK_LIMITS,
} from "../src/index.js";

const endpoint = "/ip4/127.0.0.1/udp/24000/webrtc-direct/mock";
const wireFile: import("../src/internal/protocol.js").CorePublicFile = {
  name: "hello.txt",
  address: "33".repeat(32),
  size: 12,
  content_type: "text/plain",
  blake3: "44".repeat(32),
  data_map_size: 100,
  chunks: [{ index: 0, dst_hash: "55".repeat(32), src_hash: "66".repeat(32), src_size: 12 }],
  replicas: 5,
};
const file: PublicFile = {
  name: "hello.txt", address: "33".repeat(32), size: 12, contentType: "text/plain",
  blake3: "44".repeat(32), dataMapSize: 100,
  chunks: [{ index: 0, dstHash: "55".repeat(32), srcHash: "66".repeat(32), srcSize: 12 }], replicas: 5,
};

/** Native batch accounting; the SDK derives file metadata from self-encryption. */
function batchResult(overrides: Record<string, unknown> = {}) {
  return { transactionHash: "0xpayment", storageCostAtto: "42", records: 4, replicas: 5, paymentMode: "single", ...overrides };
}

beforeEach(() => {
  state.encrypt.mockClear();
  state.networks.length = 0;
  state.failedSeeds.length = 0;
  state.attemptedSeeds.length = 0;
  state.defaultSeeds.length = 0;
  state.connectWait = undefined;
  state.hello.capabilities = ["get_chunk", "put_chunk", "chunk_protocol"];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: "0x7a69" })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AutonomiClient", () => {
  it("closes a cancelled bootstrap immediately and frees it after the async call settles", async () => {
    let release!: () => void;
    state.connectWait = new Promise<void>(resolve => { release = resolve; });
    const controller = new AbortController();
    const connecting = AutonomiClient.connect(endpoint, { signal: controller.signal });
    const rejected = expect(connecting).rejects.toBe("stop");
    await vi.waitFor(() => expect(state.networks).toHaveLength(1));
    controller.abort("stop");
    await rejected;
    expect(state.networks[0]!.closed).toBe(true);
    expect(state.networks[0]!.freed).toBe(false);
    release();
    await vi.waitFor(() => expect(state.networks[0]!.freed).toBe(true));
  });

  it("reports missing mainnet WebRTC seeds without dialing or accessing payment RPC", async () => {
    await expect(AutonomiClient.connect()).rejects.toMatchObject({
      code: "CONNECTION_FAILED", message: expect.stringContaining("No WebRTC bootstrap seeds configured for mainnet"),
    });
    expect(state.attemptedSeeds).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses newly populated mainnet seeds with failover", async () => {
    const second = endpoint.replace("24000", "24001");
    state.defaultSeeds.push(endpoint, second);
    state.failedSeeds.push(endpoint);
    const client = await AutonomiClient.connect({ network: "mainnet" });
    expect(state.attemptedSeeds).toEqual([endpoint, second]);
    expect(fetch).not.toHaveBeenCalled();
    client.close();
    expect(state.networks.every(n => n.closed && n.freed)).toBe(true);
  });

  it("cancels a default connection before dialing", async () => {
    state.defaultSeeds.push(endpoint);
    const controller = new AbortController();
    controller.abort("stop");
    await expect(AutonomiClient.connect({ signal: controller.signal })).rejects.toBe("stop");
    expect(state.attemptedSeeds).toEqual([]);
  });

  it("keeps an empty custom profile authoritative even when mainnet has seeds", async () => {
    state.defaultSeeds.push(endpoint);
    await expect(AutonomiClient.connect({ network: { id: "devnet", seeds: [], payment: {
      chainId: 31337, paymentTokenAddress: `0x${"11".repeat(20)}`, paymentVaultAddress: `0x${"22".repeat(20)}`,
    } } })).rejects.toMatchObject({ code: "CONNECTION_FAILED", message: expect.stringContaining("devnet") });
    expect(state.attemptedSeeds).toEqual([]);
  });

  it("validates all custom seeds before dialing a valid first seed", async () => {
    await expect(AutonomiClient.connectNetwork({ id: "mixed", seeds: [endpoint, "/ip4/127.0.0.1/udp/10000/quic"], payment: {
      chainId: 31337, paymentTokenAddress: `0x${"11".repeat(20)}`, paymentVaultAddress: `0x${"22".repeat(20)}`,
    } })).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    expect(state.attemptedSeeds).toEqual([]);
  });

  it("authenticates a direct endpoint and derives its payment network", async () => {
    const progress: string[] = [];
    const client = await AutonomiClient.connect(endpoint, {
      onProgress: ({ message }) => progress.push(message),
    });

    expect(client.connection.bootstrap.peerId).toBe("ab".repeat(32));
    expect(client.connection.bootstrapMultiaddr).toBe(endpoint);
    expect(client.connection.paymentNetwork).toEqual({
      chainId: 31337, paymentTokenAddress: state.hello.payment.payment_token_address,
      paymentVaultAddress: state.hello.payment.payment_vault_address,
    });
    expect(client.connection.bootstrap.payment).toEqual(client.connection.paymentNetwork);
    expect(fetch).not.toHaveBeenCalled();
    expect(client.connection.paymentNetwork).not.toHaveProperty("rpc_url");
    expect(state.networks[0]?.endpoints).toEqual([{ multiaddr: endpoint }]);
    expect(progress.at(-1)).toContain("Connected to authenticated peer");

    client.close();
    expect(state.networks[0]?.closed).toBe(true);
    expect(state.networks[0]?.freed).toBe(true);
    await expect(client.findClosest()).rejects.toBeInstanceOf(AutonomiError);
  });

  it("closes the pooled client when bootstrap lacks the shared storage protocol", async () => {
    state.hello.capabilities = ["get_chunk", "put_chunk"];
    await expect(AutonomiClient.connect(endpoint)).rejects.toMatchObject({
      code: "CONNECTION_FAILED", message: expect.stringContaining("chunk_protocol"),
    });
    expect(state.networks).toHaveLength(1);
    expect(state.networks[0]!.closed && state.networks[0]!.freed).toBe(true);
  });

  it("rejects bootstrap URLs instead of treating them as manifests", async () => {
    await expect(
      AutonomiClient.connect("https://network.example/browser-manifest.json"),
    ).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    expect(state.networks).toHaveLength(0);
  });

  it("isolates connection progress listener failures", async () => {
    const onProgress = vi.fn(() => {
      throw new Error("broken status UI");
    });

    const client = await AutonomiClient.connect(endpoint, { onProgress });

    expect(onProgress).toHaveBeenCalled();
    expect(client.closed).toBe(false);
    expect(state.networks[0]?.closed).toBe(false);
    client.close();
  });

  it("cancels one lookup without closing the client", async () => {
    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.findClosest.mockReturnValue(new Promise(() => undefined));
    const controller = new AbortController();

    const lookup = client.findClosest(undefined, { signal: controller.signal });
    controller.abort();

    await expect(lookup).rejects.toMatchObject({ name: "AbortError" });
    expect(state.networks[0]?.closed).toBe(false);
    state.networks[0]!.findClosest.mockResolvedValue({
      nodes: [],
      queried: [],
      failures: [],
    });
    await expect(client.findClosest("11".repeat(32))).resolves.toMatchObject({
      nodes: [],
    });
    client.close();
  });

  it("aborts active operations when the client closes", async () => {
    const client = await AutonomiClient.connect(endpoint);
    let settle!: (error: Error) => void;
    state.networks[0]!.findClosest.mockReturnValue(new Promise((_resolve, reject) => { settle = reject; }));

    const lookup = client.findClosest();
    client.close();

    await expect(lookup).rejects.toMatchObject({ name: "AbortError" });
    expect(state.networks[0]?.closed).toBe(true);
    // The lookup's Rust future still borrows the handle until the closed transport fails it.
    expect(state.networks[0]?.freed).toBe(false);
    settle(new Error("transport closed"));
    await vi.waitFor(() => expect(state.networks[0]?.freed).toBe(true));
  });

  it("forwards custom WASM to staging and terminates its worker on close", async () => {
    const workers: Array<{
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    }> = [];
    class PendingWorker {
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workers.push(this);
      }
      addEventListener(): void {}
    }
    vi.stubGlobal("Worker", PendingWorker);
    const wasm = Uint8Array.of(0, 97, 115, 109).buffer;
    const payment: PaymentProvider = {
      pay: vi.fn<PaymentProvider["pay"]>(async () => ({ totalAmount: "0" })),
    };
    const client = await AutonomiClient.connect(endpoint, { payment, wasm });

    const upload = client.upload(new Blob([Uint8Array.of(1, 2, 3)]));
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const posted = workers[0]!.postMessage.mock.calls[0]![0] as {
      wasm: ArrayBuffer;
    };
    expect(new Uint8Array(posted.wasm)).toEqual(new Uint8Array(wasm));

    client.close();

    await expect(upload).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  });

  it("delegates an in-memory upload and exposes only verified quotes to payment", async () => {
    const payment: PaymentProvider = {
      pay: vi.fn(async (_network, quotes) => ({
        transactionHash: "0xpayment",
        totalAmount: quotes[0]?.amount ?? "0",
      })),
    };
    const client = await AutonomiClient.connect(endpoint, { payment });
    const network = state.networks[0];
    expect(network).toBeDefined();
    network!.uploadRecords.mockImplementation(
      async (
        batch: { records: Array<{ address: string; size: number }> },
        paymentNetwork: unknown,
        load: (index: number) => Uint8Array,
        payForQuotes: (network: unknown, quotes: unknown) => Promise<unknown>,
      ) => {
        expect(batch.records).toHaveLength(4);
        expect(batch.records.at(-1)!.address).toBe(file.address);
        expect(load(3)).toEqual(Uint8Array.of(0));
        expect(paymentNetwork).toEqual(state.hello.payment);
        expect(paymentNetwork).not.toHaveProperty("chainId");
        await payForQuotes(paymentNetwork, [
          {
            quote: {},
            quoteHash: "55".repeat(32),
            rewardsAddress: `0x${"66".repeat(20)}`,
            amount: "42",
          },
        ]);
        return batchResult();
      },
    );

    const result = await client.upload(new Uint8Array(3_072), {
      name: "hello.txt",
      contentType: "text/plain",
    });

    const uploaded = { ...file, size: 3_072, chunks: [{ ...file.chunks[0]!, srcSize: 3_072 }] };
    expect(result.file).toEqual(uploaded);
    expect(result.records).toBe(4);
    expect(payment.pay).toHaveBeenCalledOnce();
    expect(payment.pay).toHaveBeenCalledWith(client.connection.paymentNetwork, expect.any(Array), expect.any(Object));
    expect(client.files).toContainEqual(uploaded);
    client.close();
  });

  it("reports the payment mode the native coordinator used", async () => {
    const client = await AutonomiClient.connect(endpoint, { payment: { pay: async () => ({ totalAmount: "0" }) } });
    const upload = state.networks[0]!.uploadRecords;
    upload.mockResolvedValueOnce(batchResult({ paymentMode: "merkle" }));
    await expect(client.upload(new Uint8Array(3_072), { paymentMode: "merkle" })).resolves.toMatchObject({ paymentMode: "merkle" });
    expect(upload.mock.calls[0]![7]).toBe("merkle");
    upload.mockResolvedValueOnce(batchResult());
    await expect(client.upload(new Uint8Array(3_072))).resolves.toMatchObject({ paymentMode: "single" });
    client.close();
  });

  it("uploads private bytes without their DataMap record and returns the DataMap", async () => {
    const client = await AutonomiClient.connect(endpoint, { payment: { pay: async () => ({ totalAmount: "0" }) } });
    const network = state.networks[0]!;
    network.uploadRecords.mockImplementationOnce(async (batch: { records: Array<{ address: string }>; total_records: number }) => {
      expect(batch.records.map(({ address }) => address)).toEqual(["aa", "bb", "cc"].map((byte) => byte.repeat(32)));
      expect(batch.total_records).toBe(3);
      return batchResult({ records: 3 });
    });
    const bytes = Uint8Array.of(7, 8, 9);
    const result = await client.upload(bytes, { visibility: "private", contentType: "text/plain" });
    expect(result.file).toEqual({
      name: "private-file.bin", size: 3, contentType: "text/plain", blake3: file.blake3, dataMap: Uint8Array.of(7),
      dataMapSize: file.dataMapSize, chunks: [{ ...file.chunks[0]!, srcSize: 3 }], replicas: 5,
    });
    expect(result.file).not.toHaveProperty("address");
    expect(client.files).toEqual([]);

    network.uploadRecords.mockRejectedValueOnce(new Error("quorum failed"));
    const failure = await client.upload(bytes, { visibility: "private" }).catch((error: unknown) => error);
    expect((failure as UploadError).recovery.visibility).toBe("private");
    await (failure as UploadError).recovery.discard();
    await expect(client.upload(bytes, { visibility: "secret" as never })).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    client.close();
  });

  it("downloads, saves, and opens a private file through its DataMap", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const dataMap = Uint8Array.of(0x93, 1, 2);
    const privateFile = { name: "secret.txt", size: 12, contentType: "text/plain", blake3: "", dataMap,
      dataMapSize: 3, chunks: [], replicas: 0 };
    raw.downloadPrivateFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3,
      file: { ...wireFile, name: "secret.txt", address: "ab".repeat(32) } });
    const downloaded = await client.download(privateFile, { concurrency: 3 });
    expect(raw.downloadPrivateFile).toHaveBeenCalledWith({ data_map: dataMap, name: "secret.txt", content_type: "text/plain" }, 3, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(raw.downloadPublicFile).not.toHaveBeenCalled();
    expect(downloaded.file).toMatchObject({ name: "secret.txt", size: file.size, blake3: file.blake3, dataMap });
    expect(downloaded.file).not.toHaveProperty("address");
    expect(downloaded).not.toHaveProperty("dataMapNode");
    expect(client.files).toEqual([]);

    const writable = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
    const saved = await client.downloadAndSave(privateFile, { fileHandle: { createWritable: async () => writable } });
    expect(saved.save.name).toBe("secret.txt");

    raw.openPrivateFile.mockResolvedValue({ size: 12, name: "secret.txt", contentType: "text/plain",
      readRange: vi.fn(), close: vi.fn(), free: vi.fn() });
    const reader = await client.openFile(privateFile);
    expect(raw.openPrivateFile).toHaveBeenCalledWith({ data_map: dataMap, name: "secret.txt", content_type: "text/plain" }, expect.any(Function), { streaming: false, signal: expect.any(AbortSignal) });
    expect(reader.address).toBe("");
    reader.close();

    // A bare DataMap, such as a native .datamap file, is enough to read; the core names the file.
    raw.downloadPrivateFile.mockResolvedValueOnce({ content: Uint8Array.of(1), hash: file.blake3,
      file: { ...wireFile, name: "private-file-0123456789abcdef.bin" } });
    const bare = await client.download({ dataMap });
    expect(raw.downloadPrivateFile).toHaveBeenLastCalledWith({ data_map: dataMap, name: "", content_type: "" }, undefined, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(bare.file).toMatchObject({ name: "private-file-0123456789abcdef.bin", dataMap });

    await expect(client.download({ ...privateFile, dataMap: new Uint8Array() })).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    client.close();
  });

  it("reads a manifest entry through its embedded DataMap or its public address", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const dataMap = Uint8Array.of(0x93, 1, 2);
    const embedded = { name: "photos/a.jpg", path: "photos/a.jpg", kind: "embedded" as const, address: "ab".repeat(32), dataMap };
    const publicEntry = { name: "b.pdf", kind: "public" as const, address: "cd".repeat(32) };

    raw.downloadPrivateFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3,
      file: { ...wireFile, name: "a.jpg", address: "ab".repeat(32) } });
    await client.download(embedded, { concurrency: 2 });
    // The entry's last path component names the file; no DataMap fetch happens.
    expect(raw.downloadPrivateFile).toHaveBeenCalledWith({ data_map: dataMap, name: "a.jpg", content_type: "" }, 2, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(raw.downloadPublicFile).not.toHaveBeenCalled();

    raw.downloadPublicFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
      dataMapNode: { peer_id: "77".repeat(32), native_addresses: [], reliability: 1 } });
    await client.download(publicEntry);
    expect(raw.downloadPublicFile).toHaveBeenCalledWith("cd".repeat(32), undefined, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));

    raw.openPrivateFile.mockResolvedValue({ size: 12, name: "a.jpg", contentType: "image/jpeg",
      readRange: vi.fn(), close: vi.fn(), free: vi.fn() });
    const reader = await client.openFile(embedded);
    expect(raw.openPrivateFile).toHaveBeenCalledWith({ data_map: dataMap, name: "a.jpg", content_type: "" }, expect.any(Function), { streaming: false, signal: expect.any(AbortSignal) });
    reader.close();

    const { dataMap: _withheld, ...withoutDataMap } = embedded;
    await expect(client.download(withoutDataMap)).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    client.close();
  });

  it("holds a manifest entry's download to its recorded sha256 before returning or saving it", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const content = new TextEncoder().encode("hello");
    const sha256 = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    const entry = { name: "docs/hello.txt", path: "docs/hello.txt", kind: "embedded" as const, address: "ab".repeat(32), dataMap: Uint8Array.of(0x93, 1, 2) };
    raw.downloadPrivateFile.mockImplementation(async () => ({ content: content.slice(), hash: file.blake3,
      file: { ...wireFile, name: "hello.txt", address: "ab".repeat(32) } }));
    try {
      expect((await client.download({ ...entry, sha256: sha256.toUpperCase() })).bytes).toEqual(content);

      const mismatch = { ...entry, sha256: "00".repeat(32) };
      await expect(client.download(mismatch)).rejects.toMatchObject({ code: "DOWNLOAD_FAILED",
        message: expect.stringContaining(`hello.txt does not match its manifest entry's sha256: expected ${"00".repeat(32)}, got ${sha256}`) });
      const createWritable = vi.fn();
      await expect(client.downloadAndSave(mismatch, { fileHandle: { createWritable } })).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
      expect(createWritable).not.toHaveBeenCalled();

      // A malformed claim is refused before anything is fetched.
      raw.downloadPrivateFile.mockClear();
      await expect(client.download({ ...entry, sha256: "ab".repeat(31) })).rejects.toMatchObject({ code: "INVALID_SOURCE" });
      expect(raw.downloadPrivateFile).not.toHaveBeenCalled();

      // Without WebCrypto the claim cannot be checked, so the bytes are not returned unchecked.
      const webCrypto = globalThis.crypto;
      vi.stubGlobal("crypto", { getRandomValues: <T extends ArrayBufferView>(array: T) => webCrypto.getRandomValues(array) });
      await expect(client.download({ ...entry, sha256 })).rejects.toMatchObject({ code: "DOWNLOAD_FAILED", message: expect.stringContaining("WebCrypto") });
    } finally { client.close(); }
  });

  it("pauses at verified quotes and continues after explicit payment", async () => {
    const walletPayment: PaymentProvider = {
      pay: vi.fn(async (_network, quotes) => ({
        transactionHash: "0xpayment",
        totalAmount: quotes[0]?.amount ?? "0",
      })),
    };
    let request!: ManualPaymentRequest;
    const payment = createManualPaymentProvider({
      payment: walletPayment,
      onRequest: (pending) => {
        request = pending;
      },
    });
    const client = await AutonomiClient.connect(endpoint, { payment });
    let continuedAfterPayment = false;
    state.networks[0]!.uploadRecords.mockImplementation(
      async (
        _batch: unknown,
        paymentNetwork: unknown,
        _load: unknown,
        payForQuotes: (network: unknown, quotes: unknown) => Promise<unknown>,
      ) => {
        await payForQuotes(paymentNetwork, [
          {
            quote: {},
            quoteHash: "55".repeat(32),
            rewardsAddress: `0x${"66".repeat(20)}`,
            amount: "42",
          },
        ]);
        continuedAfterPayment = true;
        return batchResult();
      },
    );

    const upload = client.upload(new Uint8Array(3_072));
    await vi.waitFor(() => expect(request?.status).toBe("pending"));
    expect(continuedAfterPayment).toBe(false);
    expect(walletPayment.pay).not.toHaveBeenCalled();

    await request.pay();
    await expect(upload).resolves.toMatchObject({ storageCostAtto: "42" });
    expect(continuedAfterPayment).toBe(true);
    client.close();
  });

  it("returns verified bytes as both Uint8Array and Blob", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const bytes = Uint8Array.of(1, 2, 3);
    state.networks[0]!.downloadPublicFile.mockResolvedValue({
      content: bytes,
      hash: file.blake3,
      file: wireFile,
      dataMapNode: {
        peer_id: "77".repeat(32),
        native_addresses: [],
        reliability: 1,
      },
    });

    const result = await client.download(file.address);
    expect(result.bytes).toEqual(bytes);
    expect(result.blob.type).toBe("text/plain");
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(bytes);
    client.close();
  });

  it("selects a save destination before starting the download", async () => {
    const events: string[] = [];
    const writable = {
      write: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
    };
    const handle: SaveFileHandle = {
      name: "selected.txt",
      createWritable: vi.fn(async () => writable),
    };
    const showSaveFilePicker = vi.fn(async () => {
      events.push("picker");
      return handle;
    });
    vi.stubGlobal("window", { showSaveFilePicker });

    const client = await AutonomiClient.connect(endpoint);
    const bytes = Uint8Array.of(1, 2, 3);
    state.networks[0]!.downloadPublicFile.mockImplementation(async () => {
      events.push("download");
      return {
        content: bytes,
        hash: file.blake3,
        file: wireFile,
        dataMapNode: {
          peer_id: "77".repeat(32),
          native_addresses: [],
          reliability: 1,
        },
      };
    });

    const result = await client.downloadAndSave(file);

    expect(events).toEqual(["picker", "download"]);
    expect(showSaveFilePicker).toHaveBeenCalledWith({ suggestedName: file.name });
    expect(writable.write).toHaveBeenCalledWith(result.download.blob);
    expect(writable.close).toHaveBeenCalledOnce();
    expect(result.save).toEqual({ method: "file-picker", name: "selected.txt" });
    client.close();
  });

  it("uses a previously selected file handle without opening the picker", async () => {
    const writable = {
      write: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
    };
    const fileHandle: SaveFileHandle = {
      createWritable: vi.fn(async () => writable),
    };
    const showSaveFilePicker = vi.fn();
    vi.stubGlobal("window", { showSaveFilePicker });

    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.downloadPublicFile.mockResolvedValue({
      content: Uint8Array.of(1, 2, 3),
      hash: file.blake3,
      file: wireFile,
      dataMapNode: {
        peer_id: "77".repeat(32),
        native_addresses: [],
        reliability: 1,
      },
    });

    const result = await client.downloadAndSave(file.address, { fileHandle });

    expect(showSaveFilePicker).not.toHaveBeenCalled();
    expect(fileHandle.createWritable).toHaveBeenCalledOnce();
    expect(result.save).toEqual({ method: "file-picker", name: file.name });
    client.close();
  });

  it("falls back to an ordinary download when the picker lacks activation", async () => {
    const events: string[] = [];
    const securityError = new Error("User activation is required");
    securityError.name = "SecurityError";
    const showSaveFilePicker = vi.fn(async () => {
      events.push("picker");
      throw securityError;
    });
    vi.stubGlobal("window", { showSaveFilePicker });

    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.downloadPublicFile.mockImplementation(async () => {
      events.push("download");
      return {
        content: Uint8Array.of(1, 2, 3),
        hash: file.blake3,
        file: wireFile,
        dataMapNode: {
          peer_id: "77".repeat(32),
          native_addresses: [],
          reliability: 1,
        },
      };
    });

    const anchor = {
      href: "",
      download: "",
      hidden: false,
      click: vi.fn(),
      remove: vi.fn(),
    };
    const append = vi.fn();
    vi.stubGlobal("document", {
      createElement: vi.fn(() => anchor),
      body: { append },
    });
    const createObjectURL = vi.fn(() => "blob:download");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.stubGlobal(
      "setTimeout",
      vi.fn((callback: () => void) => {
        callback();
        return 1;
      }),
    );

    const result = await client.downloadAndSave(file.address);

    expect(events).toEqual(["picker", "download"]);
    expect(showSaveFilePicker).toHaveBeenCalledWith({});
    expect(result.save).toEqual({ method: "download", name: file.name });
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(append).toHaveBeenCalledWith(anchor);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:download");
    client.close();
  });

  it("does not start downloading when the user cancels the save picker", async () => {
    const abortError = new Error("The user aborted a request");
    abortError.name = "AbortError";
    vi.stubGlobal("window", {
      showSaveFilePicker: vi.fn(async () => {
        throw abortError;
      }),
    });

    const client = await AutonomiClient.connect(endpoint);

    await expect(client.downloadAndSave(file)).rejects.toBe(abortError);
    expect(state.networks[0]!.downloadPublicFile).not.toHaveBeenCalled();
    client.close();
  });

  it("requires a payment provider before doing upload work", async () => {
    const client = await AutonomiClient.connect(endpoint);
    await expect(client.upload(new Uint8Array(3_072))).rejects.toMatchObject({
      code: "PAYMENT_REQUIRED",
    });
    expect(state.networks[0]!.uploadRecords).not.toHaveBeenCalled();
    client.close();
  });
});

describe("connection snapshots", () => {
  it("rejects an invalid node-advertised chain identity without fetching an RPC", async () => {
    const previous = state.hello.payment.chain_id;
    state.hello.payment.chain_id = -1;
    try {
      await expect(AutonomiClient.connect(endpoint)).rejects.toMatchObject({ code: "CONNECTION_FAILED" });
      expect(state.networks).toHaveLength(1);
      expect(state.networks[0]!.closed && state.networks[0]!.freed).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally { state.hello.payment.chain_id = previous; }
  });

  it("preserves cancellation before connection setup", async () => {
    const controller = new AbortController();
    controller.abort("cancel connection");
    await expect(AutonomiClient.connect(endpoint, { signal: controller.signal })).rejects.toBe("cancel connection");
    expect(fetch).not.toHaveBeenCalled();
    expect(state.networks).toEqual([]);
  });

  it("exposes frozen metadata and files without leaking operational configuration", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const before = client.connection;
    expect(Object.isFrozen(before)).toBe(true);
    expect(Object.isFrozen(before.paymentNetwork)).toBe(true);
    expect(Object.isFrozen(before.bootstrap.endpoint)).toBe(true);
    expect(() => Object.assign(before.paymentNetwork, { rpc_url: "https://wrong.example" })).toThrow();
    state.networks[0]!.downloadPublicFile.mockResolvedValue({
      content: Uint8Array.of(1), hash: file.blake3, file: { ...wireFile },
      dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 },
    });
    const downloaded = await client.download(file.address);
    Object.assign(downloaded.file, { name: "changed by caller" });
    expect(client.files[0]!.name).toBe(file.name);
    expect(before.files).toHaveLength(0);
    expect(client.connection.files).toHaveLength(1);
    expect(Object.isFrozen(client.files[0]!.chunks)).toBe(true);
    client.close();
  });
});

describe("structured operation progress", () => {
  it("correlates overlapping uploads and reports measured completion", async () => {
    const events: import("../src/types.js").ProgressEvent[] = [];
    const client = await AutonomiClient.connect(endpoint, {
      payment: { pay: async () => ({ totalAmount: "0" }) },
      onProgress: (event) => events.push(event),
    });
    state.networks[0]!.uploadRecords.mockImplementation(async (_batch, _network, _load, _pay, report) => {
      report("An opaque Rust diagnostic");
      await Promise.resolve();
      return batchResult({ storageCostAtto: "0" });
    });
    await Promise.all([
      client.upload(Uint8Array.of(1, 2, 3), { name: "first" }),
      client.upload(Uint8Array.of(2, 3, 4), { name: "second" }),
    ]);
    const uploads = events.filter((event) => event.operation === "upload");
    const ids = new Set(uploads.map((event) => event.operationId));
    expect(ids.size).toBe(2);
    for (const id of ids) {
      const group = uploads.filter((event) => event.operationId === id);
      expect(group[0]!.phase).toBe("preparing");
      expect(group.at(-1)).toMatchObject({ phase: "complete", completed: 3, total: 3, unit: "bytes" });
      expect(Object.isFrozen(group[0])).toBe(true);
    }
    client.close();
  });
  it("checks abort after notifying listeners before starting upload work", async () => {
    const client = await AutonomiClient.connect(endpoint, { payment: { pay: async () => ({ totalAmount: "0" }) } });
    const controller = new AbortController();
    await expect(client.upload(Uint8Array.of(1, 2, 3), {
      signal: controller.signal, onProgress: () => controller.abort(),
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(state.networks[0]!.uploadRecords).not.toHaveBeenCalled();
    client.close();
  });
});

const recoveryQuotes = [
  { quote: {}, quoteHash: "55".repeat(32), rewardsAddress: `0x${"66".repeat(20)}`, amount: "40" },
  { quote: {}, quoteHash: "77".repeat(32), rewardsAddress: `0x${"66".repeat(20)}`, amount: "2" },
];
const successfulUpload = batchResult();
const recoveryPayment = (): PaymentProvider => ({
  pay: vi.fn<PaymentProvider["pay"]>(async (_network, quotes) => ({
    transactionHash: "0xpayment",
    totalAmount: quotes.reduce((sum, quote) => sum + BigInt(quote.amount), 0n).toString(),
  })),
});
function paidThenFailed(network: (typeof state.networks)[number]) {
  network.uploadRecords.mockImplementationOnce(async (_batch, paymentNetwork, _load, pay) => {
    await pay(paymentNetwork, recoveryQuotes);
    throw new Error("storage quorum failed after payment");
  });
}

describe("upload recovery", () => {
  it("retains immutable receipts and retries owned bytes without paying twice", async () => {
    const payment = recoveryPayment();
    const client = await AutonomiClient.connect(endpoint, { payment });
    const network = state.networks[0]!;
    paidThenFailed(network);
    const bytes = Uint8Array.of(1, 2, 3);
    const failure = await client.upload(bytes).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UploadError);
    const recovery = (failure as UploadError).recovery;
    expect(client.pendingUploads).toEqual([recovery]);
    await recovery.settled;
    bytes.fill(9);
    expect(recovery.payments[0]!.receipt.totalAmount).toBe("42");
    expect(Object.isFrozen(recovery.payments[0]!.quotes[0])).toBe(true);
    network.uploadRecords.mockImplementationOnce(async (_batch, paymentNetwork, _load, pay) => {
      expect(state.encrypt).toHaveBeenLastCalledWith(Uint8Array.of(1, 2, 3));
      expect(await pay(paymentNetwork, recoveryQuotes)).toMatchObject({ transactionHash: "0xpayment", totalAmount: "42" });
      return successfulUpload;
    });
    const result = await client.resumeUpload(recovery);
    expect(payment.pay).toHaveBeenCalledOnce();
    expect(result.payments).toHaveLength(1);
    expect(result.storageCostAtto).toBe("42");
    expect(recovery.status).toBe("completed");
    expect(client.pendingUploads).toEqual([]);
    client.close();
  });
  it("requires explicit authorization for new quotes and includes every payment in the result", async () => {
    const payment = recoveryPayment();
    const client = await AutonomiClient.connect(endpoint, { payment });
    const network = state.networks[0]!;
    paidThenFailed(network);
    await expect(client.upload(Uint8Array.of(1, 2, 3))).rejects.toBeInstanceOf(UploadError);
    const recovery = client.pendingUploads[0]!;
    const changed = [{ ...recoveryQuotes[0]!, quoteHash: "88".repeat(32), amount: "43" }];
    network.uploadRecords.mockImplementation(async (_batch, paymentNetwork, _load, pay) => {
      await pay(paymentNetwork, changed);
      return successfulUpload;
    });
    await expect(client.resumeUpload(recovery)).rejects.toMatchObject({ code: "RECOVERY_PAYMENT_REQUIRED", recovery });
    expect(payment.pay).toHaveBeenCalledOnce();
    const result = await client.resumeUpload(recovery, { payment });
    expect(payment.pay).toHaveBeenCalledTimes(2);
    expect(result.payments).toHaveLength(2);
    expect(result.storageCostAtto).toBe("85");
    client.close();
  });
  it("reuses a payment covering only the remaining subset of quotes", async () => {
    const payment = recoveryPayment();
    const client = await AutonomiClient.connect(endpoint, { payment });
    const network = state.networks[0]!;
    paidThenFailed(network);
    await expect(client.upload(Uint8Array.of(1, 2, 3))).rejects.toBeInstanceOf(UploadError);
    network.uploadRecords.mockImplementationOnce(async (_batch, paymentNetwork, _load, pay) => {
      expect(await pay(paymentNetwork, [recoveryQuotes[1]!])).toMatchObject({ transactionHash: "0xpayment", totalAmount: "2" });
      return successfulUpload;
    });
    const result = await client.resumeUpload(client.pendingUploads[0]!);
    expect(result.storageCostAtto).toBe("42");
    expect(payment.pay).toHaveBeenCalledOnce();
    client.close();
  });
  it("captures a payment confirming after cancellation and resumes on a replacement client", async () => {
    let confirm!: (receipt: { transactionHash: string; totalAmount: string }) => void;
    const payment: PaymentProvider = { pay: vi.fn<PaymentProvider["pay"]>(() => new Promise((resolve) => { confirm = resolve; })) };
    const client = await AutonomiClient.connect(endpoint, { payment });
    paidThenFailed(state.networks[0]!);
    const controller = new AbortController();
    const upload = client.upload(Uint8Array.of(1, 2, 3), { signal: controller.signal });
    const failure = expect(upload).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(payment.pay).toHaveBeenCalledOnce());
    controller.abort(); await failure;
    const recovery = client.pendingUploads[0]!;
    expect(recovery.status).toBe("settling");
    expect(recovery.payments).toEqual([]);
    client.close();
    const replacement = await AutonomiClient.connect(endpoint);
    state.networks[1]!.uploadRecords.mockImplementation(async (_batch, paymentNetwork, _load, pay) => {
      await pay(paymentNetwork, recoveryQuotes); return successfulUpload;
    });
    const resumed = replacement.resumeUpload(recovery);
    await Promise.resolve();
    expect(state.networks[1]!.uploadRecords).not.toHaveBeenCalled();
    confirm({ transactionHash: "0xpayment", totalAmount: "42" });
    await expect(resumed).resolves.toMatchObject({ storageCostAtto: "42" });
    expect(recovery.payments).toHaveLength(1);
    expect(payment.pay).toHaveBeenCalledOnce();
    expect(client.pendingUploads).toEqual([]);
    replacement.close();
  });
  it("returns a late successful upload without sending its records again", async () => {
    const client = await AutonomiClient.connect(endpoint, { payment: recoveryPayment() });
    const network = state.networks[0]!;
    let complete!: (result: typeof successfulUpload) => void;
    network.uploadRecords.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
    const controller = new AbortController();
    const upload = client.upload(Uint8Array.of(1, 2, 3), { signal: controller.signal });
    const failure = expect(upload).rejects.toMatchObject({ name: "AbortError" });
    controller.abort(); await failure;
    const recovery = client.pendingUploads[0]!;
    complete(successfulUpload);
    await recovery.settled;
    await expect(client.resumeUpload(recovery)).resolves.toMatchObject({ file: { address: file.address, size: 3 }, records: 4 });
    expect(network.uploadRecords).toHaveBeenCalledOnce();
    client.close();
  });
  it("prevents concurrent resumes and makes discard idempotent", async () => {
    const client = await AutonomiClient.connect(endpoint, { payment: recoveryPayment() });
    const network = state.networks[0]!;
    paidThenFailed(network);
    await expect(client.upload(Uint8Array.of(1, 2, 3))).rejects.toBeInstanceOf(UploadError);
    const recovery = client.pendingUploads[0]!;
    let fail!: (error: Error) => void;
    network.uploadRecords.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const first = client.resumeUpload(recovery);
    const failure = expect(first).rejects.toBeInstanceOf(UploadError);
    await vi.waitFor(() => expect(network.uploadRecords).toHaveBeenCalledTimes(2));
    await expect(client.resumeUpload(recovery)).rejects.toMatchObject({ code: "UPLOAD_IN_PROGRESS" });
    await expect(recovery.discard()).rejects.toMatchObject({ code: "UPLOAD_IN_PROGRESS" });
    fail(new Error("network unavailable")); await failure;
    await recovery.discard(); await recovery.discard();
    expect(recovery.status).toBe("discarded");
    expect(client.pendingUploads).toEqual([]);
    await expect(client.resumeUpload(recovery)).rejects.toMatchObject({ code: "INVALID_SOURCE" });
    client.close();
  });
});

it("cancels a resume waiting for settlement without claiming or discarding its input", async () => {
  const client = await AutonomiClient.connect(endpoint, { payment: recoveryPayment() });
  const network = state.networks[0]!;
  let fail!: (error: Error) => void;
  network.uploadRecords.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const firstController = new AbortController();
  const upload = client.upload(Uint8Array.of(1, 2, 3), { signal: firstController.signal });
  const failed = expect(upload).rejects.toMatchObject({ name: "AbortError" });
  firstController.abort(); await failed;
  const recovery = client.pendingUploads[0]!;
  const controller = new AbortController();
  const resumed = client.resumeUpload(recovery, { signal: controller.signal });
  const cancelled = expect(resumed).rejects.toMatchObject({ name: "AbortError" });
  controller.abort(); await cancelled;
  expect(network.uploadRecords).toHaveBeenCalledOnce();
  expect(recovery.status).toBe("settling");
  fail(new Error("original operation stopped"));
  await recovery.settled;
  expect(recovery.status).toBe("ready");
  await recovery.discard();
  client.close();
});

it.each([
  { chainId: 1 },
  { paymentTokenAddress: `0x${"aa".repeat(20)}` },
  { paymentVaultAddress: `0x${"bb".repeat(20)}` },
])("rejects authenticated metadata outside the application's network policy: %o", async (changed) => {
  const expectedPaymentNetwork = { chainId: state.hello.payment.chain_id,
    paymentTokenAddress: state.hello.payment.payment_token_address,
    paymentVaultAddress: state.hello.payment.payment_vault_address, ...changed };
  await expect(AutonomiClient.connect(endpoint, { expectedPaymentNetwork })).rejects.toMatchObject({ code: "NETWORK_MISMATCH" });
  expect(state.networks).toHaveLength(1);
  expect(state.networks[0]!.closed && state.networks[0]!.freed).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it("copies the expected identity before setup and connects without an RPC", async () => {
  const expectedPaymentNetwork = { chainId: state.hello.payment.chain_id,
    paymentTokenAddress: state.hello.payment.payment_token_address.toUpperCase(),
    paymentVaultAddress: state.hello.payment.payment_vault_address };
  const client = await AutonomiClient.connect(endpoint, { expectedPaymentNetwork,
    onProgress: () => { expectedPaymentNetwork.chainId = 1; },
  });
  expect(client.connection.paymentNetwork.chainId).toBe(31337);
  expect(fetch).not.toHaveBeenCalled();
  client.close();
});

it("rejects an incomplete network policy before initializing a connection", async () => {
  await expect(AutonomiClient.connect(endpoint, {
    // @ts-expect-error A pinned network includes both contracts, not only the chain.
    expectedPaymentNetwork: { chainId: 1 },
  })).rejects.toMatchObject({ code: "INVALID_SOURCE" });
  expect(state.networks).toHaveLength(0);
});

describe("terminal operation events", () => {
  it("emits a single failure with the promise's error for early validation", async () => {
    const client = await AutonomiClient.connect(endpoint);
    for (const run of [
      (onProgress: import("../src/types.js").ProgressListener) => client.upload(Uint8Array.of(1, 2, 3), { onProgress }),
      (onProgress: import("../src/types.js").ProgressListener) => client.download(file, { concurrency: 0, onProgress }),
    ]) {
      const events: import("../src/types.js").ProgressEvent[] = [];
      const error = await run((event) => events.push(event)).catch((error: unknown) => error);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: "failed", error });
    }
    client.close();
    const onProgress = vi.fn();
    await expect(client.findClosest(file.address, { onProgress })).rejects.toMatchObject({ code: "CLIENT_CLOSED" });
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: expect.objectContaining({ code: "CLIENT_CLOSED" }) }));
  });

  it("reports cancellation with direct recovery ownership and ignores late diagnostics", async () => {
    const events: import("../src/types.js").ProgressEvent[] = [];
    const client = await AutonomiClient.connect(endpoint, { payment: recoveryPayment(), onProgress: (event) => events.push(event) });
    let rejectWork!: (error: unknown) => void;
    let diagnostic!: (message: string) => void;
    state.networks[0]!.uploadRecords.mockImplementation((_batch, _network, _load, _pay, report) => {
      diagnostic = report;
      return new Promise((_resolve, reject) => { rejectWork = reject; });
    });
    const uploading = client.upload(Uint8Array.of(1, 2, 3));
    const rejected = expect(uploading).rejects.toMatchObject({ name: "AbortError" });
    client.close();
    await rejected;
    const terminal = events.filter((event) => event.operation === "upload" && event.status !== "running");
    expect(terminal).toHaveLength(1);
    const recovery = client.pendingUploads[0]!;
    expect(terminal[0]).toMatchObject({ status: "cancelled", operationId: recovery.id, recovery });
    diagnostic("late progress");
    expect(events.filter((event) => event.message === "late progress")).toEqual([]);
    rejectWork(new Error("network closed"));
    await recovery.discard();
  });

  it("correlates download and save children with one successful parent", async () => {
    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.downloadPublicFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
      dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
    const events: import("../src/types.js").ProgressEvent[] = [];
    const writable = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
    await client.downloadAndSave(file, { parentOperationId: "application-task", onProgress: (event) => events.push(event),
      fileHandle: { createWritable: async () => writable } });
    const terminals = events.filter((event) => event.status !== "running");
    expect(terminals.map((event) => event.operation)).toEqual(["download", "save", "download-and-save"]);
    expect(terminals.every((event) => event.status === "succeeded")).toBe(true);
    const parent = terminals[2]!;
    expect(parent.parentOperationId).toBe("application-task");
    expect(terminals.slice(0, 2).map((event) => event.parentOperationId)).toEqual([parent.operationId, parent.operationId]);
    client.close();
  });

  it("primes playback for media when a media source is created, unless told not to", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks.at(-1)!;
    const readRange = vi.fn(async () => new Uint8Array());
    raw.openPublicFile.mockResolvedValue({ size: 50_000_000, name: "movie.mp4", contentType: "video/mp4", readRange, close: vi.fn(), free: vi.fn() });
    const worker = { scriptURL: "https://app.example/autonomi-stream-sw.js" } as ServiceWorker;
    const registration = { scope: "https://app.example/", active: worker, installing: null, waiting: null, update: vi.fn(), unregister: vi.fn() } as unknown as ServiceWorkerRegistration;
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("location", { href: "https://app.example/player", origin: "https://app.example" });
    vi.stubGlobal("navigator", { serviceWorker: {
      getRegistrations: vi.fn(async () => [registration]), getRegistration: vi.fn(async () => registration),
      register: vi.fn(async () => registration), ready: Promise.resolve(registration), controller: worker,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } });
    try {
      const source = await client.createMediaSource(file.address);
      await Promise.resolve();
      expect(readRange.mock.calls).toEqual([
        [0, SDK_LIMITS.mediaPrimeHeadBytes, { signal: expect.any(AbortSignal) }],
        [50_000_000 - SDK_LIMITS.mediaPrimeTailBytes, SDK_LIMITS.mediaPrimeTailBytes, { signal: expect.any(AbortSignal) }],
      ]);
      source.close();

      readRange.mockClear();
      const silent = await client.createMediaSource(file.address, { primePlayback: false });
      await Promise.resolve();
      expect(readRange).not.toHaveBeenCalled();
      silent.close();

      readRange.mockClear();
      raw.openPublicFile.mockResolvedValue({ size: 50_000_000, name: "report.pdf", contentType: "application/pdf", readRange, close: vi.fn(), free: vi.fn() });
      const document = await client.createMediaSource(file.address);
      await Promise.resolve();
      expect(readRange).not.toHaveBeenCalled();
      document.close();
    } finally {
      vi.unstubAllGlobals();
      client.close();
    }
  });

  it("installs the media worker while the reader opens, and primes before the worker is ready", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks.at(-1)!;
    const readRange = vi.fn(async () => new Uint8Array());
    let opened!: (reader: unknown) => void;
    raw.openPublicFile.mockReturnValue(new Promise((resolve) => { opened = resolve; }));
    const worker = { scriptURL: "https://app.example/autonomi-stream-sw.js" } as ServiceWorker;
    const registration = { scope: "https://app.example/", active: worker, installing: null, waiting: null, update: vi.fn(), unregister: vi.fn() } as unknown as ServiceWorkerRegistration;
    let registrations!: (value: ServiceWorkerRegistration[]) => void;
    const getRegistrations = vi.fn(() => new Promise<ServiceWorkerRegistration[]>((resolve) => { registrations = resolve; }));
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("location", { href: "https://app.example/player", origin: "https://app.example" });
    vi.stubGlobal("navigator", { serviceWorker: {
      getRegistrations, getRegistration: vi.fn(async () => registration),
      register: vi.fn(async () => registration), ready: Promise.resolve(registration), controller: worker,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const creating = client.createMediaSource(file.address);
      await settle();
      // Both started: neither the worker nor the reader waits for the other.
      expect(getRegistrations).toHaveBeenCalledOnce();
      expect(raw.openPublicFile).toHaveBeenCalledWith(expect.anything(), expect.any(Function), { streaming: false, signal: expect.any(AbortSignal) });
      opened({ size: 50_000_000, name: "movie.mp4", contentType: "video/mp4", readRange, close: vi.fn(), free: vi.fn() });
      await settle();
      // The head and tail are being read while the worker is still installing.
      expect(readRange.mock.calls).toEqual([
        [0, SDK_LIMITS.mediaPrimeHeadBytes, { signal: expect.any(AbortSignal) }],
        [50_000_000 - SDK_LIMITS.mediaPrimeTailBytes, SDK_LIMITS.mediaPrimeTailBytes, { signal: expect.any(AbortSignal) }],
      ]);
      registrations([registration]);
      const source = await creating;
      expect(source.url).toContain("https://app.example/__autonomi_stream/");
      source.close();
    } finally {
      vi.unstubAllGlobals();
      client.close();
    }
  });

  it("aborts its priming reads when a media setup is cancelled while the worker installs", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks.at(-1)!;
    const signals: AbortSignal[] = [];
    const readRange = vi.fn((_start: number, _length: number, options?: { signal?: AbortSignal }) => {
      if (options?.signal) signals.push(options.signal);
      return new Promise<Uint8Array>(() => undefined);
    });
    raw.openPublicFile.mockResolvedValue({ size: 50_000_000, name: "movie.mp4", contentType: "video/mp4", readRange, close: vi.fn(), free: vi.fn() });
    const worker = { scriptURL: "https://app.example/autonomi-stream-sw.js" } as ServiceWorker;
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("location", { href: "https://app.example/player", origin: "https://app.example" });
    vi.stubGlobal("navigator", { serviceWorker: {
      getRegistrations: vi.fn(() => new Promise<ServiceWorkerRegistration[]>(() => undefined)),
      getRegistration: vi.fn(), register: vi.fn(), ready: new Promise(() => undefined), controller: worker,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } });
    try {
      const controller = new AbortController();
      const creating = client.createMediaSource(file.address, { signal: controller.signal });
      await vi.waitFor(() => expect(readRange).toHaveBeenCalledTimes(2));
      expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
      controller.abort();
      await expect(creating).rejects.toMatchObject({ name: "AbortError" });
      expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    } finally {
      vi.unstubAllGlobals();
      client.close();
    }
  });

  it("reports a failed media worker once the reader has opened, and closes the reader", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks.at(-1)!;
    const close = vi.fn();
    let opened!: (reader: unknown) => void;
    raw.openPublicFile.mockReturnValue(new Promise((resolve) => { opened = resolve; }));
    // No service worker support: the worker fails at once, while the reader is opening.
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {});
    try {
      let settled = false;
      const creating = client.createMediaSource(file.address).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 0));
      // The open-file step ends before the media step that started it.
      expect(settled).toBe(false);
      opened({ size: 50_000_000, name: "movie.mp4", contentType: "video/mp4", readRange: vi.fn(async () => new Uint8Array()), close, free: vi.fn() });
      await expect(creating).rejects.toMatchObject({ code: "MEDIA_FAILED" });
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      client.close();
    }
  });

  it("ends both media setup and its open-file child when opening fails", async () => {
    const events: import("../src/types.js").ProgressEvent[] = [];
    const onProgress = (event: import("../src/types.js").ProgressEvent) => events.push(event);
    const client = await AutonomiClient.connect(endpoint, { onProgress });
    events.length = 0;
    await expect(client.createMediaSource(file, { onProgress })).rejects.toMatchObject({ code: "OPEN_FILE_FAILED" });
    // Media opens a plain reader: streaming mode delayed the first frame (ADR-0003).
    expect(state.networks.at(-1)!.openPublicFile).toHaveBeenCalledWith(expect.anything(), expect.any(Function), { streaming: false, signal: expect.any(AbortSignal) });
    const terminal = events.filter((event) => event.status !== "running");
    expect(terminal.map((event) => event.operation)).toEqual(["open-file", "media"]);
    expect(terminal[0]!.parentOperationId).toBe(terminal[1]!.operationId);
    expect(terminal.every((event) => event.status === "failed")).toBe(true);
    client.close();
  });

  it("reports a cancelled connection even when its signal was already aborted", async () => {
    const controller = new AbortController(); controller.abort("stop");
    const onProgress = vi.fn();
    await expect(AutonomiClient.connect(endpoint, { onProgress, signal: controller.signal })).rejects.toBe("stop");
    expect(onProgress).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled", error: "stop" }));
  });
});

it("fails the composed operation when saving fails after a successful download", async () => {
  const client = await AutonomiClient.connect(endpoint);
  state.networks[0]!.downloadPublicFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
    dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
  const events: import("../src/types.js").ProgressEvent[] = [];
  const error = await client.downloadAndSave(file, { onProgress: (event) => events.push(event),
    fileHandle: { createWritable: async () => { throw new Error("disk full"); } },
  }).catch((error: unknown) => error);
  const terminal = events.filter((event) => event.status !== "running");
  expect(terminal.map((event) => [event.operation, event.status])).toEqual([
    ["download", "succeeded"], ["save", "failed"], ["download-and-save", "failed"],
  ]);
  expect(terminal[1]).toMatchObject({ error });
  expect(terminal[2]).toMatchObject({ error });
  client.close();
});

it("translates public file metadata into the existing wire format for downloads and readers", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const raw = state.networks[0]!;
  const rawNode = { peer_id: "77".repeat(32), native_addresses: ["/native"], reliability: 1, webrtc_direct: { multiaddr: endpoint } };
  raw.downloadPublicFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile, dataMapNode: rawNode });
  const downloaded = await client.download(file);
  expect(raw.downloadPublicFile).toHaveBeenCalledWith({ address: file.address, name: file.name, content_type: file.contentType }, undefined, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(downloaded.file).toEqual(file);
  expect(downloaded.dataMapNode).toEqual({ peerId: rawNode.peer_id, nativeAddresses: ["/native"], reliability: 1, webrtcDirect: { multiaddr: endpoint } });
  expect(downloaded.file).not.toHaveProperty("content_type");
  expect(client.connection.bootstrap).not.toHaveProperty("peer_id");
  expect(client.connection.bootstrap.maxChunkSize).toBe(state.hello.max_chunk_size);
  raw.openPublicFile.mockResolvedValue({ size: file.size, name: file.name, contentType: file.contentType,
    readRange: vi.fn(), close: vi.fn(), free: vi.fn() });
  const reader = await client.openFile(file);
  expect(raw.openPublicFile).toHaveBeenCalledWith({ address: file.address, name: file.name, content_type: file.contentType }, expect.any(Function), { streaming: false, signal: expect.any(AbortSignal) });
  reader.close();
  raw.findClosest.mockResolvedValue({ nodes: [rawNode], queried: ["peer"], failures: [{ peerId: "failed-peer", message: "timeout" }] } as never);
  expect(await client.findClosest(file.address)).toEqual({ nodes: [downloaded.dataMapNode], queried: ["peer"], failures: [{ peerId: "failed-peer", message: "timeout" }] });
  client.close();
});

it("rejects unsupported file sizes before copying, staging, or opening the network", async () => {
  const client = await AutonomiClient.connect(endpoint, { payment: recoveryPayment() });
  const tooSmall = new Uint8Array(SDK_LIMITS.minFileBytes - 1);
  const copy = vi.spyOn(tooSmall, "slice");
  await expect(client.upload(tooSmall)).rejects.toMatchObject({ code: "INVALID_SOURCE" });
  expect(copy).not.toHaveBeenCalled();
  const tooLarge = new Blob(["abc"]);
  Object.defineProperty(tooLarge, "size", { value: SDK_LIMITS.maxFileBytes + 1 });
  await expect(client.upload(tooLarge)).rejects.toMatchObject({ code: "INVALID_SOURCE" });
  expect(state.networks[0]!.uploadRecords).not.toHaveBeenCalled();
  expect(state.networks[0]!.downloadPublicFile).not.toHaveBeenCalled();
  expect(state.networks[0]!.openPublicFile).not.toHaveBeenCalled();
  expect(client.pendingUploads).toEqual([]);
  client.close();
});

it("accepts the advertised concurrency bounds and rejects values outside them", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const download = state.networks[0]!.downloadPublicFile;
  download.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
    dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
  for (const concurrency of [SDK_LIMITS.downloadConcurrency.min, SDK_LIMITS.downloadConcurrency.max]) {
    await client.download(file, { concurrency });
    expect(download).toHaveBeenLastCalledWith({ address: file.address, name: file.name, content_type: file.contentType }, concurrency, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  }
  for (const concurrency of [SDK_LIMITS.downloadConcurrency.min - 1, SDK_LIMITS.downloadConcurrency.max + 1, 1.5, NaN, Infinity]) {
    await expect(client.download(file, { concurrency })).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
  }
  expect(download).toHaveBeenCalledTimes(2);
  for (const options of [{}, { concurrency: "auto" as const }]) {
    await client.download(file, options);
    expect(download).toHaveBeenLastCalledWith({ address: file.address, name: file.name, content_type: file.contentType }, undefined, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  }
  client.close();
});

it("derives read size from the DataMap rather than a supplied descriptor", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const download = state.networks[0]!.downloadPublicFile;
  download.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
    dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
  await client.download({ ...file, size: Number.MAX_SAFE_INTEGER, chunks: [], blake3: "invalid hint" });
  expect(download).toHaveBeenCalledWith({ address: file.address, name: file.name, content_type: file.contentType }, undefined, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  client.close();
});

it("forwards memory budgets and cancellation to both core download paths", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const raw = state.networks[0]!;
  for (const [source, download] of [[file, raw.downloadPublicFile], [{ dataMap: Uint8Array.of(1) }, raw.downloadPrivateFile]] as const) {
    let coreSignal!: AbortSignal;
    download.mockImplementation((_file, _cap, _progress, options) => {
      expect(options.maxMemoryBytes).toBe(64 * 1024 * 1024);
      coreSignal = options.signal;
      return new Promise((_resolve, reject) => coreSignal.addEventListener("abort", () => reject(coreSignal.reason), { once: true }));
    });
    const controller = new AbortController();
    const pending = client.download(source, { maxMemoryBytes: 64 * 1024 * 1024, signal: controller.signal });
    controller.abort("cancel core transfer");
    await expect(pending).rejects.toBe("cancel core transfer");
    expect(coreSignal.aborted).toBe(true);
    expect(client.closed).toBe(false);
  }
  raw.downloadPublicFile.mockClear();
  for (const maxMemoryBytes of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(client.download(file, { maxMemoryBytes })).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
  }
  expect(raw.downloadPublicFile).not.toHaveBeenCalled();
  client.close();
});

it("snapshots only the downloaded byte view in its Blob", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const bytes = Uint8Array.of(9, 1, 2, 3, 8).subarray(1, 4);
  state.networks[0]!.downloadPublicFile.mockResolvedValue({ content: bytes, hash: file.blake3, file: wireFile,
    dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
  const result = await client.download(file);
  bytes.fill(0);
  expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
  client.close();
});

for (const withSubmission of [false, true]) it(`journals malformed wallet evidence before validation (submission: ${withSubmission})`, async () => {
  const receipt = { transactionHash: `0x${"ab".repeat(32)}`, totalAmount: "wrong" };
  const provider: PaymentProvider = { pay: vi.fn(async (_network, _quotes, context) => {
    if (withSubmission) context.submitted({ ...receipt, wait: async () => ({ status: "confirmed", receipt }) });
    return receipt;
  }) };
  const client = await AutonomiClient.connect(endpoint, { payment: provider });
  const evidence: unknown[] = [];
  state.networks[0]!.uploadRecords.mockImplementation(async (...args: unknown[]) => {
    const pay = args[3] as (network: unknown, quotes: unknown, persist: (value: unknown) => Promise<void>) => Promise<unknown>;
    return pay(state.hello.payment, recoveryQuotes, async value => { evidence.push(value); });
  });
  try {
    await expect(client.upload(new Uint8Array(100))).rejects.toBeInstanceOf(UploadError);
    expect(evidence).toContainEqual(expect.objectContaining(receipt));
    expect(provider.pay).toHaveBeenCalledTimes(1);
  } finally { client.close(); }
});

for (const outcome of ["kept", "failed"] as const) it(`has the wallet wait until an upload's broadcast is journaled (write ${outcome})`, async () => {
  const receipt = { transactionHash: `0x${"cd".repeat(32)}`, totalAmount: "42" };
  const order: string[] = [];
  let finishWrite!: () => void;
  const provider: PaymentProvider = { pay: vi.fn(async (_network, _quotes, context) => {
    const waiting = context.submitted({ ...receipt, wait: async () => ({ status: "confirmed", receipt }) });
    order.push("broadcast reported");
    setTimeout(() => { order.push("write settled"); finishWrite(); }, 0);
    await waiting;
    order.push("wallet resumed");
    return receipt;
  }) };
  const client = await AutonomiClient.connect(endpoint, { payment: provider });
  state.networks[0]!.uploadRecords.mockImplementation(async (...args: unknown[]) => {
    const pay = args[3] as (network: unknown, quotes: unknown, persist: (value: unknown) => Promise<void>) => Promise<unknown>;
    let writes = 0;
    await pay(state.hello.payment, recoveryQuotes, async () => {
      // Only the broadcast's write is held; the receipt's is not.
      if (writes++ > 0) return;
      await new Promise<void>((resolve) => { finishWrite = resolve; });
      if (outcome === "failed") throw new Error("storage full");
    });
    return successfulUpload;
  });
  try {
    const upload = client.upload(new Uint8Array(100));
    // The journal's failure, not the wallet's, fails the payment, as the core does too.
    await (outcome === "kept" ? expect(upload).resolves.toMatchObject({ storageCostAtto: "42" }) : expect(upload).rejects.toBeInstanceOf(UploadError));
    expect(order).toEqual(["broadcast reported", "write settled", "wallet resumed"]);
  } finally { client.close(); }
});

it("fails over between trusted seeds and retains the complete profile for lookup", async () => {
  const second = endpoint.replace("24000", "24001");
  state.failedSeeds.push(endpoint);
  const profile = { id: "test", seeds: [endpoint, second], payment: {
    chainId: state.hello.payment.chain_id,
    paymentTokenAddress: state.hello.payment.payment_token_address,
    paymentVaultAddress: state.hello.payment.payment_vault_address,
  } };
  const client = await AutonomiClient.connectNetwork(profile);
  try {
    expect(state.attemptedSeeds).toEqual([endpoint, second]);
    expect(client.connection.bootstrapMultiaddr).toBe(second);
    expect(state.networks.at(-1)!.endpoints).toEqual(profile.seeds.map(multiaddr => ({ multiaddr })));
    expect(state.networks).toHaveLength(1);
    expect(state.networks[0]!.freed).toBe(false);
  } finally { client.close(); }
});

it("rejects every seed with a payment identity outside the bundled profile", async () => {
  await expect(AutonomiClient.connectNetwork({ id: "wrong-chain", seeds: [endpoint, endpoint.replace("24000", "24001")], payment: {
    chainId: 1, paymentTokenAddress: state.hello.payment.payment_token_address,
    paymentVaultAddress: state.hello.payment.payment_vault_address,
  } })).rejects.toThrow(/does not match/);
  expect(state.attemptedSeeds).toHaveLength(2);
  expect(state.networks).toHaveLength(1);
  expect(state.networks[0]!.closed && state.networks[0]!.freed).toBe(true);
});

it("delegates failed payment reconciliation to Rust and awaits durable persistence", async () => {
  const payment = { pay: vi.fn() };
  const client = await AutonomiClient.connect(endpoint, { payment });
  const attempt = { submissions: [{ transactionHash: "0x123" }] };
  const resolution = { status: "reverted" as const, transactionHashes: ["0x123"], evidence: { finalized: true } };
  let persisted = false;
  const verifyFailure = vi.fn(async () => resolution);
  const onCheckpoint = vi.fn(async () => {
    await Promise.resolve();
    persisted = true;
  });
  state.networks[0]!.reconcileFailedUploadPayment.mockImplementation(async (checkpoint, verify, save) => {
    expect(checkpoint).toBe("original journal");
    expect(await verify(attempt, "native scope")).toEqual(resolution);
    await save("reconciled journal");
    return "reconciled journal";
  });
  await expect(client.reconcileFailedUploadPayment("original journal", { verifyFailure, onCheckpoint }))
    .resolves.toBe("reconciled journal");
  expect(verifyFailure).toHaveBeenCalledExactlyOnceWith(attempt, "native scope");
  expect(onCheckpoint).toHaveBeenCalledExactlyOnceWith("reconciled journal");
  expect(persisted).toBe(true);
  expect(payment.pay).not.toHaveBeenCalled();
  expect(state.networks[0]!.uploadRecords).not.toHaveBeenCalled();
  client.close();
});

it("propagates native verification and persistence failures without authorizing payment", async () => {
  const client = await AutonomiClient.connect(endpoint);
  for (const reason of ["reverted transaction hashes must cover every journaled transaction", "disk full"]) {
    state.networks[0]!.reconcileFailedUploadPayment.mockRejectedValueOnce(new Error(reason));
    await expect(client.reconcileFailedUploadPayment("original journal", {
      verifyFailure: () => ({ status: "notSubmitted", evidence: { walletRequest: "never started" } }),
      onCheckpoint: vi.fn(),
    })).rejects.toThrow(reason);
  }
  expect(state.networks[0]!.uploadRecords).not.toHaveBeenCalled();
  client.close();
});


describe("streamAndSave", () => {
  function rawReader() {
    return { size: 3, name: "file.bin", contentType: "application/octet-stream", close: vi.fn(), free: vi.fn(), readRange: vi.fn(),
      pipeTo: vi.fn(async (destination: WritableStream<Uint8Array>, options: { onProgress: (written: number, total: number) => void }) => {
        const writer = destination.getWriter();
        try { await writer.write(Uint8Array.of(1, 2, 3)); options.onProgress(3, 3); await writer.close(); }
        finally { writer.releaseLock(); }
        return { bytesWritten: 3, hash: "verified" };
      }) };
  }
  it("chooses a picker before opening, streams verified bytes and closes its reader", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const reader = rawReader();
    raw.openPublicFile.mockResolvedValue(reader);
    const write = vi.fn();
    const picker = vi.fn(async () => {
      expect(raw.openPublicFile).not.toHaveBeenCalled();
      return { name: "chosen.bin", createWritable: async () => new WritableStream({ write }) };
    });
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    const events: import("../src/types.js").ProgressEvent[] = [];
    expect(await client.streamAndSave(file, { onProgress: event => events.push(event) })).toEqual({ name: "chosen.bin", method: "file-picker", bytesWritten: 3, hash: "verified" });
    expect(write.mock.calls[0]![0]).toEqual(Uint8Array.of(1, 2, 3));
    expect(raw.downloadPublicFile).not.toHaveBeenCalled();
    expect(reader.close).toHaveBeenCalledOnce();
    expect(reader.free).toHaveBeenCalledOnce();
    expect(events.filter(e => e.operation === "stream-and-save" && e.status !== "running")).toHaveLength(1);
    client.close();
  });

  it("streams a private manifest entry into a caller destination", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const reader = rawReader();
    raw.openPrivateFile.mockResolvedValue(reader);
    const write = vi.fn();
    const result = await client.streamAndSave({ kind: "embedded", name: "dir/private.bin", address: file.address, dataMap: Uint8Array.of(1) }, { destination: new WritableStream({ write }) });
    expect(result).toMatchObject({ name: "private.bin", method: "stream" });
    expect(raw.openPublicFile).not.toHaveBeenCalled();
    expect(raw.downloadPrivateFile).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    client.close();
  });

  it("fails before opening when no streaming destination is available", async () => {
    const client = await AutonomiClient.connect(endpoint);
    vi.stubGlobal("window", {});
    await expect(client.streamAndSave(file)).rejects.toMatchObject({ code: "SAVE_FAILED" });
    expect(state.networks[0]!.openPublicFile).not.toHaveBeenCalled();
    client.close();
  });

  it("aborts a writable that arrives after cancellation and releases the reader", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const reader = rawReader();
    state.networks[0]!.openPublicFile.mockResolvedValue(reader);
    let release!: (value: WritableStream<Uint8Array>) => void;
    const controller = new AbortController();
    const creating = vi.fn(() => new Promise<WritableStream<Uint8Array>>(resolve => { release = resolve; }));
    const saving = client.streamAndSave(file, { fileHandle: { createWritable: creating }, signal: controller.signal });
    await vi.waitFor(() => expect(creating).toHaveBeenCalledOnce());
    controller.abort();
    await expect(saving).rejects.toMatchObject({ name: "AbortError" });
    const abort = vi.fn();
    release(new WritableStream({ abort }));
    await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce());
    expect(reader.close).toHaveBeenCalledOnce();
    expect(reader.pipeTo).not.toHaveBeenCalled();
    client.close();
  });

  it("names saves from normalized addresses and never from an empty name", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    raw.downloadPublicFile.mockResolvedValue({ content: Uint8Array.of(1), hash: file.blake3, file: wireFile,
      dataMapNode: { peer_id: "aa".repeat(32), native_addresses: [], reliability: 1 } });
    await client.download(file);
    raw.openPublicFile.mockImplementation(async () => rawReader());
    raw.openPrivateFile.mockImplementation(async () => rawReader());
    const known = await client.streamAndSave(`0X${file.address.toUpperCase()}`, { destination: new WritableStream() });
    expect(known.name).toBe(file.name);
    const unnamed = await client.streamAndSave({ dataMap: Uint8Array.of(1), name: "" }, { destination: new WritableStream() });
    expect(unnamed.name).toBe("autonomi-file");
    client.close();
  });

  it("reports a destination write failure as a save failure", async () => {
    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.openPublicFile.mockResolvedValue(rawReader());
    const full = new DOMException("The disk is full", "QuotaExceededError");
    const saving = client.streamAndSave(file, { destination: new WritableStream({ write: () => { throw full; } }) });
    await expect(saving).rejects.toMatchObject({ code: "SAVE_FAILED", cause: full });
    client.close();
  });

  // The SDK cannot tell a file its picker created from an existing empty file
  // the user chose, so a failed save deletes neither.
  it("leaves the picked file in place when the save fails before writing", async () => {
    for (const size of [0, 5]) {
      const client = await AutonomiClient.connect(endpoint);
      state.networks.at(-1)!.openPublicFile.mockRejectedValue(new Error("no route to the DataMap"));
      const remove = vi.fn(async () => undefined);
      vi.stubGlobal("window", { showSaveFilePicker: async () => ({ name: "movie.mp4", getFile: async () => ({ size }), remove,
        createWritable: async () => new WritableStream() }) });
      await expect(client.streamAndSave(file)).rejects.toMatchObject({ code: "OPEN_FILE_FAILED" });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(remove).not.toHaveBeenCalled();
      client.close();
    }
  });

  it("aborts the picked file's writable after a transfer failure and leaves the file in place", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const reader = rawReader();
    reader.pipeTo.mockImplementation(async (destination: WritableStream<Uint8Array>) => {
      const writer = destination.getWriter();
      await writer.write(Uint8Array.of(1));
      void writer.abort(new Error("record unavailable"));
      writer.releaseLock();
      throw new Error("record unavailable");
    });
    state.networks[0]!.openPublicFile.mockResolvedValue(reader);
    const remove = vi.fn(async () => undefined);
    const abort = vi.fn();
    vi.stubGlobal("window", { showSaveFilePicker: async () => ({ name: "movie.mp4", getFile: async () => ({ size: 0 }), remove,
      createWritable: async () => new WritableStream({ abort }) }) });
    await expect(client.streamAndSave(file)).rejects.toMatchObject({ code: "OPEN_FILE_FAILED" });
    await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(remove).not.toHaveBeenCalled();
    client.close();
  });
});

it("leaves an empty picked file in place when a buffered download fails", async () => {
  const remove = vi.fn(async () => undefined);
  vi.stubGlobal("window", { showSaveFilePicker: async () => ({ name: "archive.bin", getFile: async () => ({ size: 0 }), remove,
    createWritable: vi.fn() }) });
  const client = await AutonomiClient.connect(endpoint);
  state.networks[0]!.downloadPublicFile.mockRejectedValue(new Error("record unavailable"));
  await expect(client.downloadAndSave(file)).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(remove).not.toHaveBeenCalled();
  client.close();
});

it("applies the default buffered-download budget", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const download = state.networks[0]!.downloadPublicFile;
  download.mockRejectedValue(new Error("file exceeds the memory budget"));
  await expect(client.download(file)).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
  expect(download.mock.calls[0]![3]).toMatchObject({ maxMemoryBytes: SDK_LIMITS.defaultDownloadMemoryBytes });
  expect(SDK_LIMITS.defaultDownloadMemoryBytes).toBe(1_000_000_000);
  client.close();
});

it("shuts the transport on close and frees the handle once an in-flight download settles", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const raw = state.networks[0]!;
  let finish!: (error: Error) => void;
  raw.downloadPublicFile.mockReturnValue(new Promise((_resolve, reject) => { finish = reject; }));
  const pending = client.download(file);
  await vi.waitFor(() => expect(raw.downloadPublicFile).toHaveBeenCalledOnce());
  client.close();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(raw.closed).toBe(true);
  expect(raw.freed).toBe(false);
  finish(new Error("transport closed"));
  await vi.waitFor(() => expect(raw.freed).toBe(true));
  await expect(client.findClosest()).rejects.toMatchObject({ code: "CLIENT_CLOSED" });
});


it("retains the network until an in-flight pointer read settles after cancellation", async () => {
  const client = await AutonomiClient.connect(endpoint);
  const raw = state.networks[0]!;
  let release!: (value: null) => void;
  raw.getPointer.mockReturnValue(new Promise<null>(resolve => { release = resolve; }));
  const controller = new AbortController();
  const pending = client.getPointer(file.address, { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  client.close();
  // A read needs no transport after close; only the borrowed handle waits.
  expect(raw.closed).toBe(true);
  expect(raw.freed).toBe(false);
  release(null);
  await vi.waitFor(() => expect(raw.freed).toBe(true));
});

it("closing before the wallet is invoked stops a pointer write without payment", async () => {
  const payment: PaymentProvider = { pay: vi.fn() };
  const client = await AutonomiClient.connect(endpoint, { payment });
  const raw = state.networks[0]!;
  let release!: () => void;
  const checkpoint = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
  raw.createPointer.mockImplementation(async (_seed, _target, _kind, network, pay, { onPrepared }) => {
    await onPrepared("signed plan");
    return pay(network, [{ quote: {}, quoteHash: "aa", rewardsAddress: "bb", amount: "1" }]);
  });
  const pending = client.createPointer({ ownerSeed: new Uint8Array(32), kind: "chunk", target: file.address, onCheckpoint: checkpoint });
  await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  client.close();
  expect(raw.closed).toBe(true);
  await expect(pending).rejects.toMatchObject({ name: "AbortError", checkpoint: undefined });
  release();
  // Closing rejected the write and freed its handle at once; only the
  // checkpoint it paused on lands now. Let everything chained to that run
  // first, so a wallet call made once it lands would be seen.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(payment.pay).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(raw.freed).toBe(true));
});

it("settles and persists a submitted pointer payment when the client closes", async () => {
  let release!: () => void;
  const checkpoint = vi.fn();
  const payment: PaymentProvider = { pay: vi.fn(async (_n, _q, context) => {
    const receipt = { transactionHash: `0x${"12".repeat(32)}`, totalAmount: "1" };
    context.submitted({ ...receipt, wait: async () => ({ status: "confirmed", receipt }) });
    await new Promise<void>(resolve => { release = resolve; });
    return receipt;
  }) };
  const client = await AutonomiClient.connect(endpoint, { payment });
  const raw = state.networks[0]!;
  raw.createPointer.mockImplementation(async (_seed, _target, _kind, network, pay, { onPrepared, onPaid }) => {
    await onPrepared("signed plan");
    await pay(network, [{ quote: {}, quoteHash: "aa", rewardsAddress: "bb", amount: "1" }]);
    await onPaid({ record: Uint8Array.of(1), proof: Uint8Array.of(2) });
    return { pointer: { address: file.address, counter: "0", kind: "chunk", kindTag: 0, target: file.address, stateId: file.address }, storageCostAtto: "1" };
  });
  const pending = client.createPointer({ ownerSeed: new Uint8Array(32), kind: "chunk", target: file.address, onCheckpoint: checkpoint });
  await vi.waitFor(() => expect(payment.pay).toHaveBeenCalledOnce());
  client.close();
  expect(raw.closed).toBe(false);
  // Sharing stops at once all the same: only the transport waits for the write.
  expect(raw.stopSwarm).toHaveBeenCalledOnce();
  release();
  await expect(pending).resolves.toMatchObject({ pointer: { counter: "0" } });
  expect(raw.closed).toBe(true);
  expect(raw.freed).toBe(true);
  expect(JSON.parse(checkpoint.mock.calls.at(-1)![0])).toMatchObject({ paid: { record: "AQ==", proof: "Ag==" } });
});

describe("swarm", () => {
  // The core's SwarmStats and RoomStats (ant-core src/swarm), as the WASM serialises them.
  const coreDiscovery = {
    lookups: 1, announces: 2, announces_failed: 3, announces_timed_out: 4, announces_refused: 5,
    bytes_sent: 6, bytes_received: 7, offers_made: 8, offers_delivered: 9, offers_received: 10,
    answers_sent: 11, answers_received: 12, channels_opened: 13, links_proven: 14, links_failed: 15,
  };
  const coreStats = {
    records_from_peers: 16, bytes_from_peers: 17, records_rejected: 18, asks_busy: 19, asks_missing: 20,
    asks_failed: 21, records_served: 22, bytes_served: 23, links: 24, rooms: 25,
    reads_held: 32, reads_not_offered: 33, reads_links_full: 34, reads_receiving_full: 35, reads_hidden: 36,
    refused_missing: 37, refused_busy_link: 38, refused_busy_reading: 39, refused_busy_uploads: 40,
    discovery: coreDiscovery,
  };
  const coreRoom = {
    tag: "ab12", records_from_peers: 26, bytes_from_peers: 27, records_rejected: 28, records_served: 29,
    bytes_served: 30, links: 31, open_links: ["sha-256 AB:CD"], open_link_peers: [{ fingerprint: "sha-256 AB:CD", peer: "ef34" }],
  };

  it("reports the swarm's totals with every core counter, in camelCase, frozen", async () => {
    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.swarmStats.mockReturnValue(coreStats);
    const stats = client.swarmStats();
    expect(stats).toEqual({
      recordsFromPeers: 16, bytesFromPeers: 17, recordsRejected: 18, asksBusy: 19, asksMissing: 20,
      asksFailed: 21, recordsServed: 22, bytesServed: 23, links: 24, rooms: 25,
      readsHeld: 32, readsNotOffered: 33, readsLinksFull: 34, readsReceivingFull: 35, readsHidden: 36,
      refusedMissing: 37, refusedBusyLink: 38, refusedBusyReading: 39, refusedBusyUploads: 40,
      discovery: {
        lookups: 1, announces: 2, announcesFailed: 3, announcesTimedOut: 4, announcesRefused: 5,
        bytesSent: 6, bytesReceived: 7, offersMade: 8, offersDelivered: 9, offersReceived: 10,
        answersSent: 11, answersReceived: 12, channelsOpened: 13, linksProven: 14, linksFailed: 15,
      },
    });
    expect(Object.isFrozen(stats)).toBe(true);
    expect(Object.isFrozen(stats.discovery)).toBe(true);
    client.close();
  });

  it("reports each room's counts, links and the peers they reach", async () => {
    const client = await AutonomiClient.connect(endpoint);
    state.networks[0]!.swarmRoomStats.mockReturnValue([coreRoom]);
    const rooms = client.swarmRoomStats();
    expect(rooms).toEqual([{
      tag: "ab12", recordsFromPeers: 26, bytesFromPeers: 27, recordsRejected: 28, recordsServed: 29,
      bytesServed: 30, links: 31, openLinks: ["sha-256 AB:CD"], openLinkPeers: [{ fingerprint: "sha-256 AB:CD", peer: "ef34" }],
    }]);
    expect(Object.isFrozen(rooms)).toBe(true);
    expect(Object.isFrozen(rooms[0]!.openLinkPeers[0])).toBe(true);
    client.close();
  });

  it("joins a public file's room by address or by file and reports the operation", async () => {
    const events: Array<{ operation: string; status: string }> = [];
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    await expect(client.joinSwarm(`0x${file.address.toUpperCase()}`, { onProgress: (event) => events.push(event) })).resolves.toBeUndefined();
    await client.joinSwarm(file);
    expect(raw.joinSwarm.mock.calls).toEqual([
      [file.address, { signal: expect.any(AbortSignal) }],
      [file.address, { signal: expect.any(AbortSignal) }],
    ]);
    expect(events.at(-1)).toMatchObject({ operation: "swarm", status: "succeeded" });
    client.close();
  });

  it("cancels the core's join with the caller's signal and keeps the network until the join settles", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    let release!: () => void;
    let seen: AbortSignal | undefined;
    raw.joinSwarm.mockImplementationOnce((_address: string, options?: { signal?: AbortSignal }) => {
      seen = options?.signal;
      return new Promise<void>((resolve) => { release = resolve; });
    });
    const controller = new AbortController();
    const pending = client.joinSwarm(file.address, { signal: controller.signal });
    await vi.waitFor(() => expect(raw.joinSwarm).toHaveBeenCalledOnce());
    expect(seen?.aborted).toBe(false);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    // The core's join sees the cancellation, so it can stop before it joins.
    expect(seen?.aborted).toBe(true);
    client.close();
    expect(raw.closed).toBe(true);
    expect(raw.freed).toBe(false);
    release();
    await vi.waitFor(() => expect(raw.freed).toBe(true));
  });

  it("cancels the core's open with the caller's signal, so a cancelled open joins no room", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    let seen: AbortSignal | undefined;
    raw.openPublicFile.mockImplementationOnce((_file: unknown, _report: unknown, options?: { signal?: AbortSignal }) => {
      seen = options?.signal;
      return new Promise(() => undefined);
    });
    const controller = new AbortController();
    const pending = client.openFile(file.address, { signal: controller.signal });
    await vi.waitFor(() => expect(raw.openPublicFile).toHaveBeenCalledOnce());
    expect(seen?.aborted).toBe(false);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(seen?.aborted).toBe(true);
    client.close();
  });

  it("cancels a join in flight when the client closes", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    let seen: AbortSignal | undefined;
    raw.joinSwarm.mockImplementationOnce((_address: string, options?: { signal?: AbortSignal }) => {
      seen = options?.signal;
      return new Promise<void>(() => undefined);
    });
    const pending = client.joinSwarm(file.address);
    await vi.waitFor(() => expect(raw.joinSwarm).toHaveBeenCalledOnce());
    client.close();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(seen?.aborted).toBe(true);
  });

  it("fails a join with SWARM_FAILED, keeps its cause, and honours cancellation", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    const cause = new Error("no node hosts rooms");
    raw.joinSwarm.mockRejectedValueOnce(cause);
    await expect(client.joinSwarm(file.address)).rejects.toMatchObject({ code: "SWARM_FAILED", cause });
    const controller = new AbortController();
    controller.abort();
    await expect(client.joinSwarm(file.address, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(raw.joinSwarm).toHaveBeenCalledOnce();
    client.close();
  });

  it("refuses every swarm call once the client is closed", async () => {
    const client = await AutonomiClient.connect(endpoint);
    const raw = state.networks[0]!;
    client.close();
    expect(() => client.swarmStats()).toThrow(expect.objectContaining({ code: "CLIENT_CLOSED" }));
    expect(() => client.swarmRoomStats()).toThrow(expect.objectContaining({ code: "CLIENT_CLOSED" }));
    await expect(client.joinSwarm(file.address)).rejects.toMatchObject({ code: "CLIENT_CLOSED" });
    expect(raw.swarmStats).not.toHaveBeenCalled();
    expect(raw.joinSwarm).not.toHaveBeenCalled();
  });
});
