/* tslint:disable */
/* eslint-disable */

/**
 * Incremental self-encryptor used from a worker with a synchronous file reader.
 *
 * Each call to `nextRecord` materializes at most one encrypted record. This
 * lets JavaScript persist the record before asking WASM for the next one,
 * keeping plaintext and ciphertext file-sized buffers out of the page.
 */
export class BrowserFileEncryptor {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Return upload metadata after `nextRecord` has reached `undefined`.
     */
    finish(name: string, content_type: string): any;
    /**
     * Create an encryptor around a synchronous `(offset, length) => Uint8Array` reader.
     *
     * Browsers expose synchronous `File` reads only inside dedicated workers,
     * so page code should construct this class there rather than on the UI thread.
     */
    constructor(file_size: number, read_chunk: Function);
    /**
     * Produce the next encrypted record, or `undefined` once all records are staged.
     */
    nextRecord(): any;
}

/**
 * Random-access file reader. Content memory is bounded independently of file
 * size. The resolved chunk map and seek index remain resident in memory.
 */
export class BrowserFileReader {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Close the reader and release the records its read-ahead holds. Later
     * calls fail; use an AbortSignal to cancel a pipeTo in progress. Records
     * in the client's shared cache stay; that cache is bounded and may serve
     * other readers.
     */
    close(): void;
    /**
     * Write the file to a WritableStream (including a file-system writable).
     * `options` is `{ start?, end?, signal?, onProgress? }`: an optional
     * half-open byte range, an AbortSignal that cancels the operation, and a
     * `(bytesWritten, totalBytes)` callback run after each write.
     *
     * Chunks are fetched concurrently and written in order, at most 4 MiB per
     * write, each awaited before the next; fetching continues during writes
     * until 32 MiB of plaintext is held. Invalid calls reject without touching
     * the destination. Otherwise the destination is closed on success and
     * aborted on failure, and the writer lock is always released. An abort
     * while the destination is closing still rejects, but the destination may
     * already be committed. Returns the BLAKE3 and byte count of the written
     * range.
     */
    pipeTo(writable: any, options?: any | null): Promise<any>;
    /**
     * Read up to 4 MiB. Positions above 4 GiB are supported without truncation.
     * Fractions, negatives, and integers not exactly representable in JS fail.
     * `options` is `{ signal? }`: an AbortSignal that cancels the read. A read
     * cancelled before it starts does not join the file's room again.
     */
    readRange(start: number, length: number, options?: any | null): Promise<Uint8Array>;
    readonly contentType: string;
    readonly name: string;
    /**
     * Exact plaintext byte count as a JavaScript safe integer.
     */
    readonly size: number;
}

/**
 * Shared Saorsa iterative lookup state driven by browser WebRtcDirect.
 */
export class BrowserIterativeLookup {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Add validated bootstrap or FIND_NODE candidates.
     */
    addCandidates(nodes: any): void;
    /**
     * Construct a browser lookup using the same scheduler as native QUIC.
     */
    constructor(target: string, count: number, alpha: number, max_iterations: number);
    /**
     * Peer IDs selected for network queries, in query order.
     */
    queriedPeers(): any;
    /**
     * Successful responders in final closest-first order.
     */
    results(): any;
    /**
     * Run the complete shared Saorsa walk through a WebRtcDirect batch callback.
     */
    run(query_batch: Function): Promise<string>;
}

/**
 * Stateful Autonomi browser client sharing Rust lookup and data workflows.
 */
