export { AutonomiClient } from "./client.js";
export { SDK_LIMITS } from "./limits.js";
export { getBrowserCapabilities, type BrowserCapabilities, type BrowserFeature, type BrowserOperation, type CapabilitySupport } from "./capabilities.js";
export { AutonomiError, UploadError, type AutonomiErrorCode } from "./errors.js";
export { PublicFileReader } from "./file-reader.js";
export {
  createManualPaymentProvider,
  type ManualPaymentOptions,
  type ManualPaymentRequest,
  type ManualPaymentStatus,
} from "./manual-payment.js";
export { saveDownload } from "./save.js";
export {
  decodeManifest,
  createManifest,
  createFileLink,
  type CreatedManifest,
  type ManifestInput,
  type ManifestEntryInput,
  fileName as manifestFileName,
  isManifestEntry,
  manifestEntrySource,
  parseManifestLink,
  type Manifest,
  type ManifestEntry,
  type ManifestLink,
  type ManifestOptions,
  type TorrentReference,
} from "./manifest.js";
export { createPaymentSubmission } from "./payment.js";
export { initializeWasm } from "./internal/runtime.js";
export type {
  ChunkInfo,
  MerklePaymentRequest, MerklePaymentReceipt, MerklePaymentContext, PaymentLog,
  ClientOptions,
  ConnectionInfo,
  FailedPaymentResolution,
  FailedUploadPaymentOptions,
  DownloadOptions,
  DownloadResult,
  HelloInfo,
  LookupFailure,
  LookupResult,
  MediaOptions,
  MediaSource,
  NetworkNode,
  NoPaymentReceipt,
  Operation,
  OperationOptions,
  PaymentContext,
  PaidPaymentReceipt,
  PaymentNetwork,
  PaymentProvider,
  PaymentReceipt,
  PaymentSettlement,
  PaymentSubmission,
  PaymentSubmissionInfo,
  PendingPayment,
  PipeOptions,
  PipeResult,
  PrivateDownloadResult,
  PrivateFile,
  PrivateFileReference,
  ProgressDetails,
  ProgressPhase,
  ProgressEvent,
  ProgressListener,
  PublicFile,
  ReadOptions,
  SaveFileHandle,
  SaveFileWritable,
  SaveOptions,
  SaveResult,
  StreamOptions,
  ResumeUploadOptions,
  UploadPayment,
  UploadRecovery,
  UploadOptions,
  UploadResult,
  UploadVisibility,
  VerifiedStorageQuote,
  WasmSource,
  SwarmStats,
  SwarmDiscoveryStats,
  SwarmRoomStats,
  SwarmLinkPeer,
} from "./types.js";

export { storedUploadCheckpoints } from "./internal/record-store.js";
export { getNetworkDefaults, type NetworkProfile, type NetworkDefaults, type NetworkDefaultsOptions, type NetworkConnectionOptions } from "./network-profile.js";

export { pointerAddress, PointerError, type Pointer, type PointerTarget, type PointerFinalState,
  type PointerFinality, type PointerWriteResult, type PointerRecoveryOptions, type PointerWriteOptions,
  type PointerTransferOptions } from "./pointers.js";
export type { StreamSaveOptions, StreamSaveResult, StreamSaveFileHandle } from "./types.js";
