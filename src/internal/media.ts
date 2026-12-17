import { AutonomiError, errorMessage } from "../errors.js";
import type { PublicFileReader } from "../file-reader.js";
import type { MediaOptions, MediaSource, ReadOptions } from "../types.js";
import { SDK_LIMITS } from "../limits.js";
import { getBrowserCapabilities } from "../capabilities.js";
import { abortable, abortReason, throwIfAborted } from "./abort.js";

interface MediaSession {
  reader: PublicFileReader;
  source: MediaSource;
}

/**
 * Firefox stops a service worker that has had no new event for 30 seconds, even
 * one still answering a range request, at most 30 seconds later. Every message
 * from the page is a new event, so the page sends one this often while any of
 * its media sources is open.
 */
const KEEP_AWAKE_MS = 10_000;
/** What the page sends the worker to keep it running; the worker need only receive it. */
const KEEP_AWAKE_MESSAGE = { type: "autonomi-stream-awake" } as const;

/** File extensions treated as playable media when the content type says nothing. */
const MEDIA_EXTENSION = /\.(mp4|m4v|m4a|webm|ogv|ogg|oga|mov|mp3|wav|flac|aac|mkv)$/i;

/** Whether a file looks like something a media element will play. */
export function isPlayableMedia(file: Pick<PublicFileReader, "name" | "contentType">): boolean {
  return /^(audio|video)\//i.test(file.contentType) || MEDIA_EXTENSION.test(file.name);
}

/**
 * Return the offset following an MP4's media data when a trailing index
 * could start before our tail probe. Walk only top-level boxes present in
 * the head. No payload scanning or allocation based on declared sizes.
 */
function indexCandidate(bytes: Uint8Array, size: number, tailStart: number): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  for (let boxes = 0; boxes < 64 && offset + 8 <= bytes.length; boxes++) {
    const type = view.getUint32(offset + 4);
    if (offset === 0 && type !== 0x66747970) return; // ftyp
    if (type === 0x6d6f6f76) return; // moov already in the head
    let length = view.getUint32(offset);
    const extended = length === 1;
    if (extended) {
      if (offset + 16 > bytes.length) return;
      length = Number(view.getBigUint64(offset + 8));
    }
    if (!Number.isSafeInteger(length) || length < (extended ? 16 : 8) || length > size - offset) return;
    offset += length;
    if (type === 0x6d646174 && offset >= bytes.length) { // mdat
      return offset < tailStart && offset <= size - 8 ? offset : undefined;
    }
  }
  return;
}

/** Start the header and tail together. Only the player reports fetch errors. */
export async function primePlayback(reader: PublicFileReader, options: ReadOptions = {}): Promise<void> {
  const head = Math.min(reader.size, SDK_LIMITS.mediaPrimeHeadBytes);
  if (!head) return;
  const tailStart = Math.max(head, reader.size - SDK_LIMITS.mediaPrimeTailBytes);
  const probeLastRecord = async (bytes: Uint8Array, requested: number) => {
    if (bytes.byteLength > 0 && bytes.byteLength < requested) {
      await reader.readMetadataBlock(reader.size - 1, 1, options);
    }
  };
  const reads = [reader.readMediaBlock(0, head, options).then(async (bytes) => {
    // A small file has no separate tail read. Its header can still stop
    // at a record boundary before the end of the file.
    const last = head === reader.size ? probeLastRecord(bytes, head) : undefined;
    const candidate = indexCandidate(bytes, reader.size, tailStart);
    // A long trailing moov can start before the last 64 KiB. One bounded
    // probe reaches its first record, even on a file larger than 4 GiB.
    const index = candidate !== undefined ? reader.readMetadataBlock(candidate, 1, options) : undefined;
    await Promise.allSettled([last, index]);
  })];
  if (tailStart < reader.size) {
    const tail = reader.size - tailStart;
    reads.push(reader.readMetadataBlock(tailStart, tail, options).then(bytes => probeLastRecord(bytes, tail)));
  }
  await Promise.allSettled(reads);
}

export class MediaBridge {
  #sessions = new Map<string, MediaSession>();
  #workerUrl?: string;
  #scope?: string;
  #messageListenerAttached = false;
  #keepAwake: ReturnType<typeof setInterval> | undefined = undefined;

