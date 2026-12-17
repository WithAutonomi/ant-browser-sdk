import { AutonomiError, wrapError } from "./errors.js";
import { abortable, abortReason, isAbort, throwIfAborted } from "./internal/abort.js";
import { primePlayback } from "./internal/media.js";
import type { RawFileReader } from "./internal/runtime.js";
import type { PipeOptions, PipeResult, ReadOptions, StreamOptions } from "./types.js";
import { SDK_LIMITS } from "./limits.js";

/** @internal Only the SDK may wrap a WASM reader. Not exported by the package. */
export let createPublicFileReader: (raw: RawFileReader, address: string) => PublicFileReader;

interface PendingRead {
  controller: AbortController;
  operation: Promise<Uint8Array>;
  waiters: number;
  shared: boolean;
}

/** Bounded random-access reader backed by direct WebRTC record fetches. */
export class PublicFileReader {
  /** DataMap address; empty for a private file, which has no network DataMap. */
  readonly address: string;
  readonly name: string;
  readonly size: number;
  readonly contentType: string;

  #raw: RawFileReader;
  #closeReason?: DOMException;
  #active = 0;
  #freed = false;
  #pending = new Map<string, PendingRead>();
  #pipes = new Set<AbortController>();

  private constructor(raw: RawFileReader, address: string) {
    this.#raw = raw;
    this.address = address;
    this.name = raw.name;
    this.size = raw.size;
    this.contentType = raw.contentType;
  }

  static {
    createPublicFileReader = (raw, address) => new PublicFileReader(raw, address);
  }

  get closed(): boolean {
    return this.#closeReason !== undefined;
  }

  /** Read one plaintext range. Reads past end-of-file are truncated. */
  async read(
    start: number,
    length: number,
    options: ReadOptions = {},
  ): Promise<Uint8Array> {
    return this.#read(start, length, options, "range");
  }

  /**
   * Read up to limit bytes for playback. The core can end the block early at
   * a plaintext record boundary. Advance by the returned byte length. An empty
   * result means EOF or a zero limit. Ordinary read() keeps exact ranges.
   */
  async readMediaBlock(start: number, limit: number, options: ReadOptions = {}): Promise<Uint8Array> {
    return this.#read(start, limit, options, "media");
  }

  /**
   * Read a bounded metadata block without advancing playback. Like
   * readMediaBlock(), this can stop at the first record boundary.
   */
  async readMetadataBlock(start: number, limit: number, options: ReadOptions = {}): Promise<Uint8Array> {
    return this.#read(start, limit, options, "metadata");
  }

