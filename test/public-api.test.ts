import { expectTypeOf, it } from "vitest";
// Exercise the published declarations rather than the source-only internal factory.
import type {
  AutonomiClient, PublicFileReader, NetworkConnectionOptions, NetworkDefaults, getNetworkDefaults,
  PrivateDownloadResult, PrivateFile, PrivateFileReference, PublicFile, UploadResult, DownloadResult,
  PipeOptions, PipeResult,
} from "@withautonomi/ant-browser-sdk";

it("types private uploads and reads by the DataMap their holder keeps", () => {
  const uploadPublic = (client: AutonomiClient, bytes: Uint8Array) => client.upload(bytes);
  const uploadPrivate = (client: AutonomiClient, bytes: Uint8Array) => client.upload(bytes, { visibility: "private" });
  const downloadPrivate = (client: AutonomiClient, file: PrivateFile) => client.download(file);
  const downloadDataMap = (client: AutonomiClient, dataMap: Uint8Array) => client.download({ dataMap });
  expectTypeOf<Awaited<ReturnType<typeof downloadDataMap>>>().toEqualTypeOf<PrivateDownloadResult>();
  expectTypeOf<PrivateFile>().toMatchTypeOf<PrivateFileReference>();
  const saveEither = (client: AutonomiClient, file: string | PrivateFileReference) => client.downloadAndSave(file);
  expectTypeOf<Awaited<ReturnType<typeof saveEither>>["download"]>().toEqualTypeOf<DownloadResult | PrivateDownloadResult>();
  const downloadPublic = (client: AutonomiClient, address: string) => client.download(address);
  expectTypeOf<Awaited<ReturnType<typeof uploadPublic>>>().toEqualTypeOf<UploadResult>();
  expectTypeOf<Awaited<ReturnType<typeof uploadPrivate>>>().toEqualTypeOf<UploadResult<PrivateFile>>();
  expectTypeOf<Awaited<ReturnType<typeof downloadPrivate>>>().toEqualTypeOf<PrivateDownloadResult>();
  expectTypeOf<Awaited<ReturnType<typeof downloadPublic>>>().toEqualTypeOf<DownloadResult>();
  expectTypeOf<Awaited<ReturnType<AutonomiClient["resumeUpload"]>>["file"]>().toEqualTypeOf<PublicFile | PrivateFile>();
  expectTypeOf<PrivateFile["dataMap"]>().toEqualTypeOf<Uint8Array>();
  expectTypeOf<"address">().not.toMatchTypeOf<keyof PrivateFile>();
});

it("exposes typed network defaults and both connection forms", () => {
  expectTypeOf<Awaited<ReturnType<typeof getNetworkDefaults>>>().toEqualTypeOf<NetworkDefaults>();
  expectTypeOf<typeof AutonomiClient.connect>().toMatchTypeOf<(options?: NetworkConnectionOptions) => Promise<AutonomiClient>>();
  expectTypeOf<typeof AutonomiClient.connect>().toMatchTypeOf<(multiaddr: string) => Promise<AutonomiClient>>();
});

it("exposes readers through openFile without a public constructor or factory", () => {
  expectTypeOf<Awaited<ReturnType<AutonomiClient["openFile"]>>>().toEqualTypeOf<PublicFileReader>();
  expectTypeOf<typeof PublicFileReader>().not.toMatchTypeOf<new (...args: never[]) => unknown>();
  expectTypeOf<keyof typeof PublicFileReader>().toEqualTypeOf<"prototype">();
  expectTypeOf<"createPublicFileReader">().not.toMatchTypeOf<keyof typeof import("@withautonomi/ant-browser-sdk")>();
});

it("types writable streaming and output-memory budgets in the published declarations", () => {
  const pipe = (reader: PublicFileReader, destination: WritableStream<Uint8Array>, options: PipeOptions) => reader.pipeTo(destination, options);
  expectTypeOf<Awaited<ReturnType<typeof pipe>>>().toEqualTypeOf<PipeResult>();
  const download = (client: AutonomiClient, address: string) => client.download(address, { maxMemoryBytes: 1024 });
  expectTypeOf<Awaited<ReturnType<typeof download>>>().toEqualTypeOf<DownloadResult>();
});

