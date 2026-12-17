# Autonomi Browser SDK

Build browser applications that connect directly to Autonomi storage nodes over
certificate-pinned WebRTC. The SDK combines the shared Rust client compiled to
WebAssembly with browser-native file handling, wallet adapters, progress events,
downloads, save flows, and random-access media streaming.

No gateway proxies file data: the browser authenticates nodes and communicates
with them directly.

> [!WARNING]
> This SDK and the direct-browser protocol are experimental. Pin the SDK version
> and test it against the exact `ant-node` version used by your deployment.

## Features

- Certificate-pinned WebRTC Direct connections and authenticated node discovery
- Public and private uploads with self-encryption and verified downloads
- Multi-file uploads with a shared payment plan and resumable checkpoints
- Incremental `File` and `Blob` processing in a worker with IndexedDB staging,
  in storage-bounded windows when a file does not fit the origin's quota
- Optional Ethers v6 and Wagmi/Viem payment adapters
- A wallet-independent `PaymentProvider` interface
- Explicit quote review before wallet payment
- Bounded random-access reads and seekable `<video>` or `<audio>` sources
- Stable SDK error codes and operation-level progress events

## Installation

Install the core package:

```bash
npm install @withautonomi/ant-browser-sdk
```

Install only the wallet integration your application uses:

```bash
# Ethers v6
npm install ethers

# Wagmi v3 with Viem
npm install @wagmi/core viem
```

The package is ESM-only. Installing or building it with npm requires Node.js
20.19 or newer.

## Upgrading from 0.1.5 to 0.2.0

Applications using `^0.1.5` need an explicit upgrade.

```bash
npm install --save-exact @withautonomi/ant-browser-sdk@0.2.0
```

