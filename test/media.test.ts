import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPublicFileReader, type PublicFileReader } from "../src/file-reader.js";
import { isPlayableMedia, MediaBridge, primePlayback } from "../src/internal/media.js";
import { SDK_LIMITS } from "../src/limits.js";
import type { RawFileReader } from "../src/internal/runtime.js";

const origin = "https://app.example";
const defaultWorkerUrl = `${origin}/autonomi-stream-sw.js`;
const rootScopeUrl = `${origin}/`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MediaBridge service-worker registration", () => {
  it("rejects rather than replacing a different worker at the requested scope", async () => {
    const hostWorker = serviceWorker(`${origin}/service-worker.js`);
    const hostRegistration = registration(rootScopeUrl, hostWorker);
    const container = serviceWorkerContainer({
      registrations: [hostRegistration],
      ready: hostRegistration,
      controller: hostWorker,
    });
    stubBrowser(container);
    const bridge = new MediaBridge();

    await expect(bridge.attach(fileReader(), {})).rejects.toMatchObject({
      code: "MEDIA_FAILED",
      message: expect.stringContaining("A different service worker is already registered"),
    });
    expect(container.register).not.toHaveBeenCalled();

    const source = await bridge.attach(fileReader(), {
      serviceWorkerUrl: hostWorker.scriptURL,
    });
    expect(source.url).toContain(`${rootScopeUrl}__autonomi_stream/`);
  });

  it("reuses an existing integrated worker with the requested URL", async () => {
    const hostWorkerUrl = `${origin}/service-worker.js`;
    const hostWorker = serviceWorker(hostWorkerUrl);
    const hostRegistration = registration(rootScopeUrl, hostWorker);
    const container = serviceWorkerContainer({
      registrations: [hostRegistration],
      ready: hostRegistration,
      controller: hostWorker,
    });
    stubBrowser(container);

    const source = await new MediaBridge().attach(fileReader(), {
      serviceWorkerUrl: hostWorkerUrl,
    });

    expect(container.register).not.toHaveBeenCalled();
    expect(source.url).toContain(`${rootScopeUrl}__autonomi_stream/`);
  });

  it("registers the packaged worker when the requested scope is unused", async () => {
    const worker = serviceWorker(defaultWorkerUrl);
    const sdkRegistration = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({
      registrations: [],
      ready: sdkRegistration,
      controller: worker,
      registered: sdkRegistration,
    });
    stubBrowser(container);

    await new MediaBridge().attach(fileReader(), {});

    expect(container.register).toHaveBeenCalledWith(defaultWorkerUrl, { scope: "/" });
  });
  it("only sends short blocks to workers that opt in", async () => {
    const worker = serviceWorker(defaultWorkerUrl);
    const ready = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({ registrations: [ready], ready, controller: worker });
    stubBrowser(container);
    const reader = fileReader();
    const exact = vi.spyOn(reader, "read").mockResolvedValue(new Uint8Array(8));
    const media = vi.spyOn(reader, "readMediaBlock").mockResolvedValue(new Uint8Array(3));
    const bridge = new MediaBridge();
    try {
      const source = await bridge.attach(reader, {});
      const sessionId = new URL(source.url).pathname.split("/")[2];
      const listener = vi.mocked(container.addEventListener).mock.calls.find(([type]) => type === "message")![1];
      for (const flags of [{}, { allowShortBlock: true }]) {
        const postMessage = vi.fn();
        await (listener as (event: unknown) => Promise<void>)({
          data: { type: "autonomi-file-range", sessionId, start: 5, length: 8, ...flags },
          ports: [{ postMessage }],
        });
        expect(postMessage.mock.calls[0]![0].bytes.byteLength).toBe("allowShortBlock" in flags ? 3 : 8);
      }
      expect(exact).toHaveBeenCalledOnce();
      expect(media).toHaveBeenCalledOnce();
    } finally {
      bridge.close();
    }
  });

  it.each(["body", "request", "timeout"])("cancels just one range on %s cancellation", async (mode) => {
    const worker = serviceWorker(defaultWorkerUrl);
    const ready = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({ registrations: [ready], ready, controller: worker });
    stubBrowser(container);
    const reader = fileReader();
    const bridge = new MediaBridge();
    let finish!: () => void;
    const signals: AbortSignal[] = [];
    vi.spyOn(reader, "readMediaBlock").mockImplementation((_start, length, options) =>
      new Promise<Uint8Array>((resolve, reject) => {
        const signal = options!.signal!;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason));
        finish = () => resolve(new Uint8Array(length));
      }));
    try {
      const source = await bridge.attach(reader, {});
      const listener = vi.mocked(container.addEventListener).mock.calls.find(([type]) => type === "message")![1];
      const page = { postMessage: (data: unknown, ports: MessagePort[]) =>
        (listener as (event: unknown) => Promise<void>)({ data, ports }) };
      const deadlines: Array<() => void> = [];
      const context = createContext({
        URL, Response, Headers, ReadableStream, MessageChannel, AbortController,
        setTimeout: (callback: () => void) => deadlines.push(callback), clearTimeout: () => {},
        self: { addEventListener: () => {}, clients: { get: async () => page } },
      });
      runInContext(await readFile(new URL("../public/autonomi-stream-sw.js", import.meta.url), "utf8"), context);
      const handle = runInContext("handleStreamRequest", context);
      const controller = new AbortController();
      const request = new Request(source.url, { signal: controller.signal });
      const first: Response = await handle({ clientId: "tab", request }, new URL(source.url));
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      const second: Response = await handle({ clientId: "tab", request: new Request(source.url) }, new URL(source.url));
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      if (mode === "body") {
        await first.body!.cancel();
      } else {
        if (mode === "request") controller.abort();
        else deadlines[0]!();
        await expect(first.arrayBuffer()).rejects.toThrow(mode === "request" ? /abort/i : /timed out/);
      }
      await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
      expect(signals[1]!.aborted).toBe(false);
      finish();
      expect((await second.arrayBuffer()).byteLength).toBe(reader.size);
    } finally { bridge.close(); }
  });

  it("routes each range only to its owning bridge when clients share a page", async () => {
    const worker = serviceWorker(defaultWorkerUrl);
    const sdkRegistration = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({
      registrations: [sdkRegistration], ready: sdkRegistration, controller: worker,
    });
    const listeners = new Set<(event: unknown) => Promise<void>>();
    vi.mocked(container.addEventListener).mockImplementation((type, listener) => {
      if (type === "message") listeners.add(listener as unknown as (event: unknown) => Promise<void>);
    });
    vi.mocked(container.removeEventListener).mockImplementation((type, listener) => {
      if (type === "message") listeners.delete(listener as unknown as (event: unknown) => Promise<void>);
    });
    stubBrowser(container);
    const bridges = [new MediaBridge(), new MediaBridge()];
    const sources = await Promise.all(bridges.map((bridge) => bridge.attach(fileReader(), {})));
    for (const source of sources) {
      const postMessage = vi.fn();
      const sessionId = new URL(source.url).pathname.split("/")[2];
      await Promise.all([...listeners].map((listener) => listener({
        data: { type: "autonomi-file-range", sessionId, start: 0, length: 0 },
        ports: [{ postMessage }],
      })));
      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage.mock.calls[0]![0]).toMatchObject({ ok: true });
    }
    bridges.forEach((bridge) => bridge.close());
    expect(listeners.size).toBe(0);
  });

  it("does nothing more once its worker controls the page", async () => {
    const worker = serviceWorker(defaultWorkerUrl);
    const sdkRegistration = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({ registrations: [sdkRegistration], ready: sdkRegistration, controller: worker });
    stubBrowser(container);
    const bridge = new MediaBridge();
    await bridge.prepare({});
    await bridge.attach(fileReader(), {});
    await bridge.prepare({});
    expect(container.getRegistrations).toHaveBeenCalledOnce();
    bridge.close();
  });

  // Firefox stops a worker that has had no new event for 30 s, even mid-answer.
  it("messages the worker every 10 s while a media source is open, and only then", async () => {
    vi.useFakeTimers();
    try {
      const postMessage = vi.fn();
      const worker = { scriptURL: defaultWorkerUrl, postMessage } as unknown as ServiceWorker;
      const sdkRegistration = registration(rootScopeUrl, worker);
      stubBrowser(serviceWorkerContainer({ registrations: [sdkRegistration], ready: sdkRegistration, controller: worker }));
      const bridge = new MediaBridge();
      const first = await bridge.attach(fileReader(), {});
      const second = await bridge.attach(fileReader(), {});
      await vi.advanceTimersByTimeAsync(30_000);
      expect(postMessage).toHaveBeenCalledTimes(3);
      expect(postMessage).toHaveBeenCalledWith({ type: "autonomi-stream-awake" });
      first.close();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(postMessage).toHaveBeenCalledTimes(4);
      second.close();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(postMessage).toHaveBeenCalledTimes(4);
      await bridge.attach(fileReader(), {});
      bridge.close();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(postMessage).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

function stubBrowser(container: ServiceWorkerContainer): void {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("location", {
    href: `${origin}/player`,
    origin,
  });
  vi.stubGlobal("navigator", { serviceWorker: container });
}

function serviceWorker(scriptURL: string): ServiceWorker {
  return { scriptURL } as ServiceWorker;
}

function registration(scope: string, active: ServiceWorker): ServiceWorkerRegistration {
  return {
    scope,
    installing: null,
    waiting: null,
    active,
  } as ServiceWorkerRegistration;
}

function serviceWorkerContainer(options: {
  registrations: ServiceWorkerRegistration[];
  ready: ServiceWorkerRegistration;
  controller: ServiceWorker;
  registered?: ServiceWorkerRegistration;
}): ServiceWorkerContainer {
  return {
    controller: options.controller,
    ready: Promise.resolve(options.ready),
    getRegistrations: vi.fn(async () => options.registrations),
    register: vi.fn(async () => options.registered ?? options.ready),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as ServiceWorkerContainer;
}

function fileReader(): PublicFileReader {
  const raw: RawFileReader = {
    name: "movie.mp4",
    size: 1_024,
    contentType: "video/mp4",
    readRange: vi.fn(async () => new Uint8Array()),
    pipeTo: vi.fn(), close: vi.fn(),
    free: vi.fn(),
  };
  return createPublicFileReader(raw, "ab".repeat(32));
}

it("rejects unsupported media sizes before registering a service worker", async () => {
  const container = { register: vi.fn() } as unknown as ServiceWorkerContainer;
  stubBrowser(container);
  const reader = fileReader();
  Object.defineProperty(reader, "size", { value: Number.MAX_SAFE_INTEGER + 1 });
  await expect(new MediaBridge().attach(reader, {})).rejects.toMatchObject({ code: "MEDIA_FAILED" });
  expect(container.register).not.toHaveBeenCalled();
  reader.close();
});

describe("playback priming", () => {
  function readerOf(size: number, readRange = vi.fn(async () => new Uint8Array())): { reader: PublicFileReader; readRange: typeof readRange } {
    const raw: RawFileReader = { name: "movie.mp4", size, contentType: "video/mp4", readRange, pipeTo: vi.fn(), close: vi.fn(), free: vi.fn() };
    return { reader: createPublicFileReader(raw, "ab".repeat(32)), readRange };
  }

  it("reads the head and the tail at once for a large file", async () => {
    const size = 100 * 1024 * 1024;
    const { reader, readRange } = readerOf(size);
    await primePlayback(reader);
    expect(readRange.mock.calls.map(call => call.slice(0, 2))).toEqual([
      [0, SDK_LIMITS.mediaPrimeHeadBytes],
      [size - SDK_LIMITS.mediaPrimeTailBytes, SDK_LIMITS.mediaPrimeTailBytes],
    ]);
  });

  it("probes the last record if the MP4 index crosses a boundary", async () => {
    const size = 10_000_000;
    const { reader, readRange } = readerOf(size);
    const media = vi.spyOn(reader, "readMediaBlock").mockResolvedValue(new Uint8Array(1));
    const metadata = vi.spyOn(reader, "readMetadataBlock").mockResolvedValue(new Uint8Array(1));
    await primePlayback(reader);
    expect(media.mock.calls.map(call => call.slice(0, 2))).toEqual([[0, SDK_LIMITS.mediaPrimeHeadBytes]]);
    expect(metadata.mock.calls.map(call => call.slice(0, 2))).toEqual([
      [size - SDK_LIMITS.mediaPrimeTailBytes, SDK_LIMITS.mediaPrimeTailBytes],
      [size - 1, 1],
    ]);
    expect(readRange).not.toHaveBeenCalled();
  });

  it.each([768 * 1024, SDK_LIMITS.mediaPrimeHeadBytes])("probes the last byte once when a %i-byte file returns a short header", async (size) => {
    const { reader, readRange } = readerOf(size);
    const media = vi.spyOn(reader, "readMediaBlock").mockResolvedValue(new Uint8Array(Math.floor(size / 3)));
    const metadata = vi.spyOn(reader, "readMetadataBlock").mockResolvedValue(Uint8Array.of(0));
    await reader.primePlayback();
    expect(media.mock.calls.map(call => call.slice(0, 2))).toEqual([[0, size]]);
    expect(metadata.mock.calls.map(call => call.slice(0, 2))).toEqual([[size - 1, 1]]);
    expect(readRange).not.toHaveBeenCalled();
    reader.close();
  });

  it("rejects both a pending prime and its shared player read on close", async () => {
    const readMediaBlock = vi.fn((_start: number, _size: number, signal?: AbortSignal) =>
      new Promise<Uint8Array>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }));
    const reader = createPublicFileReader({
      name: "clip.webm", contentType: "video/webm", size: 12, readMediaBlock,
      readRange: vi.fn(), pipeTo: vi.fn(), close: vi.fn(), free: vi.fn(),
    }, "");
    const prime = reader.primePlayback();
    const pull = reader.readMediaBlock(0, 12);
    reader.close();
    expect(readMediaBlock).toHaveBeenCalledOnce();
    await Promise.all([prime, pull].map(promise =>
      expect(promise).rejects.toMatchObject({ name: "AbortError" })));
  });

  it("cancels the final probe after a short header", async () => {
    const controller = new AbortController();
    const readMetadataBlock = vi.fn(async (_start: number, _limit: number, signal?: AbortSignal) => {
      queueMicrotask(() => controller.abort("seek"));
      return new Promise<Uint8Array>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const reader = createPublicFileReader({
      name: "clip.webm", contentType: "video/webm", size: 12,
      readMediaBlock: async () => new Uint8Array(4), readMetadataBlock,
      readRange: vi.fn(), pipeTo: vi.fn(), close: vi.fn(), free: vi.fn(),
    }, "");
    await expect(reader.primePlayback({ signal: controller.signal })).rejects.toBe("seek");
    expect(readMetadataBlock).toHaveBeenCalledOnce();
    expect(readMetadataBlock.mock.calls[0]![2]?.aborted).toBe(true);
    reader.close();
  });

  it("reads a small file once and never overlaps head and tail", async () => {
    const { reader, readRange } = readerOf(4_000, vi.fn(async () => new Uint8Array(4_000)));
    await primePlayback(reader);
    expect(readRange.mock.calls.map(call => call.slice(0, 2))).toEqual([[0, 4_000]]);
    const middle = readerOf(SDK_LIMITS.mediaPrimeHeadBytes + 10);
    await primePlayback(middle.reader);
    expect(middle.readRange.mock.calls.map(call => call.slice(0, 2))).toEqual([
      [0, SDK_LIMITS.mediaPrimeHeadBytes],
      [SDK_LIMITS.mediaPrimeHeadBytes, 10],
    ]);
  });

  it("never throws: a failed read is left for the player to report", async () => {
    const { reader } = readerOf(10_000_000, vi.fn(async () => { throw new Error("offline"); }));
    await expect(primePlayback(reader)).resolves.toBeUndefined();
  });

  it("recognises media by content type or extension", () => {
    expect(isPlayableMedia({ name: "x.bin", contentType: "video/mp4" })).toBe(true);
    expect(isPlayableMedia({ name: "song.mp3", contentType: "" })).toBe(true);
    expect(isPlayableMedia({ name: "clip.MOV", contentType: "application/octet-stream" })).toBe(true);
    expect(isPlayableMedia({ name: "report.pdf", contentType: "application/pdf" })).toBe(false);
    expect(isPlayableMedia({ name: "file.bin", contentType: "" })).toBe(false);
  });
});

describe("MP4 metadata hints", () => {
  it.each(["normal", "extended", "small", "front", "invalid", "fragmented"])("bounds %s box offsets", async (kind) => {
    const offset = kind === "extended" ? 5 * 2 ** 30 : kind === "small" ? 256 * 1024 : 4 * 2 ** 20;
    const size = offset + 512 * 1024;
    const bytes = new Uint8Array(64);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 16);
    bytes.set(new TextEncoder().encode("ftyp"), 4);
    bytes.set(new TextEncoder().encode(kind === "front" ? "moov" : kind === "fragmented" ? "moof" : "mdat"), 20);
    view.setUint32(16, kind === "extended" ? 1 : kind === "invalid" ? size : offset - 16);
    if (kind === "extended") view.setBigUint64(24, BigInt(offset - 16));
    const raw = {
      name: "film.mp4", contentType: "video/mp4", size,
      readRange: vi.fn(async () => Uint8Array.of(0)),
      readMediaBlock: vi.fn(async () => bytes),
      readMetadataBlock: vi.fn(async (_start: number, length: number) => new Uint8Array(length)),
      pipeTo: vi.fn(), close: vi.fn(), free: vi.fn(),
    };
    const reader = createPublicFileReader(raw, "");
    await reader.primePlayback();
    expect(raw.readMediaBlock).toHaveBeenCalledTimes(1);
    expect(raw.readRange).not.toHaveBeenCalled();
    const tail = SDK_LIMITS.mediaPrimeTailBytes;
    const probes = kind === "small" ? [[size - 1, 1]] : [[size - tail, tail]];
    if (kind === "normal" || kind === "extended" || kind === "small") probes.push([offset, 1]);
    expect(raw.readMetadataBlock.mock.calls.map(call => call.slice(0, 2))).toEqual(probes);
    reader.close();
  });
});