export class BrowserNetworkClient {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Close all pooled WebRTC associations.
     */
    close(): void;
    /**
     * Authenticate the first usable configured seed in this client's own pool.
     * Remaining seeds connect in the background within the bootstrap bound.
     */
    connect(expected_payment?: any | null): Promise<any>;
    /**
     * Create the pointer `owner_seed` controls, pointing at `target`, and pay
     * for it through the same wallet callback file uploads take.
     *
     * `kind` is `"chunk"` or `"pointer"`. Refused before anything is paid if
     * the pointer already exists.
     *
     * `options` is `{ onPrepared, onSubmission, onPaid }`, each optional.
     * An unknown option is refused before anything is paid.
     *
     * - `onPrepared` is awaited with an opaque checkpoint string, the signed
     *   record and its payment plan (never the owner seed), before the
     *   wallet is asked to pay. Persist it durably before it settles; if it
     *   fails, or does not settle within 30 seconds, nothing is paid.
     * - `onSubmission` is handed what the wallet reports for each
     *   transaction it broadcasts, `{ transactionHash }` or
     *   `{ transactionHashes }`, and the wallet waits on its promise. Keep
     *   it: with the checkpoint, [`recover_pointer_payment`] rebuilds the
     *   paid state once the transaction is confirmed, so a page lost before
     *   the receipt never pays twice.
     * - `onPaid` is called with `{ record, proof }` once the state is paid
     *   for and before it is stored. Keep both: if storing fails, or the page
     *   is lost, [`Self::store_paid_pointer`] stores the same state without
     *   paying again.
     *
     * Nothing is paid unless `pay_for_quotes` is called. A write that fails
     * before calling it says "payment was not submitted"; any later failure
     * may have paid, and is recovered from what the callbacks were handed.
     * Without `onPrepared` and `onSubmission` there is nothing to recover
     * from: a page lost between the broadcast and its receipt pays again on
     * retry.
     */
    createPointer(owner_seed: Uint8Array, target: string, kind: string, payment_network: any, pay_for_quotes: Function, options?: any | null): Promise<any>;
    /**
     * Download a private file into one JavaScript Uint8Array. Takes the same
     * arguments as downloadPublicFile; openPrivateFile and pipeTo support
     * files that cannot fit in one JavaScript buffer.
     */
    downloadPrivateFile(file: any, concurrency?: number | null, on_progress?: Function | null, options?: any | null): Promise<any>;
    /**
     * Download a public file into one JavaScript Uint8Array, using bounded
     * WASM buffers. `options` is `{ maxMemoryBytes?, signal? }`: the largest
     * output buffer to allocate, and an AbortSignal that cancels the download.
     * For disk-backed downloads use openPublicFile and reader.pipeTo(writable).
     */
    downloadPublicFile(file: any, concurrency?: number | null, on_progress?: Function | null, options?: any | null): Promise<any>;
    /**
     * Run Saorsa's iterative closest-node lookup over Rust-owned DataChannels.
     */
    findClosest(target: string, on_progress?: Function | null): Promise<any>;
    /**
     * Read a pointer, or `null` if the network holds none at `address`.
     *
     * The record is verified and must be named by at least two of the close
     * group, as for a native read.
     */
    getPointer(address: string): Promise<any>;
    /**
     * Join the room of the public file at `address`, so other clients reading
     * it can serve this one, and this one them. Every read of the file does
     * this itself; joining before a read gives the client time to meet the
     * others first, so more of the file comes from them. Reads the file's
     * DataMap, whose root names the room. `options` is `{ signal? }`: an
     * AbortSignal that cancels the join. A join aborted before it has the
     * root map stops reading it and joins no room, so nothing looks up the
     * room; once it has joined, aborting changes nothing.
     *
     * Errors are JavaScript values so an AbortSignal's reason reaches the
     * caller.
     */
    joinSwarm(address: string, options?: any | null): Promise<void>;
    /**
     * Construct a reusable client around stable WebRTC Direct seed addresses.
     */
    constructor(endpoints: any);
    /**
     * Resolve a private file from its DataMap for random-access range reads.
     * `options` is as for `openPublicFile`.
     */
    openPrivateFile(file: any, on_progress?: Function | null, options?: any | null): Promise<BrowserFileReader>;
    /**
     * Resolve and validate a public file for random-access range reads.
     * `options` is an object of `BrowserFileReaderOptions`, such as
     * `{ streaming: true }`; omitted fields take their defaults. Its
     * `signal`, an AbortSignal, cancels the open: an open cancelled before
     * it joins the file's swarm room joins none. Errors are JavaScript values
     * so an AbortSignal's reason reaches the caller.
     */
    openPublicFile(file: any, on_progress?: Function | null, options?: any | null): Promise<BrowserFileReader>;
    /**
     * Ask the whole close group whether the pointer at `address` is final,
     * and on what. Only `status: "final"` means one final state, held by a
     * majority of the group, with no rival.
     */
    pointerFinality(address: string): Promise<any>;
    /**
     * Resolve a definitively failed payment, persist the updated checkpoint, and return it.
     *
     * Call only after the original upload and wallet request have finished. The trusted
     * `verify_failure(attempt, scope)` callback must independently verify the entire
     * journal against the original wallet/payment network, without submitting payment.
     * It returns `{ status: "notSubmitted", evidence: {...} }` only when it can prove
     * the wallet never submitted and cannot still submit, or
     * `{ status: "reverted", transactionHashes: [...], evidence: {...} }` after verifying
     * final reverts for every transaction. A missing receipt or timeout is insufficient.
     *
     * Rust checks the result against the journal; the callback owns wallet/chain
     * verification, just as payment callbacks own confirmation. Failure evidence is
     * archived, confirmed proofs are retained, and persistence is awaited before return.
     * Resume the normal upload explicitly with the returned checkpoint.
     */
    reconcileFailedUploadPayment(snapshot: string, verify_failure: Function, on_checkpoint: Function): Promise<string>;
    /**
     * Follow a chain of pointers to the target at its end.
     */
    resolvePointer(address: string): Promise<any>;
    /**
     * Sets how many records this client sends other readers at once while
     * downloads of its own run: from 0 to 4 (more is taken as 4), and 1
     * until set. A client not reading sends 4. Sends already running finish.
     */
    setSwarmUploadsWhileReading(uploads: number): void;
    /**
     * Stop sharing now: leave every swarm room, close every link to another
     * reader and join no room after, while the connections to the nodes
     * stay open for the operations still running, such as a paid write
     * still settling. Reads go on, from the nodes alone. `close` does this
     * too.
     */
    stopSwarm(): void;
    /**
     * Store a pointer state already paid for, from the `record` and `proof`
     * an earlier write handed to its `onPaid` callback or
     * [`recover_pointer_payment`] rebuilt. Pays nothing.
     *
     * Storers accept a proof only while its quotes are under a day old; a
     * failure with an older proof, by this device's clock, says so.
     */
    storePaidPointer(record: Uint8Array, proof: Uint8Array, payment_network: any): Promise<any>;
    /**
     * The same, for each room this client is in now: `{ tag, ... }` per
     * room, one room per file read lately. A read reports its file's room as
     * `Swarm room <tag>` once it resolves the file, and every link of the
     * room carries a data channel labelled `ant-swarm-<tag>`, so a page can
     * tell which file each link and count belongs to.
     */
    swarmRoomStats(): any;
    /**
     * What this client fetched from and served to other clients reading the
     * same files: records and bytes each way, records that failed their
     * check, and the links and rooms open now.
     */
    swarmStats(): any;
    /**
     * Hand the pointer `owner_seed` controls over to the pointer at
     * `recipient`, for good, and pay for the final state. `options` is as
     * for [`Self::create_pointer`].
     *
     * Readers of the pointer's address are redirected to `recipient`, which
     * only its owner can move, and `owner_seed` can change nothing any more.
     * Refused before anything is paid if the pointer is already final, or if
     * `recipient` does not exist or leads back to this pointer. Check the
     * result with [`Self::pointer_finality`] before relying on it.
     */
    transferPointer(owner_seed: Uint8Array, recipient: string, payment_network: any, pay_for_quotes: Function, options?: any | null): Promise<any>;
    /**
     * Point the pointer `owner_seed` controls at `target`, one past the
     * counter the network serves (or create it), and pay for the new state.
     * `options` is as for [`Self::create_pointer`].
     */
    updatePointer(owner_seed: Uint8Array, target: string, kind: string, payment_network: any, pay_for_quotes: Function, options?: any | null): Promise<any>;
    /**
     * Self-encrypt, quote, pay through a wallet callback, and store a public file.
     */
    uploadPublicFile(content: Uint8Array, name: string, content_type: string, payment_network: any, pay_for_quotes: Function, on_progress?: Function | null, checkpoint?: string | null, on_checkpoint?: Function | null, payment_mode?: string | null, pay_for_merkle?: Function | null): Promise<any>;
    /**
     * Quote, pay for, and store one batch of caller-staged records.
     *
     * Callers that cannot hold a whole file's encrypted records at once stage
     * and upload consecutive batches. Each batch is its own payment and
     * checkpoint scope; the shared coordinator selects single-node or Merkle
     * payment for it exactly as for a complete file. Records are loaded
     * lazily and verified against their addresses on every load.
     */
    uploadRecords(batch: any, payment_network: any, load_record: Function, pay_for_quotes: Function, on_progress?: Function | null, checkpoint?: string | null, on_checkpoint?: Function | null, payment_mode?: string | null, pay_for_merkle?: Function | null): Promise<any>;
    /**
     * Quote, pay for, and upload records produced by `BrowserFileEncryptor`.
     *
     * Record bytes are requested lazily from the asynchronous JavaScript
     * callback, allowing the page to keep them in IndexedDB rather than WASM.
     */
    uploadStagedPublicFile(staged: any, payment_network: any, load_record: Function, pay_for_quotes: Function, on_progress?: Function | null, checkpoint?: string | null, on_checkpoint?: Function | null, payment_mode?: string | null, pay_for_merkle?: Function | null): Promise<any>;
}

