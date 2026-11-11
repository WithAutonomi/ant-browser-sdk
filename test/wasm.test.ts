import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { corePublicFile, publicFileFromCore, swarmStatsFromCore, type CoreSwarmStats } from "../src/internal/protocol.js";
import { encryptPublicFile, parseBrowserManifest } from "../src/wasm/ant_core.js";
import * as wasmBindings from "../src/wasm/ant_core.js";
import { AutonomiClient, getNetworkDefaults, initializeWasm, SDK_LIMITS } from "../src/index.js";
import { getBindings, type RawNetworkClient } from "../src/internal/runtime.js";
import { resumePointer } from "../src/pointers.js";

describe("packaged Rust/WASM boundary", () => {
  it("ships the network client without standalone node clients or transport test seams", async () => {
    expect(wasmBindings.BrowserNetworkClient.prototype.connect).toBeTypeOf("function");
    const bytes = await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url));
    const module = await WebAssembly.compile(bytes);
    const exports = [...Object.keys(wasmBindings), ...WebAssembly.Module.exports(module).map(value => value.name)];
    expect(exports.filter(name => /browsernodeclient|browsernodesession|testnodesession|test_connect_node|^test_|^BrowserTest/i.test(name))).toEqual([]);
  });
  it("exposes shared mainnet payment defaults with no QUIC seeds or network requests", async () => {
    await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const defaults = await getNetworkDefaults();
      expect(defaults).toMatchObject({ id: "mainnet", payment: { chainId: 42161 }, rpcUrl: "https://arb1.arbitrum.io/rpc" });
      for (const seed of defaults.seeds) {
        expect(getBindings().parseWebRtcDirectMultiaddr(seed).multiaddr).toBe(seed);
      }
      expect(defaults.payment.paymentTokenAddress).toMatch(/^0x[0-9a-f]{40}$/);
      expect(defaults.payment.paymentVaultAddress).toMatch(/^0x[0-9a-f]{40}$/);
      expect(Object.isFrozen(defaults.seeds)).toBe(true);
      expect(Object.isFrozen(defaults.payment)).toBe(true);
      if (defaults.seeds.length === 0) {
        await expect(AutonomiClient.connect()).rejects.toMatchObject({ code: "CONNECTION_FAILED", message: expect.stringContaining("No WebRTC bootstrap seeds") });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); }
  });
  it("loads the checked-in module and validates WebRTC Direct multiaddresses", async () => {
    const bytes = await readFile(
      new URL("../src/wasm/ant_core_bg.wasm", import.meta.url),
    );
    await initializeWasm(bytes);
    const parse = getBindings().parseWebRtcDirectMultiaddr;
    const parsed = parse(endpoint("AA".repeat(32), 0xbb));

    expect(parsed.multiaddr).toContain("/webrtc-direct/");
    expect(() => parse("https://network.example/bootstrap.json")).toThrow();
  });
});

function endpoint(peerId: string, certificateByte: number): string {
  const multihash = Uint8Array.from([
    0x12,
    0x20,
    ...Array(32).fill(certificateByte),
  ]);
  const certificate = `u${Buffer.from(multihash).toString("base64url")}`;
  return `/ip4/127.0.0.1/udp/24000/webrtc-direct/certhash/${certificate}/p2p/${peerId}`;
}

it("round-trips camelCase file metadata through the packaged Rust manifest validator", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const encrypted = encryptPublicFile(new Uint8Array(3_072));
  const descriptor = { name: "file.bin", size: 3_072, content_type: "application/octet-stream", replicas: 5,
    address: encrypted.address, blake3: encrypted.blake3, data_map_size: encrypted.data_map_size, chunks: encrypted.chunks };
  const sdkFile = publicFileFromCore(descriptor);
  const manifest = parseBrowserManifest({ version: 6, network_id: "api-contract-test",
    endpoints: [{ multiaddr: endpoint("ab".repeat(32), 0xbb) }],
    payment: { chain_id: 31337, payment_token_address: `0x${"11".repeat(20)}`, payment_vault_address: `0x${"22".repeat(20)}` },
    files: [corePublicFile(sdkFile)],
  });
  expect(manifest.files[0]).toEqual(descriptor);
  expect(sdkFile.chunks[0]).toHaveProperty("dstHash");
});

