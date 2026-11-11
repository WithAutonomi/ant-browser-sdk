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

  it("cancels a range read when the worker cancels its range", async () => {
    const worker = serviceWorker(defaultWorkerUrl);
    const sdkRegistration = registration(rootScopeUrl, worker);
    const container = serviceWorkerContainer({
      registrations: [sdkRegistration], ready: sdkRegistration, controller: worker,
    });
    let listener: ((event: unknown) => Promise<void>) | undefined;
    vi.mocked(container.addEventListener).mockImplementation((type, added) => {
      if (type === "message") listener = added as unknown as (event: unknown) => Promise<void>;
    });
    stubBrowser(container);
    let seen: AbortSignal | undefined;
    const raw: RawFileReader = {
      name: "movie.mp4", size: 1_024, contentType: "video/mp4",
      readRange: vi.fn((_start: number, _length: number, options?: { signal?: AbortSignal }) => {
        seen = options?.signal;
        return new Promise<Uint8Array>(() => undefined);
      }),
      pipeTo: vi.fn(), close: vi.fn(), free: vi.fn(),
    };
    const bridge = new MediaBridge();
    const source = await bridge.attach(createPublicFileReader(raw, "ab".repeat(32)), {});
    const sessionId = new URL(source.url).pathname.split("/")[2];
    const channel = new MessageChannel();
    const replies: unknown[] = [];
    channel.port1.onmessage = (event) => replies.push(event.data);
    const answered = listener!({
      data: { type: "autonomi-file-range", sessionId, start: 0, length: 16 },
      ports: [channel.port2],
    });
    await vi.waitFor(() => expect(raw.readRange).toHaveBeenCalledOnce());
    expect(seen?.aborted).toBe(false);
    channel.port1.postMessage({ type: "autonomi-file-range-cancel" });
    await answered;
    expect(seen?.aborted).toBe(true);
    await vi.waitFor(() => expect(replies).toEqual([expect.objectContaining({ ok: false })]));
    channel.port1.close();
    bridge.close();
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
    expect(readRange.mock.calls).toEqual([
      [0, SDK_LIMITS.mediaPrimeHeadBytes, { signal: undefined }],
      [size - SDK_LIMITS.mediaPrimeTailBytes, SDK_LIMITS.mediaPrimeTailBytes, { signal: undefined }],
    ]);
  });

  it("reads a small file once and never overlaps head and tail", async () => {
    const { reader, readRange } = readerOf(4_000);
    await primePlayback(reader);
    expect(readRange.mock.calls).toEqual([[0, 4_000, { signal: undefined }]]);
    const middle = readerOf(SDK_LIMITS.mediaPrimeHeadBytes + 10);
    await primePlayback(middle.reader);
    expect(middle.readRange.mock.calls).toEqual([
      [0, SDK_LIMITS.mediaPrimeHeadBytes, { signal: undefined }],
      [SDK_LIMITS.mediaPrimeHeadBytes, 10, { signal: undefined }],
    ]);
  });

  it("cancels both reads with its signal", async () => {
    const signals: AbortSignal[] = [];
    const { reader } = readerOf(100 * 1024 * 1024, vi.fn((_start: number, _length: number, options?: { signal?: AbortSignal }) => {
      if (options?.signal) signals.push(options.signal);
      return new Promise<Uint8Array>(() => undefined);
    }));
    const controller = new AbortController();
    const priming = primePlayback(reader, controller.signal);
    expect(signals).toHaveLength(2);
    controller.abort();
    await expect(priming).resolves.toBeUndefined();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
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