/**
 * Native BLAKE3 content address.
 */
export function contentAddress(content: Uint8Array): string;

/**
 * Format a public file link using the shared link grammar.
 */
export function createFileLink(address: string): string;

/**
 * Build canonical `.ant` bytes and a compact share link without network I/O.
 */
export function createManifest(input: any): any;

/**
 * Decode the bytes of a `.ant` manifest file (ADR-0006).
 */
export function decodeManifest(bytes: Uint8Array): any;

/**
 * Decode a confirmed vault event using the native ABI and prepared request.
 */
export function decodeMerklePaymentReceipt(request: any, vault: string, logs: any): any;

/**
 * Decode a native public DataMap for browser-side record retrieval.
 */
export function decodePublicDataMap(content: Uint8Array): any;

/**
 * Native public DataMap decoding and whole-file reconstruction.
 */
export function decryptPublicFile(data_map_content: Uint8Array, encrypted_contents: Array<any>): Uint8Array;

/**
 * Native `self_encryption` plus public DataMap generation.
 */
export function encryptPublicFile(content: Uint8Array): any;

/**
 * Read bundled mainnet WebRTC seeds and evmlib payment defaults without I/O.
 */
export function mainnetNetworkDefaults(): any;

/**
 * Validate and normalize browser bootstrap and public-file metadata.
 */
