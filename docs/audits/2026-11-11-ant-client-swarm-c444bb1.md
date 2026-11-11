# WASM rebuilt from ant-client #244's head `c444bb1` — 2026-11-11

ant-client [#244](https://github.com/WithAutonomi/ant-client/pull/244) moved
from `9e4f986`, the revision [the previous audit](2026-11-10-ant-client-swarm-9e4f986.md)
covers, to `c444bb1`, mostly to fix, at review of this PR, what cancelling a
browser read does to the swarm. #244 has not merged, so this WASM is not
releasable either: it must be rebuilt from ant-client main once #244 merges,
before any release.

## What the rebuild changes

- **Cancelling stops a read before it joins its file's room.** `joinSwarm`
  takes `{ signal }`, the opens take `signal` beside `streaming`, and
  `readRange` takes `{ signal }`. A join, open, download or range read whose
  signal aborts before it joins joins no room, so nothing looks the room's key
  up; one that had to wait for a room to make way lets go of that wait, which
  is dropped unless another read still holds it. An abort made in a read's
  own progress callback stops it there: a download rejects instead of
  resolving, and `pipeTo` aborts its destination instead of closing it.
- **`stopSwarm`** leaves every room and closes every link at once while the
  connections to the nodes stay open; after it, no room lookup, announce or
  answer is sent, even by a request already queued. The SDK's `close()` calls
  it, so sharing stops at once also while a paid pointer write keeps the
  transport open.
- **Statistics**: `SwarmStats` also counts reads that asked no peer and why
  (`reads_*`) and asks the client turned down and why (`refused_*`); the SDK
  maps the nine counters.
- **Also in the range**: a client takes back records it drops from its store
  from the readers it announced them to (`934722c`), and native downloads ask
  for each decrypt batch's records in the client's own order (`d4dfaba`, not
  in the browser build). `setSwarmUploadsWhileReading` is bound; the SDK does
  not expose it.
- **The bindings** add `stopSwarm` and `setSwarmUploadsWhileReading` and the
  optional arguments above, and remove nothing.
- **Dependencies**: none. `Cargo.lock` is byte-identical to `9e4f986`'s.

## Revisions

- SDK: this branch, `ede75c2` (this WASM and the counters) and `b0acca7` (the
  SDK's side of cancelling: signals passed to the core, `close()`, streams,
  media priming and the media worker).
- WASM from a clean checkout of ant-client `c444bb1c06f66fa876002d963dbb66a425a21552`
  ([commands](2026-11-11-ant-client-swarm-c444bb1/commands.txt)), SHA-256
  `7d862a35cc7a17123885956e30e8b1c9d0964772a3c2ef42c7ec9c134785a7bc`; JS
  `3302bd1d8289d335d94af11ee1dd5e21aaa4ab5fb0311b7ec55fa5f4b4493165`. A second
  build of the same commit from another checkout gave the same bytes.
  Provenance in [`source.json`](2026-11-11-ant-client-swarm-c444bb1/source.json).
- `Cargo.lock` `ab21954d59e21fd0f11a47c3d61af93e5480e9e4484456307ce9388d11c9ac2e`,
  as at `9e4f986`.
- **The notices were not regenerated.** The generator asks GitHub's API for
  some 300 crates' licence files and needs a token for that; none was used.
  Its inputs are unchanged since `9e4f986` (the lockfile, the generator
  `a856bf81…`, its config `1d5154cd…`, Rust 1.99.0's std copyright
  `5647be07…`), so `THIRD-PARTY-NOTICES.txt` (`5d69f662…`) and
  `RUST-STD-COPYRIGHT.html` are kept. The release rebuild from main
  regenerates them.
- macOS 15.5 arm64; Node.js 22.23.4; Rust 1.99.0; wasm-pack 0.15.0; Python
  3.12 for the SDK's own checks.

## Automated validation

- `npm run check`: build, TypeScript and **293 tests in 26 files passed**
  (281 in 25 at `ede75c2` alone). New: the core's join, open and range read
  get the caller's signal and abort reaches them; the network handle is freed
  only after they settle; `close()` cancels a join in flight and stops sharing
  at once; streams abort their read in flight; media setup cancels its priming
  reads; the packaged core rejects an aborted join or open with the signal's
  reason; and the packaged media worker, run against a stand-in for its
  global scope, asks nothing once cancelled, sends the cancel and lets go of
  its port. Each failed before its change.
- `npm run build:examples`: all five built. `npm pack --dry-run`: 97 files.
  `GITHUB_BASE_REF=main python3 scripts/adr-governance.py` (9 ADRs) and
  `python3 .github/scripts/test_check_pr.py`: pass.
- `npm run verify:wasm` could not reach GitHub's API (unauthenticated rate
  limit). It refuses this build in any case: `c444bb1` is not on ant-client
  main (`compare`: diverged, 34 ahead, 1 behind).
- ant-client at `c444bb1`, locally from that tree: `cargo test -p ant-core
  --lib` 1038 passed (1 ignored), the generated bindings' Node tests 291 of
  291 (26 new on cancelling), `e2e_swarm` 4 passed; fmt, clippy (all targets
  and features, and `wasm32` `browser-wasm` with and without `test-utils`,
  `-D warnings`) and `RUSTDOCFLAGS="-D warnings" cargo doc` clean on Rust
  1.98. #244's own CI did not run at `c444bb1`: the PR conflicts with main
  since ant-client #254 merged.

## Sharing and cancelling through the SDK on a devnet

On a 7-node devnet with EVM built from ant-node #262's head `ad07b678` (the
code of `ad27073f`; the newer commit changes only ADR-0026), in Playwright
Chromium 151, this branch's build at `6dbeebe` ran the previous audit's
harness, extended ([page](2026-11-11-ant-client-swarm-c444bb1/devnet-page.html),
[run](2026-11-11-ant-client-swarm-c444bb1/devnet-run.mjs),
[commands](2026-11-11-ant-client-swarm-c444bb1/commands.txt)), twice, with the
same headline outcomes both times
([1](2026-11-11-ant-client-swarm-c444bb1/devnet-result-1.json),
[2](2026-11-11-ant-client-swarm-c444bb1/devnet-result-2.json)):

- A seed uploaded 6 MiB with the SDK's ethers provider and read it back
  (SHA-256 matched). A second reader `joinSwarm`ed, met it and downloaded the
  file, taking 2 of its 3 records from the seed (`from a reader` in its
  progress, 0 rejected, SHA-256 matched); the seed reported 2 served. The
  packaged core, as a third reader, reported exactly the `RoomStats` (9) and
  `OpenLinkPeer` (`fingerprint`, `peer`) fields the SDK maps. After the seed
  and the packaged core's client closed, the reader's links went from 2 to 0,
  and stats after `close()` threw `CLIENT_CLOSED`. The reader's failed asks
  (`asksFailed`) were 0 in the first run and 2 in the second; their cause is
  not recorded.
- With the seed and the reader in the file's room, a fourth client: a
  `joinSwarm` whose signal had aborted already, one aborted as it started,
  and an `openFile` aborted as it started each rejected with `AbortError`;
  3 s after each, the client was in 0 rooms, with 0 room lookups, 0
  announces and 0 links.
- No page errors.

## Limits

- The mainnet comparison of the previous audit was not repeated. Without a
  signal or `close()`, reads behave as at `9e4f986`.
- The devnet run is one machine over loopback, in Chromium only. Cancelling
  in the middle of a read, in progress callbacks, during room turnover or
  while a paid write keeps the transport open is covered by the tests above,
  against mock nodes, not by this run.