it("validates descriptors beyond 4 GiB and 1024 chunks without allocating file content", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  expect(() => encryptPublicFile(new Uint8Array(SDK_LIMITS.minFileBytes - 1))).toThrow();
  const encrypted = encryptPublicFile(new Uint8Array(SDK_LIMITS.minFileBytes));
  expect(encrypted.chunks).toHaveLength(3);
  const chunkSize = 4 * 1024 * 1024;
  const descriptor = { name: "large.bin", size: 1030 * chunkSize, content_type: "application/octet-stream", replicas: 5,
    address: encrypted.address, blake3: encrypted.blake3, data_map_size: encrypted.data_map_size,
    chunks: Array.from({ length: 1030 }, (_, index) => ({ ...encrypted.chunks[0], index, src_size: chunkSize })) };
  const manifest = { version: 6, network_id: "api-limits-test",
    endpoints: [{ multiaddr: endpoint("ab".repeat(32), 0xbb) }],
    payment: { chain_id: 31337, payment_token_address: `0x${"11".repeat(20)}`, payment_vault_address: `0x${"22".repeat(20)}` },
    files: [descriptor],
  };
  expect(parseBrowserManifest(manifest).files[0].size).toBe(1030 * chunkSize);
  descriptor.size++;
  expect(() => parseBrowserManifest(manifest)).toThrow();
});

it("ships writable streaming and validates download budgets and abort signals in the core", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  expect(wasmBindings.BrowserFileReader.prototype.pipeTo).toBeTypeOf("function");
  const client = new (getBindings().BrowserNetworkClient)([{ multiaddr: endpoint("ab".repeat(32), 0xbb) }]);
  try {
    await expect(client.downloadPublicFile("cd".repeat(32), undefined, undefined, { maxMemoryBytes: -1 })).rejects.toContain("memory budget");
    const controller = new AbortController();
    controller.abort("cancel before network");
    await expect(client.downloadPublicFile("cd".repeat(32), undefined, undefined, { signal: controller.signal })).rejects.toBe("cancel before network");
  } finally { client.close(); client.free(); }
});

it("ships provenance matching the bundled production WASM", async () => {
  const metadata = JSON.parse(await readFile(new URL("../src/wasm/source.json", import.meta.url), "utf8"));
  const bytes = await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url));
  expect(metadata.wasmSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  expect(metadata.revision).toMatch(/^[0-9a-f]{40}$/);
  expect(metadata.features).toEqual(["browser-wasm"]);
  expect(metadata.defaultFeatures).toBe(false);
});

it("accepts the reader options the SDK passes to the packaged core", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const client = new (getBindings().BrowserNetworkClient)([{ multiaddr: endpoint("ab".repeat(32), 0xbb) }]);
  try {
    // The core parses options before any network request; a mismatched shape is a type error.
    await expect(client.openPublicFile("cd".repeat(32), undefined, true as never)).rejects.toThrow(/invalid type/);
    for (const options of [{ streaming: true }, { streaming: false }]) {
      await expect(client.openPublicFile("cd".repeat(32), undefined, options)).rejects.not.toThrow(/invalid type/);
    }
  } finally {
    client.close();
    client.free();
  }
});

it("records the licence notices produced with the bundled production WASM", async () => {
  const metadata = JSON.parse(await readFile(new URL("../src/wasm/source.json", import.meta.url), "utf8"));
  const sha256 = async (path: string) =>
    createHash("sha256").update(await readFile(new URL(`../${path}`, import.meta.url))).digest("hex");
  expect(await sha256("src/wasm/THIRD-PARTY-NOTICES.txt")).toBe(metadata.noticesSha256);
  expect(await sha256("src/wasm/RUST-STD-COPYRIGHT.html")).toBe(metadata.rustStdCopyrightSha256);
  expect(await sha256("scripts/third_party_notices/generate.py")).toBe(metadata.noticesGeneratorSha256);
  expect(await sha256("scripts/third_party_notices/config.toml")).toBe(metadata.noticesConfigSha256);
});

it("uses the packaged native validator for failed payment reconciliation", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const client = new (getBindings().BrowserNetworkClient)([{ multiaddr: endpoint("ab".repeat(32), 0xbb) }]);
  const verify = vi.fn();
  const persist = vi.fn();
  // MessagePack { plans: {}, proofs: {} }: no pending payment to reconcile.
  const checkpoint = JSON.stringify({ scope: "empty-test-journal", state: "82a5706c616e7380a670726f6f667380" });
  try {
    await expect(client.reconcileFailedUploadPayment(checkpoint, verify, persist)).rejects.toBe("no pending payment");
    expect(verify).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  } finally {
    client.close();
    client.free();
  }
});