export function parseBrowserManifest(value: any): any;

/**
 * Decode an `ant://manifest/...` link, an `ant://<address>` file link
 * or a bare address (ADR-0006). A manifest comes back with its entries,
 * embedded DataMaps included as bytes ready for `downloadPrivateFile`;
 * a file link comes back as `{ kind: "file", address }`.
 */
export function parseManifestLink(link: string): any;

/**
 * Decode and bound-check a complete WebRTC browser response frame.
 */
export function parseResponseFrame(frame: Uint8Array): any;

/**
 * Validate and normalize a WebRTC Direct multiaddress in shared Rust.
 */
export function parseWebRtcDirectMultiaddr(endpoint: any): any;

/**
 * Compute the native EVM `PaymentQuote` hash.
 */
export function paymentQuoteHash(signed_bytes: Uint8Array, public_key: Uint8Array, signature: Uint8Array): string;

/**
 * The address of the pointer an owner seed controls, computed offline.
 */
export function pointerAddress(owner_seed: Uint8Array): string;

/**
 * Rebuild an already-paid state, `{ record, proof }` for
 * [`BrowserNetworkClient::store_paid_pointer`], from the checkpoint a write
 * handed `onPrepared` and the receipt of the payment that followed it, or
 * the submission `onSubmission` was handed: `{ transactionHash }` or
 * `{ transactionHashes: { <quote hash>: <transaction hash> } }`.
 *
 * Does not quote, sign, submit payment, or contact the network. A keyed
 * receipt must name this checkpoint's quote; beyond that the transaction is
 * not checked, so confirm it on chain first. Only use an application's own
 * persisted checkpoint; this never authorizes fresh payment.
 */
export function recoverPointerPayment(checkpoint: string, receipt: any): any;

/**
 * Build the ICE-lite answer pinned by a WebRTC Direct endpoint.
 */
export function serverAnswerFromEndpoint(endpoint: any, ice_credential: string): any;