  constructor() {}

  /**
   * Install the media service worker and wait until it controls the page.
   * Independent of any file, so a caller can run it while the file opens.
   */
  async prepare(options: Pick<MediaOptions, "serviceWorkerUrl" | "scope" | "signal">): Promise<void> {
    throwIfAborted(options.signal);
    const { features } = getBrowserCapabilities();
    if (!features.secureContext || !features.serviceWorker) {
      throw new AutonomiError("MEDIA_FAILED", "Media streaming requires a secure context (HTTPS; localhost is allowed) with service-worker support");
    }
    const workerUrl = new URL(
      options.serviceWorkerUrl ?? "/autonomi-stream-sw.js",
      location.href,
    ).href;
    const scope = normalizeScope(options.scope ?? "/");
    // Once this worker controls the page there is nothing left to do.
    if (this.#workerUrl === workerUrl && this.#scope === scope && navigator.serviceWorker.controller?.scriptURL === workerUrl) return;
    await this.#ensureWorker(workerUrl, scope, options.signal);
    throwIfAborted(options.signal);
  }

  async attach(reader: PublicFileReader, options: MediaOptions): Promise<MediaSource> {
    throwIfAborted(options.signal);
    if (!Number.isSafeInteger(reader.size) || reader.size < SDK_LIMITS.minFileBytes || reader.size > SDK_LIMITS.mediaMaxFileBytes) {
      throw new AutonomiError("MEDIA_FAILED", `Media file size must be from ${SDK_LIMITS.minFileBytes} through ${SDK_LIMITS.mediaMaxFileBytes} bytes`);
    }
    // Already done when the caller prepared the worker; checking again is cheap.
    await this.prepare(options);
    const scope = normalizeScope(options.scope ?? "/");
    if (!this.#messageListenerAttached) {
      navigator.serviceWorker.addEventListener("message", this.#onMessage);
      this.#messageListenerAttached = true;
    }

    const sessionId = randomSessionId();
    const url = new URL(`__autonomi_stream/${sessionId}/file`, new URL(scope, location.origin));
    url.searchParams.set("size", String(reader.size));
    url.searchParams.set("type", reader.contentType || "application/octet-stream");
    url.searchParams.set("name", reader.name);

    let closed = false;
    const source: MediaSource = {
      url: url.href,
      file: {
        address: reader.address,
        name: reader.name,
        size: reader.size,
        contentType: reader.contentType,
      },
      close: () => {
        if (closed) return;
        closed = true;
        this.#sessions.delete(sessionId);
        this.#updateKeepAwake();
        reader.close();
      },
    };
    this.#sessions.set(sessionId, { reader, source });
    this.#updateKeepAwake();
    return source;
  }

  close(): void {
    for (const { source } of this.#sessions.values()) {
      try {
        source.close();
      } catch {
        // Continue releasing the remaining media readers.
      }
    }
    this.#sessions.clear();
    this.#updateKeepAwake();
    if (this.#messageListenerAttached) {
      navigator.serviceWorker.removeEventListener("message", this.#onMessage);
      this.#messageListenerAttached = false;
    }
  }

  #onMessage = async (event: MessageEvent<unknown>): Promise<void> => {
    const data = event.data as {
      type?: string;
      sessionId?: string;
      start?: number;
      length?: number;
      allowShortBlock?: boolean;
      cancellable?: boolean;
    };
    if (data?.type !== "autonomi-file-range") return;
    // Every bridge on this page receives this event. Only the owner may reply
    // through the shared response port.
    if (typeof data.sessionId !== "string" || !this.#sessions.has(data.sessionId)) return;
    const port = event.ports[0];
    if (!port) return;
    const controller = data.cancellable === true ? new AbortController() : undefined;
    if (controller) {
      port.onmessage = (reply) => {
        if (reply.data?.type === "cancel") controller.abort();
      };
    }
    try {
      const { start, length } = data;
      if (
        typeof data.sessionId !== "string" ||
        typeof start !== "number" ||
        typeof length !== "number" ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(length) ||
        start < 0 ||
        length < 0
      ) {
        throw new Error("The service worker requested an invalid file range");
      }
      const session = this.#sessions.get(data.sessionId);
      if (!session) return;
      // An older worker expects an exact response for every request.
      const options = controller ? { signal: controller.signal } : {};
      const bytes = data.allowShortBlock === true
        ? await session.reader.readMediaBlock(start, length, options)
        : await session.reader.read(start, length, options);
      if (controller?.signal.aborted) return;
      const owned =
        bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? bytes
          : bytes.slice();
      port.postMessage({ ok: true, bytes: owned.buffer }, [owned.buffer]);
    } catch (error) {
      if (!controller?.signal.aborted) port.postMessage({ ok: false, error: errorMessage(error) });
    } finally {
      if (controller) {
        port.onmessage = null;
        port.close();
      }
    }
  };

  async #ensureWorker(
    workerUrl: string,
    scope: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!("serviceWorker" in navigator)) {
      throw new AutonomiError(
        "MEDIA_FAILED",
        "Media streaming requires a secure context (HTTPS; localhost is allowed) with service-worker support",
      );
    }
    this.#assertWorkerLocation(workerUrl, scope);
    const scopeUrl = new URL(scope, location.origin).href;
    const registrations = await abortable(
      navigator.serviceWorker.getRegistrations(),
      signal,
    );
    const existing = registrations.find((registration) => registration.scope === scopeUrl);
    const newestWorker = existing?.installing ?? existing?.waiting ?? existing?.active;
    if (newestWorker && newestWorker.scriptURL !== workerUrl) {
      throw new AutonomiError(
        "MEDIA_FAILED",
        `A different service worker is already registered for ${scopeUrl}; ` +
          "merge the Autonomi media bridge into that worker and pass its URL as serviceWorkerUrl",
      );
    }
    // Another attach may have selected a location while registrations were loading.
    this.#assertWorkerLocation(workerUrl, scope);
    this.#workerUrl = workerUrl;
    this.#scope = scope;
    throwIfAborted(signal);
    const registration =
      existing && newestWorker
        ? existing
        : await abortable(
            navigator.serviceWorker.register(workerUrl, { scope }),
            signal,
          );
    await abortable(navigator.serviceWorker.ready, signal);
    if (navigator.serviceWorker.controller?.scriptURL === workerUrl) return;
    if (registration.active?.scriptURL === workerUrl) {
      await waitForController(workerUrl, signal);
      return;
    }
    await waitForController(workerUrl, signal);
  }

  // Messages the worker while any media source is open, and only then.
  #updateKeepAwake(): void {
    if (this.#sessions.size > 0 && this.#keepAwake === undefined) {
      this.#keepAwake = setInterval(() => {
        navigator.serviceWorker.controller?.postMessage(KEEP_AWAKE_MESSAGE);
      }, KEEP_AWAKE_MS);
    } else if (this.#sessions.size === 0 && this.#keepAwake !== undefined) {
      clearInterval(this.#keepAwake);
      this.#keepAwake = undefined;
    }
  }

  #assertWorkerLocation(workerUrl: string, scope: string): void {
    if (this.#workerUrl && (this.#workerUrl !== workerUrl || this.#scope !== scope)) {
      throw new AutonomiError(
        "MEDIA_FAILED",
        "One client cannot use multiple Autonomi media service-worker locations",
      );
    }
  }
}

function normalizeScope(scope: string): string {
  const path = new URL(scope, location.origin).pathname;
  return path.endsWith("/") ? path : `${path}/`;
}

function randomSessionId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function waitForController(workerUrl: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = (): void => {
      if (timeout !== undefined) clearTimeout(timeout);
      navigator.serviceWorker.removeEventListener("controllerchange", changed);
      signal?.removeEventListener("abort", aborted);
    };
    const changed = (): void => {
      if (settled) return;
      if (navigator.serviceWorker.controller?.scriptURL !== workerUrl) return;
      settled = true;
      cleanup();
      resolve();
    };
    const aborted = (): void => {
      if (settled || !signal) return;
      settled = true;
      cleanup();
      reject(abortReason(signal));
    };
    timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new AutonomiError(
          "MEDIA_FAILED",
          "The media service worker did not take control of this page; reload once and retry",
        ),
      );
    }, 10_000);
    navigator.serviceWorker.addEventListener("controllerchange", changed);
    if (signal?.aborted) aborted();
    else {
      signal?.addEventListener("abort", aborted, { once: true });
      changed();
    }
  });
}
