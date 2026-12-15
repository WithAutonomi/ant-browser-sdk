# Playback peer choice, metadata and cancellation, 15 December 2026

This follows [the earlier startup comparison](2026-12-15-startup-recovery.md). It covers [V2-2057](https://linear.app/autonominetwork/issue/V2-2057). The two SDK packages below are development builds with the same version string as the registry package. Identify them by revision and digest.

| Component | Revision or SHA-256 |
| --- | --- |
| [ant-client production code](https://gitlab.com/autonomi/ant-client/-/merge_requests/20) | `0e4ed6c7118e7a9071ab56bf747e0287dcb8800a` |
| ant-client with subsequent test-only isolation | `13ae76f15334aedb9244d20e0503df054b98baed` |
| SDK implementation before this report | `cee942971a4ff9884e19150a40d8e51a46a43368` |
| SDK WASM | `cd9820ec2727496d5d63483b86153694c9e752af3dd0f750e8fd296f9d191b7f` |
| Prior SDK | `9eda13a06e3b24d33e50bf2a07ca7024dd0025d8` |
| Prior SDK WASM | `6d9f96c957b96dce9538a5ea7dfbbc527c03a0752c97a1bc4552e3f9bc5681c5` |
| Registry 0.1.5 WASM | `eea59cc4c493308242e3bcce004fe9c4937df3f1b15cf36ec04e1e25d4ab1ebf` |
| Extension | `873cbeb0edbb471208d2159bb76401b698fdb36d` |
| Loopback ant-node | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |

## First peer and seek diagnostics

An instrumented build of the prior reader recorded the time each attempted record lookup began, when it acquired its session and when it received a response. Each of six rounds used the same full manifest for all three variants in rotated order. The first successful peer was identified from the successful response for that record. Matching a seek used the first interior read near the midpoint, excluding a possible outstanding pull near the beginning.

| Startup policy | First header attempt succeeded | First tail attempt succeeded | Median first frame | Median seek |
| --- | ---: | ---: | ---: | ---: |
| Existing immediate selection | 0/6 | 0/6 | 4.85 s | 3.56 s |
| Wait for lookup evidence | 3/6 | 0/6 | 6.44 s | 2.94 s |
| Also restrict early candidates to three once a full group is known | 3/6 | 0/6 | 6.85 s | 7.92 s |

The stricter variant reduced median tail attempts from four to two but failed to select the first successful tail peer in any round. It also affected the existing discovery dial shortlist. Both experimental policies were rejected. There is no new minimum-distance threshold, cache or proactive connection.

The three slowest seeks on the restrictive variant took 16.29, 15.27 and 12.34 s. The first two spent 12.37 and 11.58 s between session admission and receipt of the winning response. The third spent 10.01 s before attempting the winning peer. These intervals include local scheduling, remote processing and transfer. They do not identify a single network cause. In the immediate variant, a median of two further GET attempts after the first midpoint read belonged to lookups started beforehand. The trace alone cannot show whether those attempts slowed a seek.

## Changes retained

A browser reader defers the wider sequential window when a media lease is waiting for the last record alongside the header. An interior jump retires speculative work outside the new position and successor, preserving outstanding demand. An old lease completing late cannot restart its former successor. Sent requests may still drain. The SDK asks the page to withdraw one block through the existing private reply port on cancellation, abort or expiry. The extension separately uses a per-pull ID across the offscreen boundary. Ordinary and exact download paths retain their range contract.

## Uninstrumented comparison

The SDK comparison used Chrome for Testing 153.0.8010.12, standard connection limits, two public videos with matching full DataMaps, six counterbalanced rounds and fresh profiles on one connection. It compares the prior local SDK (9eda13a, core e07b768), the revised local SDK (cee9429, core 0e4ed6c) and the live Ants Tube player. The SDK comparison excludes the extension UI.

| Median over six runs | Prior SDK | Revised SDK | Ants Tube |
| --- | ---: | ---: | ---: |
| First frame | 6.47 s | 4.83 s | 5.04 s |
| First range headers to loaded metadata | 4.94 s | 3.36 s | 2.12 s |
| Midpoint seek to frame | 3.31 s | 3.67 s | 1.96 s |

Within rounds the revised SDK started sooner than the prior build in 4/6 pairs (median change −784 ms). Seeks split 3/6 (median change +112 ms). Against Ants Tube it won 3/6 starts (+141 ms) and 1/6 seeks (+1,943 ms). No new waits were observed in the six seconds after any seek. The results are sensitive to the file and peer availability. They do not establish a general speedup or predict long-session reliability.

The 384,666,139 and 467,248,293 byte files used full DataMaps of 10,023 and 12,277 bytes. The harness compared their SHA-256 digests with the watch responses for the same titles. It checked the midpoint byte offset, duration and video dimensions across each round. Each SDK served its own worker and WASM. The site used its live watch page. Each title appeared three times per player and each player ran first, second and third once per title. All 18 runs were retained.

Median seek for title A moved from 1.93 to 3.90 s, compared with 1.64 s on the site. Title B moved from 5.27 to 3.41 s, compared with 2.79 s on the site. Do not treat this as a consistent seek improvement. A second connection was unavailable. Repeat the same matrix on another network before changing shared selection or timing again.

## Ordinary reads

For ordinary reads, 64 paired trials per API and comparator alternated order against a mock encrypted WebRTC peer. The revised public reader took 0.96% longer than npm 0.1.5 and 0.66% longer than the previous local SDK by median paired elapsed time. Raw WASM measured +0.65% and −1.00% respectively. Each trial made eight GETs and verified all five ranges byte for byte. These local controls do not measure throughput on an independent network.

The controls reversed module initialization in the second batch, alternated trial order and excluded three warmup cycles per batch. Median paired process CPU changes were +0.42% for the public reader and +1.54% for raw WASM versus npm 0.1.5. Against the previous SDK they were +0.84% and −0.58%.

## Build and verification

Run the following with a clean checkout of the production core revision above in ANT_CLIENT_DIR. The development build uses the browser and staged-record features. Release verification against main remains pending until the core changes land.

```sh
RUSTUP_TOOLCHAIN=1.99.0 PYTHON=python3.11 ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run check
npm run build:examples
npm pack --pack-destination "$OUTPUT_DIR"
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

All 288 SDK tests, the example build, packaging, ADR checks and 52 PR checker cases passed. The cancellation tests use a real MessageChannel between the standalone worker script and the page bridge. They cover response-body cancellation, request abort, deadline expiry and a second pull for identical bytes.

The ant-client suite passed 1,012 native library tests with one existing ignore and 289 browser WASM tests. Five Chromium checks ran on a seven-node isolated devnet with Anvil using production browser bindings and the built SDK example. The local browser harness included an SDK playback check. The extension passed 113 tests against both npm 0.1.5 and the development package. A separate Chrome smoke test checked the packaged WASM digest, HTTP 206 ranges, first frame and midpoint frame for both full manifests. The first frames took 9.07 and 3.91 s and the seeks took 2.62 and 4.98 s. These two smoke runs are outside the paired comparison.