it("rebuilds the exact paid pointer proof from a real devnet checkpoint without network access", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  // Captured from production WASM on the isolated 2026-10-15 devnet. Contains
  // signed public records/quotes and a local Anvil receipt, never an owner seed.
  // The core's checkpoint was re-encoded on 2026-10-19 into the layout of
  // ant-client bab6beb (base64url record, base64url MessagePack plan) from the
  // same signed record and plan; the receipt and paid state are as captured.
  const fixture = JSON.parse(gunzipSync(await readFile(new URL("./fixtures/pointer-payment-devnet.json.gz", import.meta.url))).toString());
  const [transactionHash] = Object.values(fixture.receipt.transactionHashes as Record<string, string>);
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    // A keyed receipt, and the single hash a wallet or its submission reports.
    for (const receipt of [fixture.receipt, { transactionHash, totalAmount: fixture.receipt.totalAmount }]) {
      const recovered = getBindings().recoverPointerPayment(fixture.prepared, receipt) as { record: Uint8Array; proof: Uint8Array };
      expect(Array.from(recovered.record)).toEqual(fixture.paid.record);
      expect(Array.from(recovered.proof)).toEqual(fixture.paid.proof);
    }
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});

it("resumes a real devnet checkpoint through the packaged core and stores the exact paid proof", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const fixture = JSON.parse(gunzipSync(await readFile(new URL("./fixtures/pointer-payment-devnet.json.gz", import.meta.url))).toString());
  const network = { chainId: 31337, paymentTokenAddress: `0x${"11".repeat(20)}`, paymentVaultAddress: `0x${"22".repeat(20)}` };
  const [[quoteHash, transactionHash]] = Object.entries(fixture.receipt.transactionHashes as Record<string, string>) as [[string, string]];
  const quotes = [{ quote: {}, quoteHash, rewardsAddress: `0x${"33".repeat(20)}`, amount: fixture.receipt.totalAmount }];
  const checkpoint = JSON.stringify({ version: 1, network, prepared: fixture.prepared, quotes, submissions: [{ transactionHash, totalAmount: fixture.receipt.totalAmount }] });
  const storePaidPointer = vi.fn(async () => ({ address: "ab".repeat(32), counter: "0", kind: "chunk", kindTag: 0, target: "cd".repeat(32), stateId: "ef".repeat(32) }));
  const persisted: string[] = [];
  await resumePointer({ storePaidPointer } as unknown as RawNetworkClient, network, checkpoint, {
    payment: { pay: vi.fn(), recover: vi.fn(async () => fixture.receipt) },
    onCheckpoint: (value) => { persisted.push(value); },
  }, vi.fn());
  const [record, proof] = storePaidPointer.mock.calls[0] as unknown as [Uint8Array, Uint8Array];
  expect(Array.from(record)).toEqual(fixture.paid.record);
  expect(Array.from(proof)).toEqual(fixture.paid.proof);
  // Base64 keeps the paid proof far smaller than a JSON byte array.
  expect(persisted.at(-1)!.length).toBeLessThan(checkpoint.length + JSON.stringify(fixture.paid).length / 2);
});

it("rejects altered pointer signatures, mismatched payment plans and missing transactions", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const fixture = JSON.parse(gunzipSync(await readFile(new URL("./fixtures/pointer-payment-devnet.json.gz", import.meta.url))).toString());
  // The record is base64url; the plan is base64url MessagePack with named fields.
  type Checkpoint = { version: number; record: string; plan: string };
  const editBytes = (value: string, edit: (bytes: Uint8Array) => void) => {
    const bytes = new Uint8Array(Buffer.from(value, "base64url"));
    edit(bytes);
    return Buffer.from(bytes).toString("base64url");
  };
  for (const mutate of [
    (value: Checkpoint) => { value.version = 2; },
    (value: Checkpoint) => { value.record = editBytes(value.record, (record) => { record[100]! ^= 1; }); },
    (value: Checkpoint) => {
      value.plan = editBytes(value.plan, (plan) => {
        const at = planField(plan, "data_size");
        expect(plan[at]).toBe(MSGPACK_UINT16);
        const view = new DataView(plan.buffer);
        view.setUint16(at + 1, view.getUint16(at + 1) + 1);
      });
    },
    (value: Checkpoint) => {
      value.plan = editBytes(value.plan, (plan) => {
        const at = planField(plan, "address");
        expect(Array.from(plan.subarray(at, at + 3))).toEqual([MSGPACK_ARRAY16, 0, ADDRESS_LEN]);
        // The first address byte: a positive fixint, or a uint8 after its marker.
        plan[plan[at + 3] === MSGPACK_UINT8 ? at + 4 : at + 3]! ^= 1;
      });
    },
  ]) {
    const value = JSON.parse(fixture.prepared) as Checkpoint;
    mutate(value);
    expect(() => getBindings().recoverPointerPayment(JSON.stringify(value), fixture.receipt)).toThrow();
  }
  // The unchanged checkpoint recovers, so each refusal above is the edit's.
  expect(() => getBindings().recoverPointerPayment(fixture.prepared, fixture.receipt)).not.toThrow();
  expect(() => getBindings().recoverPointerPayment(fixture.prepared, { totalAmount: "0" })).toThrow();
});

