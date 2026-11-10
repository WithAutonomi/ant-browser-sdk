# WASM rebuilt from ant-client #244's head `9e4f986`, the peer swarm — 2026-11-10

ant-client [#244](https://github.com/WithAutonomi/ant-client/pull/244) adds the
peer swarm of ant-node ADR-0026 ([#262](https://github.com/WithAutonomi/ant-node/pull/262)):
readers of the same file share its records over WebRTC, and the nodes
introduce them and stay the last seed. This branch bundles #244's head and
exposes the swarm in the SDK's API (ADR-0010, Proposed). #244 has not merged,
so this WASM is not releasable: `verify:wasm` refuses it, and the WASM must be
rebuilt from ant-client main once #244 merges, before any release.

## What the rebuild changes

- **Every read joins its file's swarm room** at the closest nodes that host
  rooms, meets the file's other readers over WebRTC data channels, and takes
  records they hold beside the nodes, never instead of them. Every record is
  checked against its address. On a network whose nodes host no rooms, reads
  go to the nodes alone (measured on mainnet below).
- **The bindings add** `joinSwarm`, `swarmStats` and `swarmRoomStats` to
  `BrowserNetworkClient` and remove nothing (the declarations' exported
  functions and methods compared).
- **Main's changes since `458c717`** come with it, #244 being rebased onto
  ant-client main `db6c456` (the 2026.11.1 release), among them #249's
  per-chunk download progress: `Downloaded chunk n/total from <node id> after
  <k> attempts`, `from cache` or, with the swarm, `from a reader`.
- **Dependencies**: ant-protocol, saorsa-core and saorsa-transport come from
  their `feat/peer-swarm` branches (ant-protocol #50, saorsa-core #183,
  saorsa-transport #231) as git dependencies. The notices name them by those
  sources and commits; 310 crates against 300.

## Revisions

- SDK: this branch (`feat/peer-swarm`), on main `7c54501` (0.1.5). The mainnet runs
  served the build of `f0ed9f3` (the `feat` commit), the devnet runs the build of
  `b6b1aa9`; `src` differs between them, and up to this branch's head, only in
  comments in `src/types.ts`, and all 31 JavaScript files of the builds are
  byte-identical, among them `dist/client.js` `e13dca04adf916640a96889d7cf077ab610b25247ca10d8059a1a2ab93c58428`,
  `dist/index.js` `ed1a06a9b8fd12e0abb8f52e6c57e41c5cad8e502561e2116f0b165d1e660612` and `dist/internal/protocol.js`
  `78627060f85f3e8c5155a0d75f4891212d7b2f7091d461ec50cc35c13b0a6206`.
- WASM from a clean checkout of ant-client `9e4f9863a12bfa55df4925767f2e1e029c67b2f4`
  (#244's head, on main `db6c456`), SHA-256
  `a89869f4db556381d6c8728faf7e6c66a61658b17589819857357ea16e3e3138`;
  provenance in [`source.json`](2026-11-10-ant-client-swarm-9e4f986/source.json).
  - Its git dependencies: ant-protocol `f79e2b2`, saorsa-core `b7966e2`,
    saorsa-transport `8e361de2`; ant-node `ad27073f` is a test dependency, not
    in the browser build.
  - `Cargo.lock` `ab21954d59e21fd0f11a47c3d61af93e5480e9e4484456307ce9388d11c9ac2e`
    (0.1.5: `5fbd0fe9…`); notices `5d69f662…` (0.1.5: `f344bb49…`).
- Baseline: 0.1.5, WASM `eea59cc4…` from ant-client main `458c717`.
- macOS 15.5 arm64; Node.js 24.4.1; Rust 1.99.0; wasm-pack 0.15.0; Python
  3.13 for the notices; Playwright 1.62.1 with Chromium 151.0.7922.34.

## The notices generator

The first sync failed before building: the generator matched no package for a
git dependency on a branch whose name has a slash, because cargo tree
percent-encodes the slash (`feat%2Fpeer-swarm`) and cargo metadata does not.
The generator now compares both decoded, as ant-client #244's copy does; the
two files are identical again. A test runs the matcher on both forms of one
such source; it fails without the fix.

## Automated validation

- `npm run check`: build, TypeScript and **281 tests in 25 files passed** (272
  in 24 for 0.1.5). With npm 11, `npm ci` leaves out the lockfile's optional
  peer `@types/node` 26.4.0 and TypeScript then fails on `test/wasm.test.ts`
  on main too; `npm install --no-save @types/node@26.4.0` restores CI's tree.
  The generator test needs Python 3.11 or newer (`PYTHON=`), as the sync does,
  and is skipped without it.
- `npm run build:examples`: all five applications built.
- `npm pack --dry-run`: `withautonomi-ant-browser-sdk-0.1.5.tgz`, 97 files,
  2.6 MB. The version is unchanged; the release picks it.
- `GITHUB_BASE_REF=main python3 scripts/adr-governance.py` passed (9 ADRs,
  ADR-0010 among them); `python3 .github/scripts/test_check_pr.py` passed.
- `npm run verify:wasm` **refused** the build, as it must: `ant-client
  9e4f9863… is not on main`.
- New tests: the three client methods, their errors, cancellation and use
  after close; the published declarations; and the packaged WASM's stats,
  which must carry exactly the `SwarmStats` and `DiscoveryStats` fields the SDK
  maps (it fails on the 0.1.5 WASM, which has no swarm). `RoomStats` and its
  links need a joined room; the devnet run below checks them.

## Compared with 0.1.5 on mainnet

Mainnet's nodes host no rooms yet, so this measures what the rebuild costs
reads where the swarm is inert. Both SDK builds were served from one local
origin ([`server.mjs`](2026-11-10-ant-client-swarm-9e4f986/server.mjs)); each
session opened [`page.html`](2026-11-10-ant-client-swarm-9e4f986/page.html) in a
fresh Chromium context, connected with the mainnet defaults and downloaded
three of try.autonomi.com's featured files in turn
([`files.json`](2026-11-10-ant-client-swarm-9e4f986/files.json)), checking each
against its published SHA-256. [`run.mjs`](2026-11-10-ant-client-swarm-9e4f986/run.mjs)
alternated the builds, ten pairs between 07:20 and 07:35 UTC.

| file | this branch, median | 0.1.5, median | paired, mean (95%) | slower |
| --- | --: | --: | --: | --: |
| lucky.jpg (139 KB) | 14.7 s | 12.5 s | +1.3 s (−1.0 to +3.6) | 7 of 10 |
| Three tones.mp3 (321 KB) | 14.6 s | 10.0 s | +2.1 s (−1.0 to +5.2) | 6 of 10 |
| SelfEncryptingData.pdf (184 KB) | 10.6 s | 12.8 s | −2.2 s (−4.3 to −0.1) | 2 of 10 |
| all three | 37.4 s | 36.4 s | +1.2 s (−5.4 to +7.9) | 6 of 10 |

- All 60 downloads matched their SHA-256, and no page reported an error.
- No difference stands out: the files differ in sign, and the three together
  are within 8 s either way on 37 s. The builds also differ by main's other
  changes since `458c717`, so this does not isolate the swarm.
- The swarm on this branch, per session: 3 rooms (one per file), 0 records
  from peers, 0 links. Its announces, 0 to 5 a session, all failed with 0 bytes
  received. By the core's code, an announce to a node the client has no session
  with first connects to it, and the request then passes the check of the
  node's greeting, which refuses it when the node advertises no rooms, before
  anything is sent; mainnet's nodes advertise none, so these announces reached
  no node (inferred from the code and the counters, not observed at the nodes).
  `bytesSent` (up to 421 bytes in a session) counts those unsent announces
  too.
- Each download's chunks reported `from <node id>`; 0.1.5's report bare
  `Downloaded chunk n/total`.

Raw results: [`results-1.jsonl`](2026-11-10-ant-client-swarm-9e4f986/results-1.jsonl),
[`results-2.jsonl`](2026-11-10-ant-client-swarm-9e4f986/results-2.jsonl);
[`summarize.py`](2026-11-10-ant-client-swarm-9e4f986/summarize.py) prints
[`summary.txt`](2026-11-10-ant-client-swarm-9e4f986/summary.txt).

## Sharing through the SDK on a devnet

`ant-devnet` built from ant-node #262's head `ad27073f` (`cargo build --locked
--bin ant-devnet`, default features, so with WebRTC Direct and swarm rooms), 7
nodes on loopback with a local EVM chain. Three Chromium contexts, each on
[`devnet-page.html`](2026-11-10-ant-client-swarm-9e4f986/devnet-page.html), are
driven by [`devnet-run.mjs`](2026-11-10-ant-client-swarm-9e4f986/devnet-run.mjs)
and served with this branch's `dist` by
[`devnet-server.mjs`](2026-11-10-ant-client-swarm-9e4f986/devnet-server.mjs):

1. A seed connects through `AutonomiClient.connect(multiaddr)`, uploads 6 MiB
   of random bytes with the SDK's ethers payment provider (`paymentMode:
   "single"`), downloads the file and stays connected, in its room.
2. A reader connects, `joinSwarm`s the file, waits to meet the seed and
   downloads it.
3. The packaged core itself, without the SDK, joins the same room, so its
   `RoomStats` and `OpenLinkPeer` fields are read unmapped.
4. The seed closes, then the raw reader; the reader's links are watched.

Chromium ran with ant-client's browser-test flag
(`--force-fieldtrials=WebRTC-NoSdpMangleUfrag/Enabled/`) and, for pages linking
over loopback on one macOS host, `--allow-loopback-in-peer-connection` and
`--disable-features=WebRtcHideLocalIpsWithMdns`. Two runs:

| | run 1 | run 2 |
| --- | --: | --: |
| seed's upload and read, reader's read: SHA-256 match | yes, yes | yes, yes |
| reader's records from the seed (bytes) | 2 (4,194,349) | 2 (4,194,352) |
| seed's records served (bytes) | 2 (4,194,349) | 3 (6,291,528) |
| reader's chunks `from a reader` / `from <node id>` | 2 / 1 | 2 / 1 |
| records rejected | 0 | 0 |
| the core's room fields / each link's | 9 / 2, as the SDK maps | 9 / 2 |
| reader's links, before / after the others closed | 2 / 0 | 2 / 0 |
| stats after `close()` | `CLIENT_CLOSED` | `CLIENT_CLOSED` |
| page errors | none | none |

- The file is three 2 MiB records: the reader took two from the seed and one
  from the nodes, besides the DataMap, which names the room, from the nodes.
- In run 2 the seed sent a third record on a duplicate link that closed before
  the reader used it, as ant-client's own swarm test allows.
- The reader reported `Swarm room <tag>` once, with the tag its
  `swarmRoomStats()` names.

Raw results: [`devnet-result-1.json`](2026-11-10-ant-client-swarm-9e4f986/devnet-result-1.json),
[`devnet-result-2.json`](2026-11-10-ant-client-swarm-9e4f986/devnet-result-2.json).

At the bundled revision, ant-client #244's CI also ran its Browser WASM tests
(261 of 261) and its real-Chromium jobs against local nodes (4 passed) and
against swarm nodes built from ant-node #262 (1 passed: pages reading one file
share its records). try.autonomi.com (WithAutonomi/try #21) vendors a build of
the same revision; its client-contract, readers and network-defaults specs
passed 135 of 135 in Chromium, Firefox and WebKit. Dev testnet runs of these
heads, browsers included, are under evaluation.

## Limits

- The devnet run is two readers and a raw core on one machine over loopback,
  one 6 MiB file, two runs, in Chromium only; it shows sharing works through
  the SDK, not how much it relieves nodes at scale (the testnet runs measure
  that).
- The mainnet comparison: one machine, ten pairs, three small files, live nodes
  whose load and versions are unknown; only same-run pairs are compared. Safari
  and Firefox were not measured against mainnet.