  /** Best-effort header and index reads for a custom player. No bytes are retained by the SDK. */
  async primePlayback(options: ReadOptions = {}): Promise<void> {
    this.#assertOpen();
    const signal = options.signal;
    throwIfAborted(signal);
    await primePlayback(this, signal ? { signal } : {});
    throwIfAborted(signal);
    if (this.#closeReason) throw this.#closeReason;
  }

  async #read(start: number, length: number, options: ReadOptions, kind: "range" | "media" | "metadata"): Promise<Uint8Array> {
    this.#assertOpen();
    const signal = options.signal;
    throwIfAborted(signal);
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new AutonomiError("OPEN_FILE_FAILED", "Range start must be a non-negative integer");
    }
    if (!Number.isSafeInteger(length) || length < 0 || length > SDK_LIMITS.maxRangeBytes) {
      throw new AutonomiError(
        "OPEN_FILE_FAILED",
        `Range length must be an integer from 0 through ${SDK_LIMITS.maxRangeBytes}`,
      );
    }
    // Equal byte ranges can have different lengths and scheduling effects.
    // Share only unsettled calls of the same kind.
    const key = `${kind}:${start}+${length}`;
    let pending = this.#pending.get(key);
    if (!pending) {
      const controller = new AbortController();
      const operation = this.#call(() => {
        if (kind === "metadata" && this.#raw.readMetadataBlock) {
          return this.#raw.readMetadataBlock(start, length, controller.signal);
        }
        if (kind !== "range" && this.#raw.readMediaBlock) {
          return this.#raw.readMediaBlock(start, length, controller.signal);
        }
        return this.#raw.readRange(start, length, controller.signal);
      }).finally(() => {
        if (this.#pending.get(key)?.controller === controller) this.#pending.delete(key);
      });
      pending = { operation, controller, waiters: 0, shared: false };
      this.#pending.set(key, pending);
    } else {
      pending.shared = true;
    }
    const current = pending;
    current.waiters++;
    try {
      const bytes = await abortable(current.operation, signal, (reason) => {
        if (--current.waiters === 0) {
          if (this.#pending.get(key) === current) this.#pending.delete(key);
          current.controller.abort(reason);
        }
      });
      // A caller may transfer its buffer to a worker immediately.
      return current.shared ? bytes.slice() : bytes;
    } catch (error) {
      if (isAbort(error, signal)) throw error;
      throw wrapError("OPEN_FILE_FAILED", "Could not read the public file range", error);
    }
  }

  /**
   * Write a verified range with the core's bounded, concurrent download pipeline.
   * Closes the destination on success and aborts it on transfer failure. Invalid
   * options leave it untouched. Cancellation during close may happen after the
   * destination has committed. The reader remains reusable until close().
   * Failed reads reject with OPEN_FILE_FAILED; a failed destination write or
   * close rejects with SAVE_FAILED.
   */
  async pipeTo(destination: WritableStream<Uint8Array>, options: PipeOptions = {}): Promise<PipeResult> {
    this.#assertOpen();
    const signal = options.signal;
    throwIfAborted(signal);
    if (typeof WritableStream !== "function" || !(destination instanceof WritableStream)) throw new AutonomiError("OPEN_FILE_FAILED", "The destination must be a WritableStream");
    if (destination.locked) throw new AutonomiError("OPEN_FILE_FAILED", "The destination stream is locked");
    const controller = new AbortController();
    const abort = (): void => controller.abort(abortReason(signal!));
    signal?.addEventListener("abort", abort, { once: true });
    this.#pipes.add(controller);
    const target = forwardTo(destination);
    try {
      return await this.#call(() => this.#raw.pipeTo(target.stream, { ...options, signal: controller.signal }));
    } catch (error) {
      if (isAbort(error, controller.signal)) throw error;
      if (target.failed) throw wrapError("SAVE_FAILED", "Could not write to the destination", target.failure);
      throw wrapError("OPEN_FILE_FAILED", "Could not stream the file to its destination", error);
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#pipes.delete(controller);
    }
  }

  /** Stream a sequential plaintext range while keeping memory use bounded. */
  stream(options: StreamOptions = {}): ReadableStream<Uint8Array> {
    this.#assertOpen();
    const signal = options.signal;
    throwIfAborted(signal);
    const start = options.start ?? 0;
    const end = options.end ?? this.size;
    const chunkSize = options.chunkSize ?? SDK_LIMITS.defaultStreamChunkBytes;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end > this.size
    ) {
      throw new AutonomiError(
        "OPEN_FILE_FAILED",
        "Stream bounds must describe a valid half-open file range",
      );
    }
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > SDK_LIMITS.maxRangeBytes) {
      throw new AutonomiError(
        "OPEN_FILE_FAILED",
        `Stream chunkSize must be an integer from 1 through ${SDK_LIMITS.maxRangeBytes}`,
      );
    }

    const pulls = new AbortController();
    let offset = start;
    let aborted = false;
    let removeAbortListener = (): void => {};
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        if (!signal) return;
        const abort = (): void => {
          aborted = true;
          removeAbortListener();
          pulls.abort(abortReason(signal));
          controller.error(abortReason(signal));
        };
        signal.addEventListener("abort", abort, { once: true });
        removeAbortListener = () => signal.removeEventListener("abort", abort);
      },
      pull: async (controller) => {
        if (aborted) return;
        if (this.#closeReason) {
          removeAbortListener();
          controller.error(new AutonomiError("CLIENT_CLOSED", "Public file reader is closed"));
          return;
        }
        if (offset >= end) {
          removeAbortListener();
          controller.close();
          return;
        }
        try {
          const bytes = await this.read(
            offset,
            Math.min(chunkSize, end - offset),
            { signal: pulls.signal },
          );
          if (aborted) return;
          if (bytes.byteLength === 0) {
            removeAbortListener();
            controller.close();
            return;
          }
          offset += bytes.byteLength;
          controller.enqueue(bytes);
        } catch (error) {
          removeAbortListener();
          if (!aborted) controller.error(error);
        }
      },
      cancel: (reason) => {
        aborted = true;
        pulls.abort(reason);
        removeAbortListener();
      },
    });
  }

  /** Release range caches. The reader cannot be reused after this call. */
  close(): void {
    if (this.#closeReason) return;
    this.#closeReason = new DOMException("The file reader was closed", "AbortError");
    for (const { controller } of this.#pending.values()) {
      controller.abort(this.#closeReason);
    }
    this.#pending.clear();
    for (const pipe of this.#pipes) {
      pipe.abort(this.#closeReason);
    }
    try {
      this.#raw.close();
    } finally {
      this.#freeWhenIdle();
    }
  }

  // A cancelled range can still be settling in WASM. Never free a reader while
  // a raw method holds it, including when close() interrupts a pending pipe.
  async #call<T>(run: () => Promise<T>): Promise<T> {
    this.#active++;
    try {
      return await run();
    } finally {
      this.#active--;
      this.#freeWhenIdle();
    }
  }

  #freeWhenIdle(): void {
    if (this.#closeReason && this.#active === 0 && !this.#freed) {
      this.#freed = true;
      this.#raw.free();
    }
  }

  #assertOpen(): void {
    if (this.#closeReason) {
      throw new AutonomiError("CLIENT_CLOSED", "Public file reader is closed");
    }
  }
}

/**
 * A stream forwarding each operation to the caller's destination, so a failure
 * the destination raised is told apart from one in the read pipeline. Takes the
 * destination's writer on first use, leaving it untouched by an invalid call,
 * and releases it once closed or aborted. Each write still awaits the destination.
 */
function forwardTo(destination: WritableStream<Uint8Array>): {
  readonly stream: WritableStream<Uint8Array>;
  readonly failed: boolean;
  readonly failure: unknown;
} {
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let failed = false;
  let failure: unknown;
  const take = (): WritableStreamDefaultWriter<Uint8Array> => {
    writer ??= destination.getWriter();
    return writer;
  };
  const release = (): void => {
    writer?.releaseLock();
  };
  const forward = async (operation: (writer: WritableStreamDefaultWriter<Uint8Array>) => Promise<void>): Promise<void> => {
    try {
      await operation(take());
    } catch (error) {
      failed = true;
      failure = error;
      // This stream now errors, and aborting an errored stream skips its sink: release here.
      release();
      throw error;
    }
  };
  const stream = new WritableStream<Uint8Array>({
    write: (chunk) => forward((target) => target.write(chunk)),
    close: async () => {
      await forward((target) => target.close());
      release();
    },
    abort: async (reason) => {
      try {
        await take().abort(reason);
      } catch {
        // The pipe has already failed; keep its error.
      } finally { release(); }
    },
  });
  return {
    stream,
    get failed() { return failed; },
    get failure() { return failure; },
  };
}
