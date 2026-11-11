import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

// The packaged service worker, run against a stand-in for its global scope:
// Node supplies Request, Response, ReadableStream and MessageChannel.
interface FetchEvent {
  request: Request;
  clientId: string;
  respondWith(response: Promise<Response>): void;
}

interface Page {
  postMessage: (message: unknown, ports: MessagePort[]) => void;
}

async function worker(clients: { get(id: string): Promise<Page | undefined>; matchAll(): Promise<Page[]> }) {
  const handlers: Record<string, (event: FetchEvent) => void> = {};
  const scope = {
    addEventListener: (type: string, handler: (event: FetchEvent) => void) => { handlers[type] = handler; },
    location: { origin: "https://app.example" },
    clients,
    skipWaiting: vi.fn(),
  };
  const source = await readFile(new URL("../public/autonomi-stream-sw.js", import.meta.url), "utf8");
  new Function("self", source)(scope);
  return async (range: string): Promise<ReadableStreamDefaultReader<Uint8Array>> => {
    let response!: Promise<Response>;
    handlers.fetch!({
      request: new Request(`https://app.example/__autonomi_stream/${"ab".repeat(16)}/file?size=4096&type=video%2Fmp4&name=movie.mp4`, { headers: { range } }),
      clientId: "page",
      respondWith: (answer) => { response = answer; },
    });
    return (await response).body!.getReader();
  };
}

describe("the packaged media service worker", () => {
  it("asks the page for nothing once its response is cancelled", async () => {
    let found!: (page: Page) => void;
    const page = { postMessage: vi.fn() };
    const request = await worker({
      get: () => new Promise((resolve) => { found = resolve; }),
      matchAll: async () => [],
    });
    const body = await request("bytes=0-1023");
    void body.read();
    await body.cancel();
    found(page);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(page.postMessage).not.toHaveBeenCalled();
  });

  it("cancels the range it asked of the page when its response is cancelled", async () => {
    const ports: MessagePort[] = [];
    const page = { postMessage: vi.fn((_message: unknown, transfer: MessagePort[]) => { ports.push(...transfer); }) };
    const request = await worker({ get: async () => page, matchAll: async () => [] });
    const body = await request("bytes=0-1023");
    void body.read().catch(() => undefined);
    await vi.waitFor(() => expect(ports).toHaveLength(1));
    const received: unknown[] = [];
    ports[0]!.onmessage = (event) => received.push(event.data);
    await body.cancel();
    await vi.waitFor(() => expect(received).toEqual([{ type: "autonomi-file-range-cancel" }]));
    ports[0]!.close();
  });

  it("lets go of a cancelled range's port even when the page never answers", async () => {
    const ports: MessagePort[] = [];
    const page = { postMessage: vi.fn((_message: unknown, transfer: MessagePort[]) => { ports.push(...transfer); }) };
    const request = await worker({ get: async () => page, matchAll: async () => [] });
    const body = await request("bytes=0-1023");
    void body.read().catch(() => undefined);
    await vi.waitFor(() => expect(ports).toHaveLength(1));
    let closed = false;
    ports[0]!.addEventListener("close", () => { closed = true; });
    ports[0]!.start();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await body.cancel();
      // The page, its media source closed, never answers.
      await vi.advanceTimersByTimeAsync(10_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(closed).toBe(true));
  });
});
