import initAntCore, {
  BrowserNetworkClient,
  parseWebRtcDirectMultiaddr,
  decodeMerklePaymentReceipt,
  decodeManifest,
  createManifest,
  createFileLink,
  pointerAddress,
  recoverPointerPayment,
  encryptPublicFile,
  mainnetNetworkDefaults,
  parseManifestLink,
} from "../wasm/ant_core.js";
import { AutonomiError } from "../errors.js";
import type { PipeOptions, PipeResult, WasmSource } from "../types.js";

export interface RawFileReader {
  readonly size: number;
  readonly contentType: string;
  readonly name: string;
  /** A read whose `signal` aborts before it starts does not join the file's room again. */
  readRange(start: number, length: number, options?: RawSignalOptions): Promise<Uint8Array>;
  pipeTo(destination: WritableStream<Uint8Array>, options?: PipeOptions): Promise<PipeResult>;
  close(): void;
  free(): void;
}

/** The core's `BrowserFileReaderOptions`; omitted fields take the core's defaults. */
export interface RawFileReaderOptions {
  /** Treat every read as sequential and fetch ahead of it, as media playback needs. */
  streaming?: boolean;
  /** Cancels the open; one cancelled before it joins its file's swarm room joins none. */
  signal?: AbortSignal;
}

export interface RawDownloadOptions {
  maxMemoryBytes?: number;
  signal?: AbortSignal;
}

/** The options of a core call that only an AbortSignal changes: `joinSwarm`, `readRange`. */
export interface RawSignalOptions {
  signal?: AbortSignal | undefined;
}

/** The core's trailing pointer-write options. It refuses any other key. */
export interface RawPointerWriteOptions {
  /** Awaited with the signed record and payment plan before the wallet is invoked; a rejection pays nothing. */
  onPrepared?: (checkpoint: string) => Promise<void>;
  /** Handed the paid record and proof before storing; the state is stored whatever this does. */
  onPaid?: (value: { record: Uint8Array; proof: Uint8Array }) => Promise<void>;
}

export interface RawNetworkClient {
  connect(expectedPayment?: unknown): Promise<unknown>;
  getPointer(address: string): Promise<unknown>;
  resolvePointer(address: string): Promise<unknown>;
  pointerFinality(address: string): Promise<unknown>;
  createPointer(seed: Uint8Array, target: string, kind: string, network: unknown, pay: (...args: unknown[]) => Promise<unknown>, options: RawPointerWriteOptions): Promise<unknown>;
  updatePointer: RawNetworkClient["createPointer"];
  transferPointer(seed: Uint8Array, recipient: string, network: unknown, pay: (...args: unknown[]) => Promise<unknown>, options: RawPointerWriteOptions): Promise<unknown>;
  storePaidPointer(record: Uint8Array, proof: Uint8Array, network: unknown): Promise<unknown>;
  reconcileFailedUploadPayment(
    checkpoint: string,
    verifyFailure: (attempt: unknown, scope: string) => unknown,
    onCheckpoint: (checkpoint: string) => void | Promise<void>,
  ): Promise<string>;
  findClosest(target: string, onProgress?: (message: string) => void): Promise<unknown>;
  downloadPublicFile(
    file: unknown,
    concurrency: number | undefined,
    onProgress?: (message: string) => void,
    options?: RawDownloadOptions,
  ): Promise<unknown>;
  openPublicFile(
    file: unknown,
    onProgress?: (message: string) => void,
    options?: RawFileReaderOptions,
  ): Promise<RawFileReader>;
  downloadPrivateFile(
    file: unknown,
    concurrency: number | undefined,
    onProgress?: (message: string) => void,
    options?: RawDownloadOptions,
  ): Promise<unknown>;
  openPrivateFile(
    file: unknown,
    onProgress?: (message: string) => void,
    options?: RawFileReaderOptions,
  ): Promise<RawFileReader>;
  /** Quote, pay for, and store one batch; `loadRecord` receives the batch-local index. */
  uploadRecords(
    batch: unknown,
    paymentNetwork: unknown,
    loadRecord: (index: number, address: string, size: number) => Promise<Uint8Array> | Uint8Array,
    payForQuotes: (...args: unknown[]) => Promise<unknown>,
    onProgress?: (message: string) => void,
    checkpoint?: string,
    onCheckpoint?: (checkpoint: string) => void | Promise<void>,
    paymentMode?: string,
    payForMerkle?: (...args: unknown[]) => Promise<unknown>,
  ): Promise<unknown>;
  /**
   * Join the room of the public file at `address` (hex); reads join their
   * file's room themselves. A `signal` that aborts before the join joins
   * stops it, and it joins no room.
   */
  joinSwarm(address: string, options?: RawSignalOptions): Promise<void>;
  /** Leave every room and close every link now, keeping the node transport open. */
  stopSwarm(): void;
  /** The core's `SwarmStats`, snake_case. */
  swarmStats(): unknown;
  /** The core's `RoomStats` of each room the client is in now, snake_case. */
  swarmRoomStats(): unknown;
  close(): void;
  free(): void;
}