/**
 * Install a readable panic hook for browser developer tools.
 */
export function start(): void;

/**
 * Verify one content-addressed record with native BLAKE3.
 */
export function verifyRecord(address: string, content: Uint8Array): string;

/**
 * Fully verify a storage quote before exposing it to a wallet signer.
 */
export function verifyStorageQuote(quote: any, expected_address: string, expected_peer_id: string): any;

/**
 * Derive the v2 server ufrag from an unchanged browser local description.
 */
export function webRtcDirectV2ServerCredential(local_sdp: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly browsernetworkclient_reconcileFailedUploadPayment: (a: number, b: number, c: number, d: any, e: any) => any;
    readonly __wbg_browserfileencryptor_free: (a: number, b: number) => void;
    readonly __wbg_browserfilereader_free: (a: number, b: number) => void;
    readonly __wbg_browseriterativelookup_free: (a: number, b: number) => void;
    readonly browserfileencryptor_finish: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly browserfileencryptor_new: (a: number, b: any) => [number, number, number];
    readonly browserfileencryptor_nextRecord: (a: number) => [number, number, number];
    readonly browserfilereader_close: (a: number) => void;
    readonly browserfilereader_contentType: (a: number) => [number, number];
    readonly browserfilereader_name: (a: number) => [number, number];
    readonly browserfilereader_pipeTo: (a: number, b: any, c: number) => any;
    readonly browserfilereader_readRange: (a: number, b: number, c: number, d: number) => any;
    readonly browserfilereader_size: (a: number) => number;
    readonly browseriterativelookup_addCandidates: (a: number, b: any) => [number, number];
    readonly browseriterativelookup_new: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly browseriterativelookup_queriedPeers: (a: number) => [number, number, number];
    readonly browseriterativelookup_results: (a: number) => [number, number, number];
    readonly browseriterativelookup_run: (a: number, b: any) => any;
    readonly contentAddress: (a: number, b: number) => [number, number];
    readonly createFileLink: (a: number, b: number) => [number, number, number, number];
    readonly createManifest: (a: any) => [number, number, number];
    readonly decodeManifest: (a: number, b: number) => [number, number, number];
    readonly decodeMerklePaymentReceipt: (a: any, b: number, c: number, d: any) => [number, number, number];
    readonly decodePublicDataMap: (a: number, b: number) => [number, number, number];
    readonly decryptPublicFile: (a: number, b: number, c: any) => [number, number, number];
    readonly encryptPublicFile: (a: number, b: number) => [number, number, number];
    readonly mainnetNetworkDefaults: () => [number, number, number];
    readonly parseBrowserManifest: (a: any) => [number, number, number];
    readonly parseManifestLink: (a: number, b: number) => [number, number, number];
    readonly parseResponseFrame: (a: number, b: number) => [number, number, number];
    readonly parseWebRtcDirectMultiaddr: (a: any) => [number, number, number];
    readonly paymentQuoteHash: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly serverAnswerFromEndpoint: (a: any, b: number, c: number) => [number, number, number];
    readonly start: () => void;
    readonly verifyRecord: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly verifyStorageQuote: (a: any, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly webRtcDirectV2ServerCredential: (a: number, b: number) => [number, number, number, number];
    readonly __wbg_browsernetworkclient_free: (a: number, b: number) => void;
    readonly browsernetworkclient_close: (a: number) => void;
    readonly browsernetworkclient_connect: (a: number, b: number) => any;
    readonly browsernetworkclient_createPointer: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: any, i: any, j: number) => any;
    readonly browsernetworkclient_downloadPrivateFile: (a: number, b: any, c: number, d: number, e: number) => any;
    readonly browsernetworkclient_downloadPublicFile: (a: number, b: any, c: number, d: number, e: number) => any;
    readonly browsernetworkclient_findClosest: (a: number, b: number, c: number, d: number) => any;
    readonly browsernetworkclient_getPointer: (a: number, b: number, c: number) => any;
    readonly browsernetworkclient_joinSwarm: (a: number, b: number, c: number, d: number) => any;
    readonly browsernetworkclient_new: (a: any) => [number, number, number];
    readonly browsernetworkclient_openPrivateFile: (a: number, b: any, c: number, d: number) => any;
    readonly browsernetworkclient_openPublicFile: (a: number, b: any, c: number, d: number) => any;
    readonly browsernetworkclient_pointerFinality: (a: number, b: number, c: number) => any;
    readonly browsernetworkclient_resolvePointer: (a: number, b: number, c: number) => any;
    readonly browsernetworkclient_setSwarmUploadsWhileReading: (a: number, b: number) => void;
    readonly browsernetworkclient_stopSwarm: (a: number) => void;
    readonly browsernetworkclient_storePaidPointer: (a: number, b: number, c: number, d: number, e: number, f: any) => any;
    readonly browsernetworkclient_swarmRoomStats: (a: number) => [number, number, number];
    readonly browsernetworkclient_swarmStats: (a: number) => [number, number, number];
    readonly browsernetworkclient_transferPointer: (a: number, b: number, c: number, d: number, e: number, f: any, g: any, h: number) => any;
    readonly browsernetworkclient_updatePointer: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: any, i: any, j: number) => any;
    readonly browsernetworkclient_uploadPublicFile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: any, i: any, j: number, k: number, l: number, m: number, n: number, o: number, p: number) => any;
    readonly browsernetworkclient_uploadRecords: (a: number, b: any, c: any, d: any, e: any, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => any;
    readonly browsernetworkclient_uploadStagedPublicFile: (a: number, b: any, c: any, d: any, e: any, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => any;
    readonly pointerAddress: (a: number, b: number) => [number, number, number, number];
    readonly recoverPointerPayment: (a: number, b: number, c: any) => [number, number, number];
    readonly BrotliDecoderCreateInstance: (a: number, b: number, c: number) => number;
    readonly BrotliDecoderDecompress: (a: number, b: number, c: number, d: number) => number;
    readonly BrotliDecoderDecompressPrealloc: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => void;
    readonly BrotliDecoderDecompressStream: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly BrotliDecoderDecompressStreaming: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly BrotliDecoderDecompressWithReturnInfo: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly BrotliDecoderDestroyInstance: (a: number) => void;
    readonly BrotliDecoderErrorString: (a: number) => number;
    readonly BrotliDecoderFreeU8: (a: number, b: number, c: number) => void;
    readonly BrotliDecoderFreeUsize: (a: number, b: number, c: number) => void;
    readonly BrotliDecoderGetErrorCode: (a: number) => number;
    readonly BrotliDecoderGetErrorString: (a: number) => number;
    readonly BrotliDecoderHasMoreOutput: (a: number) => number;
    readonly BrotliDecoderIsFinished: (a: number) => number;
    readonly BrotliDecoderIsUsed: (a: number) => number;
    readonly BrotliDecoderMallocU8: (a: number, b: number) => number;
    readonly BrotliDecoderMallocUsize: (a: number, b: number) => number;
    readonly BrotliDecoderSetParameter: (a: number, b: number, c: number) => void;
    readonly BrotliDecoderTakeOutput: (a: number, b: number) => number;
    readonly BrotliDecoderVersion: () => number;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___wasm_bindgen_75c5b43bb1a48c51___JsValue__core_608f92abc48d28da___result__Result_____wasm_bindgen_75c5b43bb1a48c51___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___js_sys_2246999dfd1b0ec1___Function_fn_wasm_bindgen_75c5b43bb1a48c51___JsValue_____wasm_bindgen_75c5b43bb1a48c51___sys__Undefined___js_sys_2246999dfd1b0ec1___Function_fn_wasm_bindgen_75c5b43bb1a48c51___JsValue_____wasm_bindgen_75c5b43bb1a48c51___sys__Undefined_______true_: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___wasm_bindgen_75c5b43bb1a48c51___JsValue__js_sys_2246999dfd1b0ec1___Promise__true_: (a: number, b: number, c: any) => any;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___wasm_bindgen_75c5b43bb1a48c51___JsValue______true_: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___wasm_bindgen_75c5b43bb1a48c51___JsValue______true__3: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke___wasm_bindgen_75c5b43bb1a48c51___JsValue______true__4: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke_______true_: (a: number, b: number) => void;
    readonly wasm_bindgen_75c5b43bb1a48c51___convert__closures_____invoke_______true__1_: (a: number, b: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