Deploy the JavaScript, WASM and [media service worker](#seekable-media)
from the same package. Update any custom WASM URL and reload open pages.
A build missing the reader or staged upload functions fails initialization.

| What you do today | What changes in 0.2.0 |
| --- | --- |
| Play a video with `createMediaSource()` | The updated worker can return playable bytes at record boundaries. Header and MP4 index reads start automatically for recognized media. |
| Build a custom player | Use [media and metadata blocks](#custom-players) for playback and index probes. Keep `read()` for an exact range. |
| Upload one file at a time | `upload()` still supports storage-bounded windows. Use [`uploadBatch()`](#upload-several-files-together) when several files should share a payment plan. |
| Review wallet transactions | In `auto` mode, a transient Merkle preparation failure can lead to several per-record payments. Review each plan or explicitly select `merkle` to disallow fallback. |
| Open a manifest | The core checks portable paths during creation and decoding. Fix names that collide across platforms before exporting. |

The SDK bundles [ant-core from ant-client `645ed9e`](https://gitlab.com/autonomi/ant-client/-/commit/645ed9e902a859fb8a460a3453f014e2c54ae226).
It shares record verification and streaming policy with native clients.
WebRTC connection limits, service workers and MP4 probing are browser choices.
Existing file addresses, DataMaps and IndexedDB storage require no migration.

## Network defaults

The SDK reads mainnet configuration from the bundled Rust core:

```ts
import { AutonomiClient, getNetworkDefaults } from "@withautonomi/ant-browser-sdk";

const defaults = await getNetworkDefaults();
// defaults: { id, seeds, payment, rpcUrl }
// `seeds` contains only WebRTC Direct multiaddresses, never native QUIC addresses.
const client = await AutonomiClient.connect();
// Equivalent: AutonomiClient.connect({ network: "mainnet", payment, onProgress });
```

`getNetworkDefaults()` returns seven bundled, certificate-pinned mainnet WebRTC
seeds along with the mainnet payment identity and public RPC URL. `connect()`
uses that profile, checks the authenticated payment identity, and supplies all
seven seeds to the shared network client. Reading defaults does not dial nodes
or contact the RPC. Use an explicit address or trusted custom profile for a devnet.

To use an application-owned network, pass a profile:

```ts
const client = await AutonomiClient.connect({
  network: {
    id: "my-devnet",
    seeds: trustedWebRtcMultiaddrs,
    payment: expectedPaymentNetwork,
  },
  payment,
});
```

Profiles require at least one distinct, complete WebRTC Direct multiaddress.
`connectNetwork(profile, options)` also remains available. The SDK validates all
seeds before dialing, authenticates up to four concurrently, and checks the
authenticated payment identity against the profile. The first usable seed
establishes the connection; successful sessions remain in the network client's
pool for discovery and transfers. Other seeds continue connecting within the
same bound. A custom profile never falls back to mainnet.
Existing `connect(multiaddr, options)` behavior is unchanged.

`getNetworkDefaults({ wasm, signal })` supports a custom WASM source and
cancellation. Its frozen result can also supply `rpcUrl` when configuring Ethers
or a Wagmi public-client transport for mainnet; wallet providers and explicit
application RPC settings remain authoritative. Payment adapters still verify
provider chains. Obtaining defaults loads WASM as needed and issues no EVM RPC.

### Adding mainnet seeds (SDK maintainers)

The shared client owns `ant-core/resources/bootstrap_peers.toml`, with `quic` and
`webrtc` arrays of multiaddresses. Native release packaging ships the same file;
WASM exposes only `webrtc`. To activate browser defaults:

1. Add verified full `/ip4|ip6/.../udp/.../webrtc-direct/certhash/.../p2p/...`
   addresses to `webrtc`. Keep `quic` addresses in their own array.
2. Merge the shared source to `ant-client` main and run `npm run sync:wasm`, which
   builds a clean checkout of main. Commit all generated WASM files and provenance
   together.
3. Run the SDK checks, example builds, package checks, and a compatible browser
   devnet test. Validate the real mainnet seeds before publishing the SDK.

No TypeScript endpoint constants or connection changes are needed when the seed
list is populated. Publish updated artifacts when seeds change and retain an
operational overlap for old certificate pins.

## Quick start

Connect with one complete WebRTC Direct multiaddress, then download a public file
by its DataMap address:

```ts
import { AutonomiClient } from "@withautonomi/ant-browser-sdk";

const bootstrapMultiaddr =
  "/ip4/203.0.113.10/udp/24000/webrtc-direct/certhash/.../p2p/...";
const publicFileAddress = "0123456789abcdef...";

const client = await AutonomiClient.connect(bootstrapMultiaddr, {
  onProgress: ({ operation, message }) => {
    console.log(`[${operation}] ${message}`);
  },
});

try {
  const result = await client.download(publicFileAddress);
  const url = URL.createObjectURL(result.blob);

  console.log(result.file.name, result.hash, url);
  // Assign `url` to an image, link, or other browser element as needed.
  // Call URL.revokeObjectURL(url) when the element no longer uses it.
} finally {
  client.close();
}
```

`AutonomiClient.connect()` initializes the bundled WASM module, validates the
multiaddress in Rust, opens a certificate-pinned WebRTC DataChannel, and
authenticates the bootstrap node's ML-DSA identity. A single direct endpoint is
enough: authenticated peers can advertise additional WebRTC Direct addresses
during closest-node lookup.

Connection setup reads the payment chain ID and token/vault addresses from the
authenticated HELLO. `client.connection.paymentNetwork` and
`client.connection.bootstrap.payment` expose `chainId` as a non-negative safe
integer. Nodes never advertise an RPC URL. Connecting and reading files require
no EVM RPC access; payment adapters use the application's or wallet's provider
and verify its chain before approval or payment.

Applications can pin their own payment identity when connecting:

```ts
const client = await AutonomiClient.connect(bootstrapMultiaddr, {
  expectedPaymentNetwork: {
    chainId: applicationChainId,
    paymentTokenAddress: applicationTokenAddress,
    paymentVaultAddress: applicationVaultAddress,
  },
});
```

All three fields must match the authenticated HELLO; contract comparison ignores
case. A mismatch rejects with `NETWORK_MISMATCH` before creating the network
client or invoking a payment provider. The policy is copied when `connect()` is
called. Omitting it accepts the authenticated node's advertised payment identity.
Authentication establishes who advertised the identity; this optional policy
establishes which identity the application expects. Neither path needs an EVM RPC.

This SDK uses browser protocol v5 and browser manifest v6. Upgrade the node,
Rust/WASM client, and SDK together; older protocol versions are rejected. The bootstrap node must advertise the
`chunk_protocol` capability used by the shared ant-core Client.

Pass `wasm` when the bundled WASM asset must be served from a custom location.
Deploy the binary and JavaScript from the same package version and use a
versioned asset URL. Initialization rejects a binary missing the required reader or staged upload exports
with `INITIALIZATION_FAILED`. You can retry with the matching binary.
The SDK compiles one module per page and shares that exact module with every
`File`/`Blob` upload worker. Later connections without `wasm` reuse it. An explicit
later source must contain the same bytes (or be the same compiled module);
conflicts reject with `INITIALIZATION_FAILED`. Reload the page to change modules.
Calling the exported `initializeWasm(source)` ahead of `connect()` uses this same
shared initialization, including for workers. Cancelling one connection stops
that caller waiting without cancelling initialization needed by other clients.

## Upload files

Uploads require a payment provider. Configure one when connecting or override it
for an individual upload:

```ts
const client = await AutonomiClient.connect(bootstrapMultiaddr, { payment });

const result = await client.upload(file, {
  onProgress: ({ message }) => updateStatus(message),
});

console.log(result.file.address);
console.log(result.storageCostAtto);
console.log(result.transactionHash);
```

`File` and `Blob` inputs are incrementally self-encrypted in a dedicated worker.
Encrypted records are staged in IndexedDB instead of being accumulated in page
memory. A file whose encrypted records fit the origin's storage quota is staged
and uploaded as one batch. A larger file is uploaded in windows: the worker stages
as many records as the quota estimate allows, the native coordinator quotes, pays
for, and stores that window, and the SDK deletes it before the worker continues.
Each record is encrypted once, and IndexedDB never holds more than one window. A
window ends early if IndexedDB runs out of space before the estimate, and must hold
at least one encrypted record of up to 4 MiB. Windowing relies on the browser
reusing the space of deleted records. Chromium incognito profiles keep IndexedDB in
memory and did not reuse that space in testing, so there a file larger than the
quota fails after its first window with a retained recovery.

Each window is a separate payment batch. `paymentMode: "auto"` applies the native
Merkle threshold to each window, and every window that needs payment requires its
own wallet transaction. Progress reports the window's record positions within the
whole file, and `staging` progress counts records encrypted so far.

After failure or cancellation, the `File` or `Blob` is retained for explicit
resume or discard, together with the window being uploaded; completed windows are
already released. Resuming uploads that staged window again, then re-encrypts the
file in the worker to continue after it. A partially staged window is cleared
when staging fails.

Use a `Uint8Array` for an in-memory upload. A name is optional and defaults to
`public-file.bin`. The SDK copies the byte array so later application edits cannot
change a resumed upload:

```ts
await client.upload(bytes, {
  name: "notes.txt",
  contentType: "text/plain",
});
```

The core checks encrypted chunks for recognizable file headers before payment
where the bytes are available. An admission rejection can stop later payments.
Retain existing proof and payment history if this happens partway through
an upload. The browser SDK accepts file inputs and handles encryption.

The Rust core owns content addressing, closest-node selection, storage-quote and
commitment verification, payment-total calculation, quorum storage, fallback,
and retries. A payment provider receives verified quotes or a prepared Merkle transaction.

Upload preparation follows native ant-core's witnessed discovery flow: request
twenty initial responders, then fall back to seven if the wide lookup fails.
Both attempts use normal lookup behavior; WASM adds no special recovery probe,
cache bypass, or relaxed threshold. Like native's dial cache, browser endpoint
suppression applies to failed connections, not failed or grace-cancelled
FIND_NODE requests. Discovery failures therefore do not put otherwise reachable
endpoints into the connection-failure cache. Payment is requested only after its batch passes preparation. A recovery handle means input was retained, not that payment
was made: inspect both `payments` and `pendingPayments` before presenting retry
actions.

Uploads are public by default. Persist the returned DataMap address in application
storage if it must survive a page reload; `client.files` is only an in-memory list
of public files for the current client instance.

Uploads use the shared native coordinator. `paymentMode` defaults to `"auto"`,
which selects Merkle payment at 64 distinct unpaid records. The browser
collects up to two candidate pools at a time across uploads on one client.
If preparation times out, loses network connectivity or runs short of peers,
the core switches to per-record quotes in waves of up to 64. This can cost
more and require several wallet confirmations. `onProgress` reports the
failed pool number, reason and switch before fresh quotes are collected.
Wallet and recovery failures never trigger a change of payment method. Set
`paymentMode: "single"` or `paymentMode: "merkle"` to force a mode. Ethers and
wagmi providers support both; custom providers implement optional `payMerkle`
to submit Rust-generated calldata and decode the confirmed receipt through
`context.decodeReceipt(receipt.logs)`. Forced Merkle never falls back silently.
Results report the mode actually used as `paymentMode`, like native
`payment_mode_used`: `"merkle"` once any record was paid through a Merkle batch,
otherwise `"single"`.

### Upload several files together

`uploadBatch()` gives the core one ordered list of encrypted records to
deduplicate, quote and store. Each input keeps its own file descriptor.

```ts
const inputs = Array.from(filePicker.files ?? []);
const result = await client.uploadBatch(inputs, {
  visibility: "private",
  payment,
  paymentMode: "auto",
  onProgress: ({ message }) => showStatus(message),
  onCheckpoint: checkpoint => saveBatchCheckpoint(checkpoint),
});
await savePrivateFiles(result.files);
```

Private uploads withhold every file's DataMap. Keep those maps safe so you can read the files later.
Omit `visibility` to publish public files and receive their addresses.
`payments`, `paymentMode` and `storageCostAtto` describe the whole batch.
One Merkle payment can cover up to 256 records. Larger batches, records
already on the network and fallback can change the number of payments.

Pass a nonempty array of `File`, `Blob` or `Uint8Array` inputs. Each file
must meet the [upload limits](#limits-and-capability-discovery). Use a `File`
to preserve a name. Unnamed inputs receive names such as `public-file-1.bin`.
`UploadBatchOptions` applies one visibility and payment policy to every input.
`UploadBatchResult` returns `files` in input order, including duplicates.

The SDK copies byte arrays and stages encrypted records in IndexedDB through a
worker. All inputs together must fit in the origin's available storage and
stay within `SDK_LIMITS.maxUploadBatchRecords` **before deduplication**.
Exceeding either limit stops preparation before payment. Use smaller batches
or `upload()` for a file that needs multiple staging windows.

#### Recover a batch

A retained batch has one `UploadRecovery` with a `fileCount`, even when it
contains only one file. Use `resumeUploadBatch()` for that handle. This
example retries a chosen batch on the same page without authorizing a new
transaction.

```ts
import type { AutonomiClient, UploadRecovery } from "@withautonomi/ant-browser-sdk";

async function retryBatch(client: AutonomiClient, recovery: UploadRecovery) {
  if (recovery.fileCount === undefined) throw new Error("Select a batch");
  await recovery.settled;
  return client.resumeUploadBatch(recovery);
}
```

Obtain the handle from `UploadError.recovery` or `client.pendingUploads`.
Resume reconciles pending submissions first. If it reports
`RECOVERY_PAYMENT_REQUIRED`, review the new plan before calling
`client.resumeUploadBatch(recovery, { payment })`. That call explicitly
authorizes new payments. A timeout does not prove a transaction failed.

After a page reload, pass the saved `checkpoint` to `uploadBatch()` with
the original inputs in the same order, visibility, payment mode and payment
network. Persist each checkpoint before continuing. Discarding a retained
batch releases its staged files and cannot reverse a payment.

### Private uploads

Pass `visibility: "private"` to keep the file's DataMap off the network, as native
private uploads do. The result's `file` is a `PrivateFile` whose `dataMap` holds the
canonical MessagePack DataMap, byte-for-byte the content of a native `.datamap`
file. Holding it is what grants read access, so store it as carefully as the file
itself. Every other record, including nested DataMap records, is stored and paid
for as usual; a private upload stores and pays for one record fewer than a public one.

```ts
const { file } = await client.upload(input, { visibility: "private" });
await dataMapStore.save(`${file.name}.datamap`, file.dataMap);

// Later, or with a `.datamap` file written by the native CLI:
const dataMap = new Uint8Array(await datamapFile.arrayBuffer());
const { bytes } = await client.download({ dataMap, name: "holiday.jpg" });
```

`download()`, `downloadAndSave()`, `openFile()`, and `createMediaSource()` accept a
`PrivateFile` or any `PrivateFileReference`: the `dataMap` bytes plus an optional
`name` and `contentType`. Only those fields reach the core; size and chunks come
from the resolved DataMap, and an unnamed file gets a name derived from it. Private
download results have no `dataMapNode`, private readers have an empty `address`,
and private files never appear in `client.files`. Native tools write `.datamap`
files as the same MessagePack bytes. Upload recoveries report their
`visibility`, and `resumeUpload()` returns a `PublicFile` or `PrivateFile` to match.

### Resume a failed upload

`UploadError` extends `AutonomiError`, preserves its error code, and exposes a
`recovery` handle once the SDK has prepared input. Inspect confirmed payments and
retry the retained input with `resumeUpload()`:

```ts
import { UploadError } from "@withautonomi/ant-browser-sdk";

try {
  await client.upload(file);
} catch (error) {
  if (!(error instanceof UploadError)) throw error;
  const recovery = error.recovery;

  await recovery.settled;
  console.log(recovery.payments); // network, verified quotes, and each receipt
  const uploaded = await client.resumeUpload(recovery);
  console.log(uploaded.file.address);
}
```

A resume without `payment` never authorizes another wallet transaction. It reuses
a retained receipt only when one confirmed transaction covers every currently
requested quote, including its amount and recipient. The Rust core obtains and
verifies quotes again and skips records already stored. Changed or expired quotes,
or a plan requiring multiple previous transactions, can produce
`RECOVERY_PAYMENT_REQUIRED`. The recovery remains available. Explicitly pass a
provider to authorize payment for an uncovered plan; a manual provider lets the
user review that plan before paying:

```ts
await client.resumeUpload(recovery, {
  payment: createManualPaymentProvider({
    payment: walletPayment,
    onRequest: showQuoteReview,
  }),
});
```

The explicit provider pays the whole newly requested plan, which can overlap a
previous payment. The client's default provider is deliberately not used for
this additional authorization. Successful results include `payments` for every
confirmed payment across attempts, and `storageCostAtto` is their total.
`transactionHash` identifies the final storage transaction when one exists; use
`payments` for the complete history.

Cancellation preserves the signal's original reason. Failed and cancelled upload
progress events carry their retained `recovery` directly when input was prepared;
`recovery.id` matches the initial upload's `operationId`. `client.pendingUploads`
also lists retained uploads. A submitted
payment can still confirm afterward: `recovery.settled` waits for the previous
attempt and its payment to settle, and `recovery.payments` then includes its
receipt. `resumeUpload()` waits for settlement too and rejects concurrent resumes.
A late successful upload is returned without uploading again.

Recovery handles survive `client.close()` and can be resumed by a new client in
the same page using the same payment chain ID and contracts. They are not
serialized recovery files and do not survive a page reload. Release retained
input when it is no longer wanted, including before leaving the page:

```ts
await recovery.discard();
// Or dispose of every retained failure owned by this client:
await Promise.all(client.pendingUploads.map((pending) => pending.discard()));
```

Discard waits for pending work before clearing records and is idempotent. Receipt
history remains readable afterward. Pass `retainOnFailure: false` to `upload()`
for automatic cleanup after a failed attempt settles. If successful-upload
cleanup fails, its handle remains in `pendingUploads` so cleanup can be retried.

### Connection snapshots

`client.connection` and `client.files` return frozen snapshots, including nested
payment configuration and file metadata. A previously captured snapshot does
not change when another upload or download finishes. Read the getters again to
obtain current files. Use `setPaymentProvider()` to change the default wallet;
connect a new client to select another network.

## Wallets and payments

The core entry point has no wallet dependency. Use an optional adapter or
implement `PaymentProvider` for another wallet stack.

Both adapters accept successful wallet speed-ups and return the replacement
transaction hash. Cancelled transactions, changed replacement transactions, and
reverted receipts fail payment. Private-key Ethers payments are serialized and
reload the pending nonce between attempts, including after a failed submission.
Cancellation is checked before approval/payment submission and after progress
callbacks; once a storage transaction starts, its eventual receipt is retained.

### Ethers v6

The Ethers adapter accepts either a signer resolver or a private key. For an
injected wallet, return a signer connected to the payment chain advertised by the
authenticated node:

```ts
import {
  BrowserProvider,
  type Eip1193Provider,
} from "ethers";
import { createEthersPaymentProvider } from "@withautonomi/ant-browser-sdk/ethers";

const injected = (window as Window & { ethereum?: Eip1193Provider }).ethereum;
if (!injected) throw new Error("No injected EVM wallet is available");

const payment = createEthersPaymentProvider({
  getSigner: async (network) => {
    const walletProvider = new BrowserProvider(injected);
    const walletNetwork = await walletProvider.getNetwork();

    if (walletNetwork.chainId !== BigInt(network.chainId)) {
      throw new Error(`Switch the wallet to chain ${network.chainId}`);
    }
    return walletProvider.getSigner();
  },
  approval: "exact",
});
```

`approval` can be `"exact"` or `"unlimited"`; it defaults to `"unlimited"` to
avoid another token-approval transaction on a later upload.

Before approval or payment, the adapter verifies that the signer's provider is
on `network.chainId`. A resolver must return a signer connected to a provider;
the application owns wallet connection and chain switching.

The `privateKey` option is convenient for a funded local-devnet wallet, but a
production private key must never be embedded in browser code:

```ts
const payment = createEthersPaymentProvider({
  privateKey: disposableDevnetPrivateKey,
  rpcUrl: applicationRpcUrl,
  approval: "exact",
});
```

Private-key payments require an explicit application-owned `rpcUrl`. For a
local devnet, use the Anvil JSON-RPC URL printed by `ant-devnet`. An injected
wallet's signer already has a provider and needs no `rpcUrl` option.

### Wagmi and Viem

Use the active connector from an existing Wagmi configuration:

```ts
import { createWagmiPaymentProvider } from "@withautonomi/ant-browser-sdk/wagmi";
import { config } from "./wagmi-config";

const payment = createWagmiPaymentProvider({
  config,
  approval: "exact",
});

const client = await AutonomiClient.connect(bootstrapMultiaddr, { payment });
```

The Wagmi adapter uses the active connector directly and does not bridge through
Ethers. Before approval or payment, it checks that the connected wallet is on the
advertised `network.chainId`, and checks the public client's actual chain too.
Configure the payment chain and its RPC transport in the application's Wagmi
`config`. The application remains responsible for its wallet connection and
chain-switching user experience.

### Custom payment provider

Implement `PaymentProvider` to integrate another wallet stack:

Custom providers must verify that the wallet submits on `network.chainId`.
This single-node example uses `paymentMode: "single"` when uploading.

```ts
import { createPaymentSubmission, type PaymentProvider } from "@withautonomi/ant-browser-sdk";

const payment: PaymentProvider = {
  async pay(network, verifiedQuotes, context) {
    if (verifiedQuotes.length === 0) return { totalAmount: "0" };
    context.report("Confirm payment in your wallet");
    context.signal?.throwIfAborted();
    const transaction = await broadcastStoragePayment(network, verifiedQuotes);
    const submission = createPaymentSubmission({
      transactionHash: transaction.hash,
      totalAmount: verifiedQuotes.reduce((sum, quote) => sum + BigInt(quote.amount), 0n).toString(),
    }, async () => {
      // Retry only observation of this transaction; never broadcast here.
      const receipt = await observeStoragePayment(transaction);
      if (receipt.reverted) return { status: "failed", reason: "Storage payment reverted" };
      return { status: "confirmed", receipt: {
        transactionHash: receipt.transactionHash,
        totalAmount: submission.totalAmount,
      } };
    });
    await context.submitted(submission);
    const settlement = await submission.wait();
    if (settlement.status === "failed") throw new Error(settlement.reason);
    return settlement.receipt;
  },
};
```

`PaymentReceipt` is either a `PaidPaymentReceipt` with a required
`transactionHash`, or a `NoPaymentReceipt` with `totalAmount: "0"` and no
transaction hash. Return the latter only for an empty quote list. A nonempty
plan still requires a transaction hash when its quotes total zero tokens.

`totalAmount` must be a base-10 integer string that exactly matches the sum
calculated by the Rust core. The upload stops if the provider reports a different
amount. Providers should observe `context.signal` during pre-submission work and
check it immediately before submitting. After submitting storage payment, keep
observing its receipt and resolve with that receipt even if the signal aborts;
the SDK stops the upload waiting promptly and records the later receipt for
recovery. Call `context.submitted()` immediately after broadcast, even if cancellation
occurred while the wallet was submitting, and await it before observing the receipt.
It settles once the SDK has journaled the broadcast, or after at most 30 seconds,
and never rejects. The observer must reject on an unknown
outcome (such as an RPC timeout) and return `failed` only for a definitive failure.
Successful repricing may return a different confirmed transaction hash.

`upload()` and `resumeUpload()` accept `onPaymentSubmitted`, which receives a
`PendingPayment` handle before confirmation. Its immutable `submission` records
the broadcast hash and amount; `reconcile()` retries observation without paying
again. Concurrent calls share one observation and definitive outcomes are cached.
The callback can arrive after cancellation if broadcast was already in flight.

An upload recovery exposes unresolved submissions in `pendingPayments`.
`resumeUpload()` reconciles them before requesting quotes or invoking a wallet,
including when a new provider is explicitly supplied. An observation failure
produces `PAYMENT_UNRESOLVED`; confirmed payments join `recovery.payments` once.
A failed journal must be explicitly reconciled before another payment is allowed. Handles are
page-owned. Discarding retained file bytes does not erase transaction evidence
from handles already held by the application.

### Review quotes before payment

Wrap a wallet provider with `createManualPaymentProvider()` when the user must
review the verified storage price before paying:

```ts
import { createManualPaymentProvider } from "@withautonomi/ant-browser-sdk";

const payment = createManualPaymentProvider({
  onRequest(request) {
    price.textContent = `${request.merkle ? "Up to " : ""}${request.totalAmountAtto} atto-tokens`;
    quoteCount.textContent = request.merkle ? "Merkle payment" : String(request.quotes.length);

    payButton.onclick = () => {
      void request.pay(getSelectedWalletPayment()).catch(showError);
    };
    cancelButton.onclick = () => {
      request.cancel("User declined the storage price");
    };
  },
});

// Self-encryption and quote verification begin immediately. The promise pauses
// at the payment boundary until pay() or cancel() is called.
const result = await client.upload(file, { payment });
```

`request.pay(provider)` accepts any `PaymentProvider` selected after quote
review and waits for its confirmed receipt. Alternatively, configure a default
provider in `createManualPaymentProvider()` and call `request.pay()` without an
argument. The wallet choice is locked once payment begins.

The same review callback handles native Merkle plans: `request.merkle` contains
the prepared plan, `quotes` is empty, and `totalAmountAtto` is the maximum charge.
The confirmed receipt reports the actual charge. The selected wallet must support
`payMerkle`; unsupported wallets leave the review pending so another can be chosen.
Journal recovery delegates to `recover`/`recoverMerkle` on the default provider
or the last provider selected for payment. Recovery does not open a review or
submit a transaction. After reload, configure the wallet provider again.

See the complete [manual-payment example](examples/manual-payment).

## Download and save

`download()` reconstructs the complete file and verifies its BLAKE3 hash before
returning both bytes and a `Blob`:

```ts
const result = await client.download(address);
image.src = URL.createObjectURL(result.blob);
```

Downloads default to `concurrency: "auto"`, using the shared native/WASM adaptive
scheduler. An integer from 1 through 256 sets a ceiling on logical record fetches.
The browser also bounds physical GET response reservations to 128 MiB. It reduces
admission when eight-response windows show sustained GET CPU load above half the
event loop and repeated processing or scheduling stalls above 50 ms. Isolated
slow responses and background timer clamping do not trigger that reduction. These
bounds include speculative GETs and can keep actual concurrency below your ceiling.
Streaming downloads and media reads no longer have a fixed 1 GB cap; byte
positions are safe JavaScript integers, including positions beyond 4 GiB.
Complete downloads remain memory-bound, so `download()` and `downloadAndSave()`
reject a file larger than `maxMemoryBytes` before content transfer. It defaults
to `SDK_LIMITS.defaultDownloadMemoryBytes` (1,000,000,000 bytes, the former cap).
Pass a smaller budget to suit your application, a larger one to buffer bigger
files deliberately, or use `streamAndSave()` to write them to disk:

```ts
const result = await client.download(address, {
  maxMemoryBytes: 256 * 1024 * 1024,
  signal: controller.signal,
});
```

This budget covers the returned Uint8Array only. The Blob snapshot, resolved
DataMap, caches and transport buffers need additional memory. Allocation can
still fail below the budget. Cancellation stops the core download as well as the
SDK caller; admitted transport responses may still drain to preserve the session.
Concurrent reads on one client share in-flight fetches of the same chunk.

For each record, the Rust client can try known or newly discovered candidates
while discovery continues, accepting only verified content. Early misses do not
establish absence. After discovery it tries the closest responders and up to 20 additional known
WebRTC Direct endpoints, including eligible cached routes and configured seeds.
A failed discovery request does not by itself disqualify a node from serving a
chunk. Fallback reads still authenticate nodes and verify the record's BLAKE3
hash. This also applies to DataMaps and media range reads; it cannot recover
records that are absent from all reachable holders.
Control and bulk RPCs use separate authenticated DataChannels on one WebRTC
connection. Nodes must allow two channels per connection (the current default).

These reads now use the same Rust Client as native `ant-core`. Corrupt content
fails immediately rather than being retried against another peer. Inconclusive
close-group sweeps retry after one second. Missing file records are retried as
a batch immediately once, then after 15 and 45 seconds. Nested DataMaps use the
native recursive resolver through an async batch adapter; full downloads and
media ranges share verified fetching and decryption with native callers.

Call `downloadAndSave()` directly from a user action. It opens
`showSaveFilePicker()` before starting the network request so the picker retains
the action's transient user activation, then downloads, verifies, and writes the
file. Browsers without the picker (or calls without activation) fall back to an
ordinary `<a download>` flow:

```ts
const { download, save } = await client.downloadAndSave(address, {
  suggestedName: "archive.bin",
});

console.log(download.hash, save.method);
```

Pass a previously selected `FileSystemFileHandle` as `fileHandle` to skip the
picker, or use `saveDownload()` directly when a `DownloadResult` has already been
fetched:

```ts
await client.downloadAndSave(address, { fileHandle });
await saveDownload(download, { fileHandle });
```

### Stream directly to disk

`downloadAndSave()` retains its buffered bytes/Blob result. For large files, open
a reader and use `pipeTo()` with a browser `WritableStream`, including a
`FileSystemWritableFileStream`. Obtain a destination from a user action before
awaiting network work; feature-detect `showSaveFilePicker` in your application:

```ts
// Inside a click handler in a browser supporting the File System Access API:
const handle = await window.showSaveFilePicker({ suggestedName: "archive.bin" });
const reader = await client.openFile(address, { signal: controller.signal });
try {
  const writable = await handle.createWritable();
  if (controller.signal.aborted) {
    await writable.abort(controller.signal.reason);
    throw controller.signal.reason;
  }
  // pipeTo owns the destination once called; it closes or aborts it.
  const result = await reader.pipeTo(writable, {
    signal: controller.signal,
    onProgress: (bytesWritten, totalBytes) => console.log(bytesWritten, totalBytes),
  });
  console.log(result.bytesWritten, result.hash);
} finally {
  reader.close();
}
```

Options are passed as the second argument to `pipeTo`. Optional `start` and
`end` select a half-open range; the returned BLAKE3 covers exactly those bytes.
A failed read or verification rejects with `OPEN_FILE_FAILED`; an error raised by
the destination's own write or close rejects with `SAVE_FAILED`, its cause intact.
The core fetches concurrently and writes in order, awaiting each write and holding
up to 32 MiB of pipeline plaintext, with at most 4 MiB per write. The resident
DataMap/index, shared cache and transport reservations are additional memory.
The destination's own buffering and disk quota also apply.

The destination closes on success and aborts on transfer failure; its writer lock
is released in both cases. Invalid arguments leave it untouched. An already
aborted signal rejects before acquiring the destination, so the caller must
abort a writable it has just created in that case. Cancellation during the final
close can reject after the destination has committed. Closing the reader cancels
active pipes; otherwise it remains reusable after a completed or failed pipe.
The [all-in-one example](examples/all-in-one) includes a disk-download cancel button.

## Manifests and `ant://` links

A manifest (ant-client ADR-0006) describes a set of files the way a `.torrent`
does: each entry has an optional path and either an embedded DataMap or the
address of a public DataMap. Manifests live off the network, as `.ant` files or
`ant://manifest/...` links. A file can embed a root DataMap; a link carries its
published, shrunk form to keep the link short. Both forms identify the same
content address, which the core derives from the DataMap. The ant CLI writes one for
every upload (`ant manifest create`, `ant manifest link`, `ant manifest export`).

For playback, keep the full root DataMap in a trusted `.ant` file when you
have it. A root map already lists the file's encrypted records. A compact
map may require fetching child maps first. Both forms still need the file
data, and sharing an embedded private DataMap grants read access.

The SDK decodes both forms without touching the network and reads any entry
through the ordinary download, reader and media APIs:

```ts
import { decodeManifest, parseManifestLink } from "@withautonomi/ant-browser-sdk";

const link = await parseManifestLink(text); // or decodeManifest(bytes) for a .ant file
if (link.kind === "file") {
  await client.download(link.address);
} else {
  for (const entry of link.manifest.entries) {
    console.log(entry.name, entry.kind, entry.size ?? "size unknown");
  }
  const video = link.manifest.entries.find((entry) => entry.name.endsWith(".mp4"));
  if (video) {
    const source = await client.createMediaSource(video);  // streams it
    const result = await client.download(video);           // or fetch it whole
  }
}
```

An `embedded` entry carries its DataMap, so reading it skips the DataMap fetch
a public address needs: in a mainnet measurement on a 612 MB file, opening by
address took a median 11.6 s, of which 4 to 5 s was that fetch, against 4.9 s
from the embedded DataMap. A `public` entry carries only the address and reads
exactly like one. A manifest may also carry
`torrent`, the BitTorrent info hashes of the same files as hex, which the SDK
surfaces but does not act on. `manifestEntrySource(entry)` returns what the
client reads for an entry, `manifestFileName(entry)` its last path component, and
`isManifestEntry(value)` tells entries apart from other sources. A file link
(`ant://<address>`) carries nothing but the address; any query string on it
is rejected. Entry `size` is a hint from the manifest's creator and decides
nothing. `knownSize`, when present, is the plaintext size the core derives from
an embedded root DataMap; public entries and shrunk maps omit it. Downloads and
readers verify the actual content through the core. `sha256`, when present, is
the hex SHA-256 of the plaintext as the manifest's creator recorded it; the ant
CLI records one for every file it uploads. As the CLI does when extracting,
`download()` and `downloadAndSave()` check it against the bytes before returning
or saving them, and fail with `DOWNLOAD_FAILED` on a mismatch. The check uses
WebCrypto, which browsers offer only in secure contexts; without it such an entry
fails to download rather than arriving unchecked. `streamAndSave()`, `openFile()`
and `createMediaSource()` never hold the whole file, so they do not check it.

The bundled core reads the finalized ADR-0006 v1 encoding from `ant-client`
main. Links and files created by the earlier draft builds using the
self-encryption serde layout must be regenerated with the current CLI; they
are rejected with `INVALID_SOURCE`.

See the [main sync validation](docs/audits/2026-10-08-ant-client-main-sync.md)
for production WASM and real-browser devnet evidence. The earlier streaming
timings above were measured with a draft build.

## Creating manifests and share links

`createManifest()` builds canonical `.ant` bytes and an `ant://manifest/...`
link offline through Rust. It accepts existing upload results; it does not
upload another file or publish the manifest. The core validates portable paths,
rejects collisions, derives embedded addresses and sorts entries canonically.
Use relative paths separated by `/`. Keep each component within 255 UTF-8 bytes
and the entire path within 1,024. Avoid reserved names such as `CON.txt`,
trailing dots or spaces, and `..`. Names such as `Music/Track.mp3` and
`music/track.mp3` collide, as do `album` and `album/song.mp3`. These checks
also apply when decoding a manifest.

```ts
import { createManifest, createFileLink } from "@withautonomi/ant-browser-sdk";

const exported = await createManifest({
  name: "photos",
  entries: [
    { kind: "public", address: publicUpload.file.address, path: "public.jpg" },
    { kind: "embedded", dataMap: privateUpload.file.dataMap, path: "private.jpg" },
  ],
});
const manifestBlob = new Blob([exported.bytes.slice()], { type: "application/octet-stream" });
// Save manifestBlob as photos.ant through your application's file UI.
console.log(exported.link, exported.linkRecommended);
console.log(await createFileLink(publicUpload.file.address));
```

Embedded DataMaps in both the exported file and link grant read access to private
files. `linkRecommended` is false when the encoded link payload exceeds the core's
1,500-byte recommendation; offer the `.ant` file then. A file may retain a root
DataMap while its link uses the compact published form, with the same identity.
Optional `torrent.infoHashV1` and `infoHashV2` are hex metadata, validated by Rust.
An entry's optional `sha256` is the hex SHA-256 of its plaintext, recorded as your
claim as the CLI records its own; the SDK computes none.

## Pointers and payment recovery

Pointers are owner-signed mutable references. `pointerAddress(ownerSeed)` computes
an address offline from an application-owned 32-byte FIPS 204 seed. Keep that seed
securely for later updates; the SDK never includes it in a checkpoint.

```ts
import { pointerAddress, PointerError } from "@withautonomi/ant-browser-sdk";

const address = await pointerAddress(ownerSeed);
// Use an application-owned file or database transaction for durable checkpoints.
const onCheckpoint = async (checkpoint: string) => {
  const writable = await journalFileHandle.createWritable();
  await writable.write(checkpoint);
  await writable.close();
};

try {
  await client.createPointer({ ownerSeed, kind: "chunk", target: fileAddress, onCheckpoint });
  await client.updatePointer({ ownerSeed, kind: "chunk", target: nextFileAddress, onCheckpoint });
} catch (error) {
  if (error instanceof PointerError && error.checkpoint) {
    // Retain the original checkpoint. The configured payment provider's recover()
    // observes an existing transaction; this call never submits a new payment.
    await client.resumePointer(error.checkpoint, { onCheckpoint });
  } else throw error;
}
const record = await client.getPointer(address); // Pointer or null
const target = await client.resolvePointer(address);
```

Each write requires `onCheckpoint`; resolve it only after durable storage. Keep
pending checkpoints across reloads and serialize writes for each owner in your
application. Every checkpoint is the complete current state, so store each one
over the previous one for that write. The SDK first persists the original signed
state, verified plan and quotes immediately before calling the wallet, then
retains broadcast evidence and, once Rust has accepted the receipt for that plan,
the receipt with the paid record and proof. Calls never overlap: a state produced
while a write is in progress is coalesced into the next call.

`PointerError.checkpoint` is set once the wallet may have been asked to pay. It
holds the latest evidence even if persisting it failed; retain it even if the
operation was cancelled. When it is `undefined`, no payment was requested: delete
any checkpoint you persisted for that attempt and write again. After payment, a
rejected or unresponsive callback (timed out after 30 seconds) does not stop Rust
from storing the paid state, and a write the network stored resolves normally;
delete its checkpoint then. A write settles only after its last checkpoint call
has finished or timed out.

If the wallet reported a broadcast but its own receipt poll failed, the write
observes that transaction again through the submission's `wait()`. Receipts are
checked by Rust against the plan before they are journaled; a rejected receipt's
transaction hashes are kept as evidence so recovery can observe them again.

`resumePointer()` first re-observes broadcasts reported on this page through their
`wait()`, then uses the client's payment provider, or an explicit `payment`
override, only through its observation-only `recover()` method. Ethers and Wagmi
adapters support this. A paid proof needs no wallet; it is stored even if
persisting the recovered proof fails. Storers accept a paid proof only while its
quotes are under a day old; an older one cannot be stored without paying again.
`resumePointer()` then fails with the storer's error, which also says the proof
holds a quote older than storers accept when this device's clock agrees. Recovery
never signs a new state, refreshes quotes or calls `pay()`. If a crash hid the
transaction hash, reconcile the original wallet externally; an empty journal is
not proof that no transaction was submitted. Do not retry a fresh write while
payment is unresolved.
Checkpoints are application-owned, versioned opaque strings; do not edit them or
accept them from untrusted sources. They contain signed state and payment evidence.

```ts
await client.transferPointer({ ownerSeed, recipient: recipientPointerAddress, onCheckpoint });
const finality = await client.pointerFinality(address);
if (finality.status === "final") {
  console.log(finality.majority?.transferredTo);
}
```

Transfer permanently redirects control to an existing recipient pointer. A write
result alone does not establish finality: retain all five statuses (`open`,
`settling`, `unconfirmed`, `final`, `forked`) and their holder counts. Only `final`
means the core observed a majority with every peer answering and no rival final
state. Pointer counters are decimal strings, including the final counter
`18446744073709551615`; never convert them to `number`. Unknown target kinds retain
their numeric `kindTag`.

Pointer operations accept `signal` and `onProgress`. Cancellation before payment
prevents submission. After submission, the write continues observing settlement,
persisting evidence and storing the paid state. `client.close()` shuts the
transport immediately unless such a write is still storing its paid state, in
which case it waits for that write; reads and other operations are cancelled. This
cannot outlive page termination; resume from the durable checkpoint on the next
page load.

## Streaming saves

`client.streamAndSave(source, options)` accepts a public file/address, private
DataMap reference or manifest entry. Invoke it directly from a click handler to
open the browser save picker before network work:

```ts
const saved = await client.streamAndSave(entry, {
  suggestedName: "movie.mp4",
  signal: controller.signal,
  onProgress: event => console.log(event.completed, event.total),
});
console.log(saved.name, saved.bytesWritten, saved.hash);
```

Pass `fileHandle` to reuse a selected file or OPFS handle, or `destination` for an
application-owned `WritableStream<Uint8Array>`. Supply one destination. The method
uses the core's bounded pipeline, closes its reader and destination on success,
and aborts acquired destinations on failure/cancellation. Cancellation during close
may arrive after the file has committed. It returns byte count and BLAKE3 without
a whole-file Blob. Without a supplied destination or browser save picker, it
rejects with `SAVE_FAILED`. Read and verification failures reject with
`OPEN_FILE_FAILED`; destination write failures, such as a full disk, with
`SAVE_FAILED`. A failed save leaves the file chosen in the save picker in place,
possibly empty: the SDK cannot tell a file the picker created from an existing
file the user chose, so it deletes neither; `downloadAndSave()` does the same.
`downloadAndSave()` retains its buffered return value and ordinary
browser-download fallback.

## Random-access reads

`openFile()` avoids reconstructing the entire file. Each `read()` call can request
at most 4 MiB, and `stream()` reads a half-open byte range with bounded chunks:

```ts
const reader = await client.openFile(address);

try {
  const header = await reader.read(0, 4096);
  const body = reader.stream({
    start: 4096,
    end: reader.size,
    chunkSize: 1024 * 1024,
  });

  // Consume `header` and `body`.
} finally {
  reader.close();
}
```

Create readers through `client.openFile()`. `PublicFileReader` remains exported
for type annotations and `instanceof` checks, with a private constructor and no
WASM reader types in its public declaration.

## Seekable media

Native `<video>` and `<audio>` seeking requires the packaged service worker.
Copy it to the application's public root so it is served as
`/autonomi-stream-sw.js`:

```bash
cp node_modules/@withautonomi/ant-browser-sdk/dist/autonomi-stream-sw.js public/
```

Keep the source alive for as long as the player may seek or replay.
Call the returned cleanup function when replacing or removing the player.

```ts
import type { AutonomiClient } from "@withautonomi/ant-browser-sdk";

async function attachVideo(client: AutonomiClient, video: HTMLVideoElement, address: string) {
  const source = await client.createMediaSource(address);
  video.src = source.url;
  return () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    source.close();
  };
}
```

For audio and video content types and common media extensions, the SDK
starts priming while the service worker installs. It requests up to 1 MiB
from the start and up to 64 KiB from the end without overlapping those
ranges. If the header covers a small file, it skips the separate tail
request. A short final block triggers a probe of the last byte.

For MP4, the SDK checks up to 64 top-level box headers in the first block.
If the media data ends before the tail probe, a one-byte read there can
reach a large trailing index earlier. This hint never changes the bytes a
player receives. Pass `primePlayback: false` to skip priming or `true` to
force it for an unrecognized file. The player reports read failures when
it needs the affected bytes.

The service worker asks the page's authenticated reader for HTTP byte ranges.
Keep the page and client open for the life of the media URL. Multiple clients
can serve independent media sources on the same page. Deploy the updated
worker with the SDK to enable shorter blocks. Older workers still get exact reads.

### Custom players

| Reader method | Use it for | Length returned |
| --- | --- | --- |
| `read(start, length, { signal })` | A precise byte range, even across record boundaries | Requested bytes up to EOF |
| `readMediaBlock(start, limit, { signal })` | Playback or a new seek position | Up to the next plaintext record boundary |
| `readMetadataBlock(start, limit, { signal })` | A separate index or header probe that leaves playback in place | Same short-block rule |

Custom players can call `reader.primePlayback({ signal })` once after opening
a reader. It ignores network failures and rejects on cancellation or reader
closure. For all three read methods the per-call maximum is 4 MiB. A zero
limit or a position at or beyond EOF returns an empty array. A short block
can have a successor. Advance by its actual length.

```ts
import type { PublicFileReader } from "@withautonomi/ant-browser-sdk";

async function playFrom(
  reader: PublicFileReader,
  offset: number,
  signal: AbortSignal,
  write: (bytes: Uint8Array) => Promise<void>,
) {
  while (offset < reader.size) {
    const block = await reader.readMediaBlock(offset, 1024 * 1024, { signal });
    signal.throwIfAborted();
    await write(block);
    offset += block.byteLength;
  }
}
```

For a seek, abort the previous pull, stop its output and call `playFrom`
with the new byte offset and a fresh signal. Use `readMediaBlock` even for
a seek into the final record. Close the reader when the player is done.

Simultaneous identical calls of the same kind share an outstanding operation
and receive separate transferable buffers. Aborting one caller leaves the
others active. A failed or cancelled overlapping exact read preserves pending
playback. Closing the reader cancels its requests. The SDK keeps no completed
ranges. Already dispatched traffic may still arrive.

### WebRTC scheduling and stalled reads

The core prioritizes the requested record over speculative reads on a busy
peer. It can use an eligible authenticated connection while discovery
continues. It still verifies each record. After two successful uncached
foreground transfers of at least 1 MiB, the reader can race a second holder
sooner when the first is silent. If a large partial reply stops progressing,
an early retry needs an idle connected alternative. A second request can
consume extra bandwidth. Ordinary reads retain the standard delay.

A partially received frame has a size-dependent idle limit of 10 to 30
seconds and a separate overall deadline. The core closes a stalled
association. Data draining from an older request does not count as progress
on a new one. Discovery, retries and recovery may outlast one frame timeout.

| `playbackConnections` | Pooled associations | Foreground discovery dials per lookup | Connection setups per client during playback |
| --- | ---: | ---: | ---: |
| `"standard"` (default) | 64 | 16 | 32 |
| `"expanded"` | 128 | 32 | 48 |

These are ceilings. During active playback, four setup slots stay available
for required work. After two qualifying transfers the client starts with
24 setup slots in standard mode or 32 in expanded mode. It adjusts that
budget in groups of three transfers as demand and browser load change.
Existing attempts can finish when the limit falls.

For a dedicated player with spare capacity, try
`AutonomiClient.connect({ playbackConnections: "expanded" })`. The setting
applies to that client only and can increase contention. It leaves bootstrap
width and the download concurrency option unchanged. See
[ADR-0003](docs/adr/ADR-0003-adaptive-browser-downloads.md).

### Service worker lifecycle

While a media source is open, the page messages the service worker every 10
seconds. Firefox stops a worker that has had no new event for 30 seconds, even
one still answering a request, which otherwise cut off a block that took longer
or a response the player read for that long. The worker waits up to two minutes
for a block, longer than the core's retries of a missing record, after 15 and 45
seconds.

If the application already has a root-scoped service worker, merge the
`autonomi-file-range` fetch and message-handling logic from the packaged worker
into it, including its `message` listener, which the keep-awake messages need,
and pass that worker's URL:

```ts
const source = await client.createMediaSource(address, {
  serviceWorkerUrl: "/service-worker.js",
});
```

A site can have only one controlling service worker per scope. Media sources
refuse to replace a different worker already registered for their exact scope.
They also require a secure context (HTTPS or localhost), and the packaged bridge
accepts sizes and offsets through `Number.MAX_SAFE_INTEGER`. Deploy the updated
service worker with the SDK to remove the previous 1 GB media limit. Browser
media support, storage and resident DataMap memory remain practical constraints.

## Public metadata names

SDK metadata uses camelCase throughout, including `contentType`, `dataMapSize`,
`dstHash`, `srcHash`, `srcSize`, `peerId`, `nativeAddresses`, `webrtcDirect`,
`maxChunkSize`, `paymentTokenAddress`, and `paymentVaultAddress`. Readers and
media sources use the same `contentType` name as `PublicFile`.

Pass SDK `PublicFile` objects or address strings to downloads and readers.
Snake_case is confined to the private Rust/WASM wire representation; the SDK
converts at that boundary. `VerifiedStorageQuote.quote` remains an opaque proof
artifact and is not renamed. Applications persisting metadata from earlier SDK
versions must migrate the renamed fields before passing it to this API.

## Errors, progress, and cleanup

The bundled browser core distinguishes existing-storage checks from payment
quote preparation. Merkle preflight completion is not quote completion: candidate
payment pools are collected afterwards, with their own current-batch progress.
`Already present record` identifies chunks needing no new payment;
`Stored new record` identifies successful writes in this attempt. The aggregate
`Confirmed available record` includes both and must not be counted as new writes.
`Quoted record`, `Already present record`, and `Stored new record` carry stable
record indices, which may arrive out of order; their numerators are not counts.
Full-file downloads report the verified chunk count, serving peer and GET
attempts across retries. A cache hit reports zero attempts. Reconstruction
and file verification still follow.
Core diagnostic messages remain text, separate from the SDK's structured phase
counters. Applications should not infer byte completion from lookup diagnostics.
Merkle payment review and confirmed/reused payment receipts have explicit SDK
payment/uploading phase events.

Network and client operation failures use `AutonomiError` with a stable `code`
and the original `cause`:

```ts
import { AutonomiError } from "@withautonomi/ant-browser-sdk";

try {
  await client.download(address);
} catch (error) {
  if (error instanceof AutonomiError) {
    console.error(error.code, error.message, error.cause);
  }
}
```

Invalid factory arguments can throw `TypeError`. Canceling the native save-file
picker is intentionally rethrown as the browser's `AbortError`, allowing an
application to treat cancellation separately from a failed save.

Register a client-wide progress listener through `connect()` or
`client.onProgress()`, and pass `onProgress` to an individual operation when
needed. Each event has a stable `operationId`, `operation`, `status`, `phase`, and human
readable `message`. `completed`, `total`, and `unit` (`bytes`, `records`, or
`quotes`) are present where measured or known. Track concurrent operations by ID:

```ts
const unsubscribe = client.onProgress((event) => {
  updateOperation(event.operationId, {
    status: event.status,
    parentOperationId: event.parentOperationId,
    phase: event.phase,
    message: event.message,
    completed: event.completed,
    total: event.total,
    unit: event.unit,
  });
});
```

Each operation emits exactly one terminal `status`: `succeeded`, `failed`, or
`cancelled`. Earlier events have `status: "running"`; a `complete` phase alone is
not a terminal result. Failure/cancellation events carry the same `error` as the
rejected promise, plus `recovery` for an upload that retained input. This includes
cancellation caused by `client.close()` and failures during argument validation.
Terminal listener callbacks cannot alter a completed result.

`downloadAndSave()` emits its own events and child `download` and `save` events.
`createMediaSource()` similarly includes an `open-file` child. Children expose
`parentOperationId`, and the parent succeeds only after all its steps succeed.
Applications can also supply `parentOperationId` to group SDK calls under their
own task. Standalone `saveDownload()` accepts `onProgress` too; a successful anchor
save means the browser download was triggered, not that the user saved it to disk.

Phases identify SDK boundaries: initialization/connection, lookup, preparation,
staging, approval, payment, upload/download, opening, media, and completion.
Staging reports completed record counts; successful transfers report complete
byte counts. Opaque Rust diagnostic messages keep the current phase, and missing
counts mean progress is unknown. Counts are scoped to their phase and unit, not
a single percentage across the whole operation. A resumed attempt gets a new
operation ID. Events are frozen, and finished operations suppress late progress.
Listener exceptions are isolated; a listener may still cancel its operation
through its `AbortController`.

Long-running methods accept an `AbortSignal`, as do range reads, streams, and
save operations:

```ts
const controller = new AbortController();
const upload = client.upload(file, { signal: controller.signal });

controller.abort();
await upload; // rejects with AbortError
```

Aborting one operation does not close the client. Closing the client aborts all
active operations and terminates an active upload-staging worker. Cancellation
cannot reverse a wallet transaction that has already been submitted.

Call `close()` on clients, file readers, and media sources. Closing a client
closes its WebRTC associations and media sources; independently opened file
readers must still be closed by the application. Retained upload recoveries need
explicit resume or discard; closing the client does not discard them.

## Limits and capability discovery

Use `SDK_LIMITS` to configure file pickers, ranges, and concurrency controls:

```ts
import { SDK_LIMITS, getBrowserCapabilities } from "@withautonomi/ant-browser-sdk";

const capabilities = getBrowserCapabilities();
uploadButton.disabled = !capabilities.operations.uploadBlob.available;
console.log(capabilities.operations.uploadBlob.missing);
console.log(SDK_LIMITS.maxFileBytes, SDK_LIMITS.maxRangeBytes);
```

| Limit | Value |
| --- | --- |
| `minFileBytes` / `maxUploadBytes` | 3 / 1,000,000,000 bytes for uploads |
| `maxFileBytes` | Alias of the upload limit, retained for compatibility |
| `maxUploadBatchRecords` | 4,096 staged records per batch before deduplication |
| `maxRangeBytes` | 4 MiB per read or stream chunk |
| `mediaPrimeHeadBytes` / `mediaPrimeTailBytes` | 1 MiB / 64 KiB for playback priming |
| `defaultStreamChunkBytes` | 1 MiB |
| `downloadConcurrency.min` / `.max` / `.default` | 1 / 256 / `"auto"` |
| `defaultDownloadMemoryBytes` | 1,000,000,000 bytes, the default buffered-download `maxMemoryBytes` |
| `mediaMaxFileBytes` | `Number.MAX_SAFE_INTEGER` (9,007,199,254,740,991) |

The limits and capability reports are immutable. Unsupported input sizes are
rejected before copying upload byte arrays or staging Blobs. Reads learn the
verified size from the core; media setup checks it before creating a URL. Its
service worker installs while the reader opens. Uploads retain the upstream 1 GB
cap. Buffered downloads need sufficient memory and default to a 1 GB output
budget; disk streams need destination capacity, and upload staging needs quota
for at least one encrypted record.

`getBrowserCapabilities()` safely runs outside a browser and makes no network
requests, allocations of workers, or permission prompts. `features` reports each
API's presence. `operations` reports requirements for `connect`, `uploadBytes`,
`uploadBlob`, `download`, `read`, `stream`, `pipeTo`, `streamAndSave`, `media`, `saveWithPicker`, and
`saveWithDownload`, including missing features for each. `streamAndSave` reports
its default path, which opens the save picker; with your own `destination` or
`fileHandle`, check `pipeTo` instead. Call it again to get a fresh snapshot.

`available` means required APIs are present. It does not probe permissions,
storage quota, CSP, media codecs, network access, or wallet availability. In
particular, `FileReaderSync` can only be checked inside the actual upload worker;
a positive Blob-upload report does not bypass that check. File-picker saving
still needs user activation. Read-only connections do not require a wallet,
IndexedDB, an upload worker, or payment RPC access.

## Browser and deployment requirements

- A current browser with WebAssembly, `RTCPeerConnection`, Web Workers, Web
  Crypto, `Blob`, and `ReadableStream` support
- `FileReaderSync` and IndexedDB for staged `File` and `Blob` uploads
- Autonomi nodes exposing a WebRTC Direct listener and complete multiaddresses
  containing `/webrtc-direct/certhash/.../p2p/...`
- For uploads, at least seven discoverable initial peers and enough eligible
  witnesses to support the paid quote; four successful stores complete delivery
- IndexedDB quota for at least one 4 MiB encrypted record per `File` or `Blob`
  upload window; a smaller quota means more windows and more payments
- CORS access to the application's payment RPC when the payment adapter queries
  it directly; injected wallets manage their own provider access
- A secure context and service-worker support for seekable media URLs
- Enough page memory for whole-file downloads and `Uint8Array` uploads

Ensure the bundler or deployment pipeline serves the package's WASM and worker
assets. For custom profiles, obtain bootstrap multiaddresses through a trusted deployment channel:
each address embeds a certificate pin and peer identity. Nodes and storage quotes
are authenticated, but endpoint publication, certificate rotation, availability,
and traffic policy remain deployment responsibilities.

## API overview

| API | Purpose |
| --- | --- |
| `SDK_LIMITS` | Inspect bundled file, range, concurrency, and media limits |
| `getBrowserCapabilities()` | Inspect browser API availability without prompting |
| `AutonomiClient.connect()` | Use mainnet defaults, a trusted profile, or an explicit WebRTC seed |
| `getNetworkDefaults()` | Read bundled mainnet WebRTC seeds, payment identity, and default RPC |
| `client.findClosest()` | Discover nodes closest to a 32-byte hex target |
| `client.upload()` | Self-encrypt, pay for, and publish a public file |
| `client.uploadBatch()` | Stage public or private files together for a shared payment plan |
| `client.resumeUploadBatch()` | Retry a retained multi-file upload with its payment history |
| `client.pendingUploads` | Inspect retained input and payment history after failures |
| `client.resumeUpload()` | Resume retained input with explicit authorization for new payments |
| `recovery.discard()` | Release retained input after pending work settles |
| `parseManifestLink()` | Decode an `ant://manifest/...` or `ant://<address>` link without network access |
| `createManifest()` | Create canonical `.ant` bytes and a compact share link offline |
| `createFileLink()` | Format a public file share link |
| `pointerAddress()` | Derive a pointer address from its owner seed offline |
| `client.getPointer()` / `resolvePointer()` | Read a verified pointer or resolve its chain |
| `client.createPointer()` / `updatePointer()` | Pay for and store a state with durable recovery checkpoints |
| `client.transferPointer()` / `pointerFinality()` | Transfer control permanently and inspect finality |
| `client.resumePointer()` | Recover the original paid state without repayment |
| `client.streamAndSave()` | Save through the bounded streaming pipeline |
| `decodeManifest()` | Decode the bytes of a `.ant` manifest file |
| `client.download()` | Fetch, reconstruct, and verify a complete public file, private file or manifest entry |
| `client.downloadAndSave()` | Download and open a browser save flow |
| `client.openFile()` | Create a bounded random-access reader for a file or manifest entry |
| `reader.read()` | Read an exact range up to EOF |
| `reader.readMediaBlock()` | Read a bounded playback block or seek |
| `reader.readMetadataBlock()` | Probe an index without moving playback |
| `reader.primePlayback()` | Start best-effort header and index probes |
| `client.createMediaSource()` | Create a seekable media URL through a service worker for a file or manifest entry |
| `client.setPaymentProvider()` | Replace the default provider for future uploads |
| `client.onProgress()` | Subscribe to progress and receive an unsubscribe function |
| `client.close()` | Release client-owned network and media resources |

Public types are exported from `@withautonomi/ant-browser-sdk`. Adapter-specific
factories and option types are exported from `@withautonomi/ant-browser-sdk/ethers` and
`@withautonomi/ant-browser-sdk/wagmi`.

## Run the examples

Start a browser-enabled Autonomi devnet, then install dependencies and run the
all-in-one example:

```bash
npm ci
npm run dev
```

The examples use the following fixed local addresses:

| Example | Command | URL |
| --- | --- | --- |
| All-in-one | `npm run dev:all-in-one` | `http://127.0.0.1:5174` |
| Ethers connected wallet | `npm run dev:ethers` | `http://127.0.0.1:5175` |
| Wagmi connected wallet | `npm run dev:wagmi` | `http://127.0.0.1:5176` |
| Private key | `npm run dev:private-key` | `http://127.0.0.1:5177` |
| Review quotes, then pay | `npm run dev:manual-payment` | `http://127.0.0.1:5178` |

Each application is available under [`examples/`](examples). Build all five with
`npm run build:examples`. The all-in-one example chooses public or private
visibility and the payment mode, saves a private upload's DataMap as a `.datamap`
file, and reads either a public address or a loaded `.datamap` file.
The [private-key example](examples/private-key) uses `uploadBatch()` when
you select multiple files. Use a disposable development wallet on a local
devnet to try the payment flow.

## Maintainer workflow

The checked-in WASM artifact keeps npm installs independent of a Rust toolchain.
It is the `ant-core` crate built with
`--no-default-features --features browser-wasm,browser-staged-records`.
The SDK uses staged encrypted records for batch uploads.
To rebuild it from the latest `ant-client` main:

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --version 0.15.0 --locked
npm run sync:wasm      # also needs Python 3.11+ (set PYTHON if `python3` is older)
npm run check
npm pack --dry-run
```

`npm run sync:wasm` fetches a clean checkout of
[`ant-client` main on GitLab](https://gitlab.com/autonomi/ant-client/-/tree/main) into a temporary
directory and builds it with the committed `Cargo.lock`. Set `ANT_CLIENT_REF` to
build another branch, tag, or full commit SHA. Compiled dependencies are cached
in `.cache/ant-core-wasm` (or `CARGO_TARGET_DIR`). To develop the Rust boundary,
build a local checkout as-is with `ANT_CLIENT_DIR=../ant-client npm run sync:wasm`.
The sync records the canonical GitHub or GitLab URL when the checkout's
origin matches one of the official ant-client repositories. Other origins
are recorded as `local` to avoid including credentials or local paths in
the package. Development builds are subject to the same release checks.

The licence generator also reads third-party notices from GitHub during sync.
If it hits the anonymous API rate limit, set `GH_TOKEN` or `GITHUB_TOKEN` for
that command.

WASM protocol changes and matching SDK types must ship in the same SDK release.
`src/wasm/source.json` records the source commit, whether the checkout was dirty,
build features, lockfile hash, binary hash, the `rustc` and `wasm-pack` versions,
and the hashes of its licence notices and of the generator and config that
produced them; it ships in `dist/wasm`. The sync also writes
`src/wasm/THIRD-PARTY-NOTICES.txt` (the licence, copyright and notice files of
every crate in the WASM, produced by `scripts/third_party_notices`) and
`src/wasm/RUST-STD-COPYRIGHT.html` (the Rust standard library's notices from that
toolchain), which ship next to the binary. `npm run verify:wasm` checks the
binary, notices, generator and config against their recorded hashes. It requires
a clean GitLab build and fetches the commit history of `autonomi/ant-client`
main to verify that the recorded revision is the tip or one of its ancestors.
Verification requires Git and access to GitLab. No API token is needed.

### Releasing to npm

The [release workflow](.github/workflows/release.yml) publishes
`@withautonomi/ant-browser-sdk` when a change that sets a new `version` in
`package.json` (for example with `npm version 0.2.0 --no-git-tag-version`) is
merged to main, and tags the merge commit `v<version>`. A push to main whose
version is already tagged releases nothing. Pushing a `v<version>` tag on main
also publishes that version, for example to release a commit already merged.

The workflow requires a pushed tag to match `package.json` and to be on main,
verifies the WASM provenance, runs `npm run check`, builds the examples, and packs
the tarball. It publishes that tarball with npm provenance and attaches it to a
GitHub release. Stable versions go to the `latest` dist-tag; `-beta.N` and `-rc.N`
versions go to `beta` and `rc`, and cannot be the package's first publish.
Re-running a release skips steps that already completed. Run the workflow
manually to perform every check without publishing.

The publish job runs in the `npm` GitHub environment. It authenticates through an
npm trusted publisher for `release.yml`, or through an `NPM_TOKEN` repository or
organization secret.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution requirements.
Shared agent instructions are in [AGENTS.md](AGENTS.md); architecture decisions
and their review process are in [docs/adr/](docs/adr/).

## Architecture boundaries

The bundled WASM now uses the ordinary ant-core `data::Client`, importing
ant-protocol, saorsa-core, saorsa-pqc, and evmlib. Shared code owns quote
validation, U256 payment plans, native payment proofs, PUT retries/quorum, GET
integrity checks, caching, and in-memory reads. OS facilities are feature-gated.
The [earlier parity audit](docs/audits/2026-09-08-wasm-native-parity.md) describes
the previous artifact; its findings are not all current. Browser staged uploads,
JS wallet callbacks, session recovery, and cancellation still have adapter-specific
behavior and do not imply parity with native filesystem resume.

- Rust/WASM owns WebRTC, protocol framing, HELLO authentication, discovery,
  self-encryption, record verification, quote verification, payment planning,
  storage workflows, and range reads.
- Native and WASM share peer selection, discovery fallback, chunk verification,
  close-group and deferred file retries, DataMap resolution, and range reads in
  `ant-core/src/client_engine`. WebRTC, JS bindings, file descriptors, wallet
  callbacks, caches, and browser memory ceilings remain platform adapters.
- Shared upload policy includes native `ant-client` quote and commitment validation,
  witnessed quote eligibility, upper-median selection with a 3× payment,
  existing-holder voting, and storage-target ordering. The PUT neighbourhood
  widens to twenty peers when available, and fallback reuses the paid proof.
  Payment providers receive the selected verified quotes and amounts from Rust.
- This package owns initialization, TypeScript types, browser file staging,
  wallet adapters, save flows, media bridging, errors, and lifecycle management.
- Applications own UI, wallet and chain switching, policy, custom bootstrap distribution,
  and durable metadata for published files.

### Persisting upload recovery

The Rust client checkpoints its prepared payment plans before requesting a
wallet payment and its confirmed per-record proofs before uploading data. The
SDK persists these checkpoints in IndexedDB by default. To use your own durable
storage and recover after a reload, retain or reselect the same input:

```ts
let checkpoint = await checkpointStore.load(fileId);
await client.upload(file, {
  ...(checkpoint === undefined ? {} : { checkpoint }),
  payment,
  onCheckpoint: async (value) => {
    checkpoint = value;
    await checkpointStore.save(fileId, value);
  },
});
```

`checkpointStore` is application-owned storage, such as IndexedDB. The callback
is awaited before payment or record uploads proceed. A confirmed proof remains
usable with newly discovered peers and new quotes until the shared native expiry
policy says otherwise. Checkpoints are bound to the input records and payment
network, and contain no file bytes or private keys. When a `File` or `Blob` is
uploaded in several windows, each window has its own Rust checkpoint, which the SDK
wraps in an envelope naming the window's record range. Passing that checkpoint back
re-encrypts the file up to the window, stages exactly that window again, and
continues from there; windows before it are already stored. A plain checkpoint
covers the whole file, which must then be staged as one window. Windowed
checkpoints resume only `File` and `Blob` inputs. `reconcileFailedUploadPayment`
accepts either form and returns the same form. Submission evidence and raw
receipts are journaled before validation. Promise-based settlement observers stay
in the page; after reload the wallet's recovery methods observe the saved
transaction identity without submitting another payment.

### Payment journals and canonical file references

The SDK persists upload checkpoints in IndexedDB by default. Supplying
`onCheckpoint` selects application-owned persistence instead; that callback must
complete its durable write before returning. `storedUploadCheckpoints()` lists
journals retained across reloads. Reselect the same input and pass the saved
`checkpoint` to `upload()` to resume. IndexedDB is required for the default
journal even when the input is an in-memory byte array.

Wallet integrations report transaction submission immediately through
`context.submitted`. An ambiguous payment error never authorizes another
submission. The SDK observes retained submissions, and Ethers/Wagmi providers
can recover confirmed transactions from the journal by reading their calldata
and receipts. Custom providers can implement `recover` and `recoverMerkle`;
these methods must only observe existing transactions. An attempt with no usable
transaction identity stays unresolved until the wallet supplies that evidence.

For a definitively failed attempt, `client.reconcileFailedUploadPayment(checkpoint,
{ verifyFailure, onCheckpoint })` exposes the core's explicit reconciliation method.
Wait for the original upload and wallet work to finish first. The trusted
`verifyFailure(attempt, scope)` callback must independently verify the original
wallet and network, without submitting any transaction, and return either:

- `{ status: "notSubmitted", evidence: {...} }` only with proof the wallet never
  submitted and can no longer submit;
- `{ status: "reverted", transactionHashes: [...], evidence: {...} }` after
  verifying final reverts for **every** journaled transaction.

Timeouts and missing receipts do not establish failure. Rust validates the journal
coverage, archives failure evidence and retains earlier confirmed proofs.
`onCheckpoint` is required and awaited for durable persistence. Resume explicitly
using the returned checkpoint with `upload()` and the same input. Existing
in-memory recovery handles are not modified. The SDK never clears a journal just
because a payment callback rejected.

A public file is identified by its DataMap address. Read APIs pass only that
address and optional display metadata to Rust; size and chunk information come
from the verified map. Uploads return the `blake3` that native self-encryption
computed while reading all plaintext, including for `File` and `Blob` inputs.
Native Rust file APIs and stored record formats are unchanged.

Low-level WASM consumers construct `BrowserNetworkClient` with their seed array
and call `connect(expectedPayment)` to authenticate and receive HELLO metadata.
Use the same client for discovery and transfers, then call `close()` and `free()`
after pending calls settle. To reconnect after closing it, construct a new client.
The former `BrowserNodeClient` and `BrowserNodeSession` exports have been removed;
direct callers must migrate to the network client. A single seed is sufficient
for checking that node's authenticated HELLO, but network transfers discover
holders normally rather than targeting only that seed. Per-node RPC test helpers
are excluded from production WASM. The high-level `AutonomiClient` API is unchanged.

`AutonomiClient.connectNetwork(profile, options)` accepts a profile bundled with
the application, verifies its payment identity and tries its independent seeds.
A profile is a trust anchor and must not be populated from an untrusted runtime
manifest. Runtime manifests remain local-devnet tooling.

## License

Licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.

The bundled WebAssembly module contains third-party Rust crates under their own
licences; see [`dist/wasm/THIRD-PARTY-NOTICES.txt`](src/wasm/THIRD-PARTY-NOTICES.txt)
and `dist/wasm/RUST-STD-COPYRIGHT.html` in the published package.