export interface WasmBindings {
  mainnetNetworkDefaults(): unknown;
  BrowserNetworkClient: new (endpoints: unknown) => RawNetworkClient;
  parseWebRtcDirectMultiaddr(value: unknown): { multiaddr: string };
  decodeMerklePaymentReceipt?(request: unknown, vault: string, logs: unknown): unknown;
  encryptPublicFile(content: Uint8Array): unknown;
  /** Decode an `ant://` link (ant-client ADR-0006). */
  parseManifestLink(link: string): unknown;
  /** Decode `.ant` manifest bytes (ant-client ADR-0006). */
  decodeManifest(bytes: Uint8Array): unknown;
  createManifest(input: unknown): unknown;
  createFileLink(address: string): string;
  pointerAddress(seed: Uint8Array): string;
  recoverPointerPayment(checkpoint: string, receipt: unknown): unknown;
}

type LoadedSource = ArrayBuffer | WebAssembly.Module;
interface Initialization {
  requested: WasmSource | Promise<WasmSource> | undefined;
  loaded?: LoadedSource;
  promise: Promise<WebAssembly.Module>;
}
let initialization: Initialization | undefined;

/** Initialize the page's shared WASM module. Later explicit sources must match. */
export async function initializeWasm(source?: WasmSource | Promise<WasmSource>): Promise<void> {
  await initializeClientWasm(source);
}

/** The very same compiled module is used by the page and every upload worker. */
export async function initializeClientWasm(
  source?: WasmSource | Promise<WasmSource>,
): Promise<WebAssembly.Module> {
  try {
    if (!initialization) {
      const state: Initialization = {
        requested: source,
        promise: Promise.resolve().then(async () => {
          const loaded = await loadSource(source);
          state.loaded = loaded;
          const module = loaded instanceof WebAssembly.Module
            ? loaded : await WebAssembly.compile(loaded);
          await initAntCore({ module_or_path: module });
          return module;
        }),
      };
      initialization = state;
      void state.promise.catch(() => {
        if (initialization === state) initialization = undefined;
      });
      return await state.promise;
    }
    const state = initialization;
    if (source === undefined || source === state.requested) return await state.promise;
    const [module, requested] = await Promise.all([state.promise, loadSource(source)]);
    if (requested === module || sameSource(state.loaded!, requested)) return module;
    throw new AutonomiError(
      "INITIALIZATION_FAILED",
      "WASM is already initialized with a different source; omit wasm to reuse it or reload the page",
    );
  } catch (error) {
    if (error instanceof AutonomiError) throw error;
    throw new AutonomiError("INITIALIZATION_FAILED", "Could not initialize the Autonomi WASM core", error);
  }
}

async function loadSource(source: WasmSource | Promise<WasmSource> | undefined): Promise<LoadedSource> {
  const resolved = await (source ?? new URL("../wasm/ant_core_bg.wasm", import.meta.url));
  if (resolved instanceof WebAssembly.Module) return resolved;
  if (resolved instanceof ArrayBuffer) return resolved.slice(0);
  if (ArrayBuffer.isView(resolved)) {
    return new Uint8Array(resolved.buffer, resolved.byteOffset, resolved.byteLength).slice().buffer;
  }
  const response = resolved instanceof Response ? resolved : await fetch(resolved);
  if (!response.ok) throw new Error(`Could not load Autonomi WASM (${response.status} ${response.statusText})`);
  return response.arrayBuffer();
}

function sameSource(left: LoadedSource, right: LoadedSource): boolean {
  if (left === right) return true;
  if (!(left instanceof ArrayBuffer) || !(right instanceof ArrayBuffer)) return false;
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

export function getBindings(): WasmBindings {
  return {
    BrowserNetworkClient,
    parseWebRtcDirectMultiaddr,
    decodeMerklePaymentReceipt,
    encryptPublicFile,
    mainnetNetworkDefaults,
    parseManifestLink,
    decodeManifest,
    createManifest,
    createFileLink,
    pointerAddress,
    recoverPointerPayment,
  };
}
