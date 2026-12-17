# WebRTC seek progress, 16 December 2026

A canceled read can leave a partly received reply on the same ordered channel that the next seek uses. Previously the browser treated both replies as ambiguous and lost the progress signal used to decide when to ask another peer. Once an earlier frame has begun, its bytes can be separated from a single newly expected reply. The fallback stays conservative if more than one reply could begin next.

## Builds

| Component | Revision or SHA-256 |
| --- | --- |
| SDK source for both builds | `bb11b6496f1201fa5ffd7a65c95aa8e17a37027c` |
| ant-client control | `cdb69bc424e744001adb4f5bd87a74291d975f82` |
| ant-client candidate | `e80e0428eab5fdd4ba0a312aa0ef331bdfd6893c` |
| Control WASM | `417bc2eb1c3d8e5dcc4face41f0ab4128c2c9250a0da5b041372eb96262867b2` |
| Candidate WASM | `3cf120c642845533b9e38ccda49ad0853b3182f52ac5392852fcb3347e0e7028` |
| Candidate SDK tarball | `02203a27d089b7339a06a3a799359f4eb9ca09eb38ddfebb9ac0937509994182` |
| Extension playback source | `b4668ea71deb471d21d287be8692db341d9a758b` |
| Locally built extension ZIP | `cbac8ef8946e9ef7df8baebfae9f3926572ca38a153d3169963227b881ece49c` |

The previous SDK commit pins `b3d9912`. This sync also picks up the intervening cancellation, read-ahead and connection admission changes. Both live builds already include them to isolate the new progress handling. These are local development builds. A release needs a clean rebuild from a commit on GitLab main. The public npm package was outside this comparison.

## Controlled checks

- The encrypted mock WebRTC tests simulate time. With two earlier verified reads and an old response already one byte or 16 KiB into its frame, the silent seek sent a second GET at 1.5 s. The previous core waited 3 s. When neither reply had begun, both builds waited 3 s. A healthy 3.4 s target transfer behind an older partial reply used one GET instead of two. Tests also checked returned bytes.
- The 23 progress and multiplex tests passed. Running the four overlap cases against the prior core reproduced both delays and the redundant request. These are timings of the second GET. A real seek also needs a responding holder, a complete record and a displayed frame.
- The SDK was built with Node 22.23.1, Rust 1.99.0 and wasm-pack 0.15.0 using `ANT_CLIENT_DIR=/path/to/ant-client PYTHON=python3.11 npm run sync:wasm`. The generated lockfile checksum, licence inputs and outputs were verified. The release gate was left for a revision on main.
- `npm run check` passed 296 tests. `npm run build:examples`, `npm pack --dry-run`, `python3.11 scripts/adr-governance.py` and `python3.11 .github/scripts/test_check_pr.py` passed. The locally packed SDK in an isolated extension checkout passed `npm run check` with 116 tests, `node scripts/upgrade.mjs` and `npm run package`. The benchmark, SDK and extension ZIP contained identical candidate WASM.
- In ant-core, `wasm-pack build --target web --out-dir wasm-tests/pkg --release . --no-default-features --features browser-wasm,browser-staged-records,test-utils --locked` built the test variant. Running `node --import ./wasm-tests/setup-wasm.mjs --test --test-concurrency=3 ./wasm-tests/*.test.mjs` passed 303 of 304 tests. The queued lookup cancellation test observed two FIND_NODE requests instead of one. It passed three isolated runs and all 13 tests passed together in `lookup-reuse.test.mjs` without changes. The test uses wall-clock timers and the machine was heavily loaded. The cause of the one failure remains unconfirmed. Core formatting and ADR checks passed.

## Public network

The two SDK builds ran serially in eight pairs, four per public video. Each pair used the same complete embedded DataMap and a fresh Chromium 153.0.8010.12 profile per launch. Build order was balanced within each video. After the first frame and a 2.3 s delay, the script sought to the unbuffered midpoint and measured the first presented frame within one second of that target. It also checked the byte ranges, manifest and DataMap digests, dimensions and six seconds of subsequent playback.

The peers were on the live network. Their ant-node revisions are unknown. The local devnet stayed off at the user's request. These measurements cover one connection and two files under heavy host load. They cannot establish a typical speedup, a result against the public release, or a change to native throughput.

| Median across valid launches | Previous core | New core |
| --- | ---: | ---: |
| Seek to displayed frame, all eight pairs | 7.50 s | 3.54 s |
| Landscape seek, four pairs | 6.17 s | 3.44 s |
| Portrait seek, four pairs | 7.50 s | 3.84 s |
| First MiB read at seek position | 7.46 s | 3.46 s |
| First MiB returned to displayed frame | 91 ms | 91 ms |
| Cold startup | 7.66 s | 6.25 s |
| Data received per launch | 71.2 MiB | 72.9 MiB |
| Launches with a pause in the next six seconds | 0/8 | 0/8 |

All 16 launches validated. The new core was faster in seven pairs, with a median within-pair reduction of 3.56 s. In the remaining pair the landscape seek went from 2.54 s to 6.31 s. The large difference between builds exceeds the 1.5 s saved in the controlled backup case. Actual holder selection, transfer speed and system load varied. The live comparison cannot attribute the entire difference to this change. Received volume was lower in four pairs and higher in four.

A separate priority experiment delayed a successor on the target peer. It won two of six pairs on its own and three of eight with tracing and the progress fix. It was removed. The final change retains existing connection limits, cache behavior and request budgets.

## Chromium extension

Two additional fresh profiles loaded the unpacked extension built from the same package and opened the full manifests through the viewer. The landscape video displayed the midpoint in 1,745 ms and the portrait video in 1,655 ms. Both advanced about six seconds without a waiting event. These are individual integration checks, with no control extension. They are excluded from the SDK comparison.
