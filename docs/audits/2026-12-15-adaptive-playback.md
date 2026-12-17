# Adaptive playback audit, 15 December 2026

**The changes improved some seeks, but the live trials did not demonstrate a consistent speedup.** Treat this as a local development build.

## Revisions

| Component | Revision |
| --- | --- |
| ant-client including ant-core | `a7e60217fa257f80ebb3774e9e8087858753117f` |
| ant-core test-only follow-up | `cefa7ddc4997e0f0e40b1d010137b18c14574c72` |
| ant-browser-sdk | `157816ae484f56fc64ad5c5a4032e4c87a5f2f36` |
| ant-browser-extension | `5eb172527a3617d3f7b4234769954de25c8f38a7` |
| ant-node on loopback | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |
| SDK WASM SHA-256 | `2bf608ba75a310cfa4a95a67448c70a4ec5dbdfcaf01734a3abbddd5859477e1` |

The previous local SDK at `314ecbf` used ant-client `38b7bd003d00db3662fcc1781bfb8b736f49724c`. Both packages use development version 0.1.5. Registry packages and extension dependency declarations are unchanged. No release verification against main was attempted.

## Behaviour and bounds

- Streaming reads use authenticated peers and owner-proven routing entries to rule out distant early guesses. Within the final close group, authenticated hints take priority. Random distribution within each tier, verification, refusal cooldowns and the authority of the final result set are preserved.
- The shared scheduler permits at most two simultaneous GETs per record, including after discovery. A streaming WebRTC GET checks for at least 16 KiB of new data per half-delay after admission. The first idle half-window allows a second GET. A continuing transfer can defer it up to twice the adaptive delay. Multiplexed replies with encrypted IDs fall back to the normal delay. Native transports without fragment telemetry retain their timers. Ordinary final GETs remain serial. Outstanding cancelled exchanges keep their original response permits.
- A per-client WebRTC budget counts fresh associations across all paths and gates admission while a media read is waiting. The initial limits are 24 in standard mode and 32 in expanded mode. Four slots stay available to required work. Over three verified foreground records of at least 1 MiB, a saturated window can try two more slots. The trial must reduce total elapsed read time by over 5% to stick. Processing pressure reduces the allowance by a quarter. The range is 8–32 in standard mode and 8–48 in expanded mode. Setup outside active demand can exceed this limit. No new cache, proactive connections, roster, or QUIC connection controls were added.

## Live comparison

Six rounds used two public MP4s, fresh Chrome 153.0.8010.12 profiles and the same internet connection. Each path took each position once per video. The SDK used embedded manifests with the exact same 10,023-byte and 12,277-byte DataMaps as Ants Tube. Each run checked the DataMap digest, duration, HTTP 206 response and midpoint offset. The site retained its own watch metadata and peer discovery. Timings include navigation.

| Median | Previous SDK | Updated SDK | Ants Tube |
| --- | ---: | ---: | ---: |
| First presented frame | 5.33 s | 7.42 s | 5.53 s |
| Midpoint seek to frame | 3.75 s | 3.19 s | 2.68 s |
| First headers to loaded metadata | 3.70 s | 5.79 s | 2.37 s |
| Peak simultaneous setups before frame | 26 | 22.5 | 64 |
| Pauses in the six seconds after seek | 1/6 | 0/6 | 0/6 |

Within a round, the updated SDK took a median 821 ms longer to start and 1,149 ms less to seek than the previous SDK. It won two starts and three seeks. Compared with Ants Tube it took 1,008 ms longer to start and 775 ms longer to seek within a round. These are medians of differences. No outliers were discarded, including a 22.93 s previous SDK start. The machine was under considerable load from concurrent builds. Network conditions, retrieval order and the small sample limit interpretation. These timings do not establish a general stability improvement.

## Peer observations

Separate instrumented extension copies ran four paired launches on the same files, with the order reversed for each title. The first GET missed in all four starts and all four seeks for **each** build. The median time from seek to the GET that supplied the record was 978 ms before and 1,037 ms after. For the new build, the subsequent admission and authentication took 124 ms and the request to decoded response took 2,586 ms. These medians do not add. That last interval includes remote service, queueing and transport. The measurements do not show better first-peer accuracy or explain which of the three changes affected total playback time.

## Ordinary reads and validation

- For each of raw WASM and the public SDK reader, 64 paired trials reversed module order halfway through and alternated the first client. Each client opened a fresh mock network and read the header, overlap, tail, middle and a further range. Every returned byte matched and each trial sent eight GETs. Median paired elapsed changes were −4.54% for raw WASM and −3.55% for the SDK. Paired CPU changes were −1.65% and −1.14%. These results show no slowdown on this local workload. They do not predict native or live bulk throughput.
- Rust 1.99.0, Node 22.23.1 and wasm-pack 0.15.0 were used. `cargo test --locked -p ant-core --lib` passed 1,011 tests with one existing ignored test. Native and browser Clippy passed with warnings denied.
- In ant-core, `wasm-pack build --target web --out-dir wasm-tests/pkg --release . --no-default-features --features browser-wasm,test-utils --locked` followed by `node --import ./setup-wasm.mjs --test --test-concurrency=4 ./*.test.mjs` inside wasm-tests passed 281 tests. Three tests delivered encrypted responses under a simulated clock. A silent request raced at 1.5 s, a single 16 KiB fragment followed by silence at 3 s, and a healthy 3.4 s response needed one GET.
- In the SDK, `ANT_CLIENT_DIR=/path/to/ant-client PYTHON=python3.11 npm run sync:wasm`, `npm run check` (285 tests), `npm run build:examples` (five apps), `npm pack`, `python3.11 scripts/adr-governance.py` and `python3.11 .github/scripts/test_check_pr.py` (52 cases) passed. In the extension the local tarball passed `npm run check` (111 tests) and `npm run package`. The ZIP contained the identical WASM.
- The Chromium browser-tests harness used seven pinned ant-node instances, Anvil and a seeded WebM. A scratch copy ran `npm ci` and `npm test` with the SDK all-in-one demo. All five tests passed, including frame decode, the requested HTTP 206 slice checked by SHA-256 and a byte-identical download via the headless fallback. An initial run supplied the SDK's staged-upload build to a core-only API test, failing the expected absence of that export. The passing run used `--features browser-wasm` for the core-only suite and the SDK's normal `browser-wasm,browser-staged-records` build for the demo.

## Isolated startup test

To test the startup regression, a separate local build changed only the initial standard WebRTC allowance from 24 to 32. The 32-slot ceiling stayed in place. Eight paired cold launches reversed order twice on each title. The wider build won four and lost four. Its median paired cost was 462 ms. Median startup was 5.44 s with 24 and 6.99 s with 32 in this batch. The wider limit did not reliably increase the actual number of concurrent setups. Retain the 24-slot starting point for the experiment. This comparison does not isolate the effect of having a gate at all.

## Assessment

Keep the changes local for further testing. The synthetic and loopback tests verify bounded recovery and correct bytes. The live sample still shows a startup penalty and first-peer misses. Broader trials should separate selection, racing and admission, include more files and another network, and track the first verified record and wasted bytes. Avoid attributing the live timing differences to a specific policy.
