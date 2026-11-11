import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { SDK_LIMITS } from "../src/limits.js";
import { createPublicFileReader } from "../src/file-reader.js";

it("keeps standalone media-worker limits aligned with the exported SDK limits", async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const context = createContext({ URL, Response, Headers, ReadableStream,
    self: { location: { origin: "https://app.example" }, addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler) },
  });
  runInContext(await readFile(new URL("../public/autonomi-stream-sw.js", import.meta.url), "utf8"), context);
  expect(runInContext("MAX_STREAM_FILE_BYTES", context)).toBe(SDK_LIMITS.mediaMaxFileBytes);
  expect(runInContext("STREAM_BLOCK_BYTES", context)).toBe(SDK_LIMITS.defaultStreamChunkBytes);
  for (const [size, status] of [[2 ** 32 + 123, 200], [SDK_LIMITS.mediaMaxFileBytes, 200], [SDK_LIMITS.mediaMaxFileBytes + 1, 400]] as const) {
    let response!: Promise<Response>;
    handlers.get("fetch")!({ request: new Request(`https://app.example/__autonomi_stream/${"ab".repeat(16)}/file?size=${size}`, { method: "HEAD" }),
      respondWith: (value: Promise<Response>) => { response = value; },
    });
    expect((await response).status).toBe(status);
  }
  const size = 2 ** 32 + 123;
  const start = 2 ** 32 - 8;
  const end = 2 ** 32 + 7;
  let response!: Promise<Response>;
  handlers.get("fetch")!({ request: new Request(`https://app.example/__autonomi_stream/${"ab".repeat(16)}/file?size=${size}`, {
    method: "HEAD", headers: { range: `bytes=${start}-${end}` },
  }), respondWith: (value: Promise<Response>) => { response = value; } });
  const range = await response;
  expect(range.status).toBe(206);
  expect(range.headers.get("content-range")).toBe(`bytes ${start}-${end}/${size}`);
  expect(range.headers.get("content-length")).toBe("16");
  // The type comes from the file's metadata; the bytes never run as a page here.
  expect(range.headers.get("x-content-type-options")).toBe("nosniff");
  expect(range.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  // The page's keep-awake messages need a listener to be events at all.
  expect(handlers.has("message")).toBe(true);
  // Outlasts the shared core's retries of a missing record, after 15 and 45 s.
  expect(runInContext("RANGE_REQUEST_TIMEOUT_MS", context)).toBeGreaterThan(45_000 + 15_000);
});

it("enforces the advertised range limit and stream default before calling the core", async () => {
  const raw = { name: "file", contentType: "application/octet-stream", size: SDK_LIMITS.maxFileBytes,
    readRange: vi.fn(async () => new Uint8Array()), pipeTo: vi.fn(), close: vi.fn(), free: vi.fn() };
  const reader = createPublicFileReader(raw, "ab".repeat(32));
  await reader.read(0, SDK_LIMITS.maxRangeBytes);
  expect(raw.readRange).toHaveBeenCalledWith(0, SDK_LIMITS.maxRangeBytes, { signal: undefined });
  await expect(reader.read(0, SDK_LIMITS.maxRangeBytes + 1)).rejects.toMatchObject({ code: "OPEN_FILE_FAILED" });
  expect(raw.readRange).toHaveBeenCalledOnce();
  expect(() => reader.stream({ chunkSize: SDK_LIMITS.maxRangeBytes + 1 })).toThrow();
  await reader.stream().getReader().read();
  expect(raw.readRange).toHaveBeenLastCalledWith(0, SDK_LIMITS.defaultStreamChunkBytes, { signal: expect.any(AbortSignal) });
  reader.close();
  expect(Object.isFrozen(SDK_LIMITS)).toBe(true);
  expect(Object.isFrozen(SDK_LIMITS.downloadConcurrency)).toBe(true);
});