it("exports camelCase metadata across the published API", () => {
  type PublicFile = import("@withautonomi/ant-browser-sdk").PublicFile;
  type PaymentNetwork = import("@withautonomi/ant-browser-sdk").PaymentNetwork;
  type HelloInfo = import("@withautonomi/ant-browser-sdk").HelloInfo;
  type NetworkNode = import("@withautonomi/ant-browser-sdk").NetworkNode;
  type ChunkInfo = import("@withautonomi/ant-browser-sdk").ChunkInfo;
  expectTypeOf<Extract<keyof PublicFile | keyof PaymentNetwork | keyof HelloInfo | keyof NetworkNode | keyof ChunkInfo, `${string}_${string}`>>().toBeNever();
  expectTypeOf<PublicFile["contentType"]>().toBeString();
  expectTypeOf<PaymentNetwork["paymentTokenAddress"]>().toBeString();
});


it("types pointer recovery, manifest exports and streaming save destinations", () => {
  type SDK = typeof import("@withautonomi/ant-browser-sdk");
  type Pointer = import("@withautonomi/ant-browser-sdk").Pointer;
  type Options = import("@withautonomi/ant-browser-sdk").PointerWriteOptions;
  expectTypeOf<Pointer["counter"]>().toEqualTypeOf<string>();
  expectTypeOf<Awaited<ReturnType<AutonomiClient["getPointer"]>>>().toEqualTypeOf<Pointer | null>();
  expectTypeOf<Awaited<ReturnType<SDK["createManifest"]>>>().toEqualTypeOf<import("@withautonomi/ant-browser-sdk").CreatedManifest>();
  expectTypeOf<Pick<Options, "onCheckpoint">>().not.toMatchTypeOf<{ onCheckpoint: undefined }>();
  const save = (client: AutonomiClient, handle: FileSystemFileHandle, source: PrivateFileReference) => client.streamAndSave(source, { fileHandle: handle });
  expectTypeOf<Awaited<ReturnType<typeof save>>>().toEqualTypeOf<import("@withautonomi/ant-browser-sdk").StreamSaveResult>();
});

it("types the swarm's statistics in camelCase and joins a room by public file", () => {
  type SwarmStats = import("@withautonomi/ant-browser-sdk").SwarmStats;
  type SwarmDiscoveryStats = import("@withautonomi/ant-browser-sdk").SwarmDiscoveryStats;
  type SwarmRoomStats = import("@withautonomi/ant-browser-sdk").SwarmRoomStats;
  type SwarmLinkPeer = import("@withautonomi/ant-browser-sdk").SwarmLinkPeer;
  expectTypeOf<ReturnType<AutonomiClient["swarmStats"]>>().toEqualTypeOf<SwarmStats>();
  expectTypeOf<ReturnType<AutonomiClient["swarmRoomStats"]>>().toEqualTypeOf<readonly SwarmRoomStats[]>();
  expectTypeOf<Awaited<ReturnType<AutonomiClient["joinSwarm"]>>>().toEqualTypeOf<void>();
  expectTypeOf<Parameters<AutonomiClient["joinSwarm"]>[0]>().toEqualTypeOf<string | PublicFile>();
  expectTypeOf<SwarmStats["discovery"]>().toEqualTypeOf<SwarmDiscoveryStats>();
  expectTypeOf<SwarmRoomStats["openLinkPeers"]>().toEqualTypeOf<readonly SwarmLinkPeer[]>();
  expectTypeOf<Extract<keyof SwarmStats | keyof SwarmDiscoveryStats | keyof SwarmRoomStats | keyof SwarmLinkPeer, `${string}_${string}`>>().toBeNever();
  expectTypeOf<"swarm">().toMatchTypeOf<import("@withautonomi/ant-browser-sdk").Operation>();
  expectTypeOf<"SWARM_FAILED">().toMatchTypeOf<import("@withautonomi/ant-browser-sdk").AutonomiErrorCode>();
});