/** Bytes in a content address, which MessagePack writes as an array16 of that many bytes. */
const ADDRESS_LEN = 32;
const MSGPACK_UINT8 = 0xcc;
const MSGPACK_UINT16 = 0xcd;
const MSGPACK_ARRAY16 = 0xdc;
const MSGPACK_FIXSTR = 0xa0;
/** Largest key a MessagePack fixstr holds. */
const MSGPACK_FIXSTR_MAX = 31;

/** Offset of the value that follows `key`, a fixstr, where it first appears in a named MessagePack map. */
function planField(plan: Uint8Array, key: string): number {
  const name = new TextEncoder().encode(key);
  if (name.length > MSGPACK_FIXSTR_MAX) throw new Error(`${key} is not a fixstr`);
  const marker = [MSGPACK_FIXSTR | name.length, ...name];
  for (let at = 0; at + marker.length <= plan.length; at++) {
    if (marker.every((byte, index) => plan[at + index] === byte)) return at + marker.length;
  }
  throw new Error(`The plan has no ${key} field`);
}

it("reports the packaged core's swarm statistics with exactly the fields the SDK maps", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const raw = new (getBindings().BrowserNetworkClient)([{ multiaddr: endpoint("ab".repeat(32), 0xbb) }]);
  const zeros = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, 0]));
  try {
    expect(raw.joinSwarm).toBeTypeOf("function");
    const core = raw.swarmStats() as CoreSwarmStats;
    // A client that has read nothing: every counter zero, and no field the SDK does not map.
    expect(core).toEqual({
      ...zeros(["records_from_peers", "bytes_from_peers", "records_rejected", "asks_busy", "asks_missing",
        "asks_failed", "records_served", "bytes_served", "links", "rooms", "reads_held", "reads_not_offered",
        "reads_links_full", "reads_receiving_full", "reads_hidden", "refused_missing", "refused_busy_link",
        "refused_busy_reading", "refused_busy_uploads"]),
      discovery: zeros(["lookups", "announces", "announces_failed", "announces_timed_out", "announces_refused",
        "bytes_sent", "bytes_received", "offers_made", "offers_delivered", "offers_received", "answers_sent",
        "answers_received", "channels_opened", "links_proven", "links_failed"]),
    });
    expect(swarmStatsFromCore(core)).toEqual({
      ...zeros(["recordsFromPeers", "bytesFromPeers", "recordsRejected", "asksBusy", "asksMissing",
        "asksFailed", "recordsServed", "bytesServed", "links", "rooms", "readsHeld", "readsNotOffered",
        "readsLinksFull", "readsReceivingFull", "readsHidden", "refusedMissing", "refusedBusyLink",
        "refusedBusyReading", "refusedBusyUploads"]),
      discovery: zeros(["lookups", "announces", "announcesFailed", "announcesTimedOut", "announcesRefused",
        "bytesSent", "bytesReceived", "offersMade", "offersDelivered", "offersReceived", "answersSent",
        "answersReceived", "channelsOpened", "linksProven", "linksFailed"]),
    });
    expect(raw.swarmRoomStats()).toEqual([]);
  } finally {
    raw.close();
    raw.free();
  }
});

it("lets the packaged core's join be cancelled by the SDK's signal before it joins", async () => {
  await initializeWasm(await readFile(new URL("../src/wasm/ant_core_bg.wasm", import.meta.url)));
  const raw = new (getBindings().BrowserNetworkClient)([{ multiaddr: endpoint("ab".repeat(32), 0xbb) }]);
  const reason = new Error("the caller cancelled the join");
  const controller = new AbortController();
  controller.abort(reason);
  try {
    // Aborted before it starts, the join reads nothing and joins no room.
    await expect(raw.joinSwarm("cd".repeat(32), { signal: controller.signal })).rejects.toBe(reason);
    await expect(raw.joinSwarm("cd".repeat(32), { signal: {} as AbortSignal })).rejects.toMatch(/AbortSignal/u);
    // So are opens, which join their file's room as they resolve it.
    await expect(raw.openPublicFile("cd".repeat(32), undefined, { signal: controller.signal })).rejects.toBe(reason);
    await expect(raw.openPrivateFile({ data_map: new Uint8Array([0x90]) }, undefined, { signal: controller.signal })).rejects.toBe(reason);
    expect((raw.swarmStats() as CoreSwarmStats).rooms).toBe(0);
  } finally {
    raw.close();
    raw.free();
  }
});
