# Browser playback startup, 15 December 2026

This follows [the earlier adaptive playback comparison](2026-12-15-adaptive-playback.md). All builds are local. Each SDK archive has development version 0.1.5. Use the revision and WASM digest to distinguish them.

| Component | Final revision |
| --- | --- |
| ant-client including ant-core | `e07b768fd05e68cb5774c51d144eba0ec47ec155` |
| ant-browser-sdk | `9eda13a06e3b24d33e50bf2a07ca7024dd0025d8` |
| ant-browser-extension | `5eb172527a3617d3f7b4234769954de25c8f38a7` |
| ant-node on loopback | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |
| SDK WASM SHA-256 | `6d9f96c957b96dce9538a5ea7dfbbc527c03a0752c97a1bc4552e3f9bc5681c5` |

## Final policy

A new browser reader uses nearest-first speculation among eligible connected peers, keeps refusal handling and permits a backup at the ordinary three-second deadline even after discovery. Two successful foreground reads of at least 1 MiB enable owner-proven distance evidence, live-holder preference within the final group, and progress-aware timing. The reader chooses the policy once per record, including retries. Native selection and timing, ordinary reads, transport timeouts, integrity checks and the two-GET limit are unchanged. No cache or proactive peer connections were added.

Browser connection admission measures verified foreground transfers across the client. Before the second qualifying observation the ceiling is 32 setups in standard mode or 48 in expanded mode. Four slots stay reserved for required work. After the second observation new admission uses the adaptive allowance, starting at 24 or 32 respectively. Existing setups count toward that limit and are allowed to finish. A stream of only small records can stay in the initial phase. These limits apply while media is waiting.

For a warmed-up reader, a missing or incomplete frame length prefix allows a backup halfway through the measured delay. At the normal deadline the reader grants one more half-window only if the most recent half-window delivered at least as many bytes as remain in the length-checked encrypted frame. Overlapping encrypted responses use the ordinary delay because a fragment cannot be assigned reliably. A paused-clock test covers the case where a nearly complete transfer stops after earning extra time. Local admission and the availability of another peer still determine when a backup can run.

## Final comparison

Six rounds used fresh headless Chrome 153.0.8010.12 profiles and the same connection. For each of two public MP4s, the baseline SDK, final SDK and Ants Tube took each position once. The baseline was SDK `314ecbf` with ant-client `38b7bd0`. The two SDK pages imported the SDK directly and used full manifests with embedded DataMaps of 10,023 and 12,277 bytes. The browser harness checked each DataMap by SHA-256 against the site, verified duration, HTTP 206 and the midpoint offset, and measured presented frames. Timing started at navigation and at the midpoint seek. Ants Tube retained its own watch metadata, discovery and player. Unrelated site API writes were suppressed.

| Median or count | Baseline | Final | Ants Tube |
| --- | ---: | ---: | ---: |
| First frame | 7.77 s | 6.46 s | 6.05 s |
| Title A first frame | 10.67 s | 6.69 s | 5.70 s |
| Title B first frame | 5.08 s | 4.40 s | 6.82 s |
| Midpoint seek to frame | 2.02 s | 2.88 s | 2.81 s |
| First range headers to metadata | 6.18 s | 4.76 s | 2.88 s |
| New wait in the six seconds after seeking | 0/6 | 0/6 | 0/6 |

We also subtracted timings within each round before taking the median. A negative value favors the final SDK. The two tables answer different questions because the median of paired differences need not equal the difference of medians.

| Final compared with | Startup | Faster starts | Seek | Faster seeks |
| --- | ---: | ---: | ---: | ---: |
| Baseline | -2,271 ms | 5/6 | +435.5 ms | 3/6 |
| Ants Tube | +891.5 ms | 2/6 | -245 ms | 3/6 |

The first-frame penalty was absent in this batch. The final SDK won five of six starts against baseline, including all three for title A, and lost four of six against Ants Tube. Seeks were split evenly against each comparison. One seek on title A took 6.70 s. No run was discarded. These are small samples on one connection with variable peer availability and substantial concurrent host load. The results are evidence of recovery on these files. They cannot establish a general speedup or predict uninterrupted long playback. The largest remaining difference from Ants Tube was the interval between the first range headers and loaded metadata.

## Why the policy changed

A diagnostic build varied peer selection, progress-based and post-discovery racing, and dial admission independently in 32 fresh Chrome launches. The first peer missed all 64 initial head and tail reads. For the later of each pair of records, the median interval from read start until requesting the successful peer was 1,555 ms. Another 134 ms went to admission and connection setup. Readiness to decoded response took 1,997 ms and the first frame followed 433 ms after the later record. Medians need not add. The first miss can overlap discovery, so its duration is not a guaranteed saving.

Only one of 16 starts with racing enabled dispatched a backup before the first frame. The original request began 2,121 ms after navigation, the backup at 8,127 ms and the original supplied the record at 8,851 ms. The previous heuristic could defer a backup for six seconds if just 16 KiB arrived every half-delay. The trace shows that delay. It cannot tell us whether an earlier backup would have won.

The timer-only build (SDK `ccd7152`, ant-client `8aca747`) fixed that specific behavior. With real encrypted records, mock peers and a simulated clock, the trickling case completed in 3,005 ms compared with 6,002 ms on the previous adaptive SDK (`157816a`, ant-client `a7e6021`). A steady 5.2 s transfer triggered one extra GET. With a responsive second peer the read finished in 3,002 ms. Duplicated traffic remains a cost when a second peer loses.

The timer fix alone left a consistent startup penalty. Each row below is the median of within-round differences. Positive values mean slower than the pre-adaptive baseline.

| Test | Timer-only startup cost | Starts faster than baseline |
| --- | ---: | ---: |
| Eight balanced four-way rounds including the adaptive SDK and Ants Tube | +725 ms | 2/8 |
| Eight startup-only pairs in alternating order | +780 ms | 2/8 |
| Twelve three-way rounds with the delayed policy experiment | +744 ms | 4/12 |

In the last batch each title used all six orders of baseline, timer-only and experimental builds. The experimental build waited for two measurements before enabling additional selection, fragment monitoring and the dial gate. Its paired median startup was 76 ms faster than baseline (6/12 wins) and 1,459 ms faster than the timer-only build (7/12). The final build retains the hard ceiling and reserved slots even during startup. The final comparison above measures that implementation separately.

## Correctness and cost

The final production WASM passed nine encrypted-response checks on a simulated clock. With zero or one sample, silence triggered a backup after 3 s. After two samples, silence or an incomplete prefix took 1.5 s, a stalled fragment and a trickle took 3 s, and a healthy 3.4 s transfer completed with one GET. The cold 3.4 s case uses a second GET. A silent cold peer also waits 1.5 s longer than under the timer-only policy. These are explicit tradeoffs in returning to the earlier startup behavior.

In the ordinary-reader checks, 64 paired trials each compared the previous adaptive build with the final build in the public SDK reader and raw WASM. Each trial used fresh mock peers, alternated client order and verified the contents of five ranges. Module import order reversed halfway through. Three warm-up cycles per file were excluded. Each trial sent eight GETs. Median paired changes in elapsed and CPU time were −1.02% and +0.03% in the SDK, and −1.77% and −0.32% in raw WASM. There is no material slowdown evident in this workload. Native throughput and slower devices were not measured.

## Build and verification

- Rust 1.99.0, Node 22.23.1 and wasm-pack 0.15.0. In ant-client, `cargo fmt --all -- --check` used the installed default formatter. `cargo test --locked -p ant-core --lib` passed 1,012 tests with one existing test ignored. `cargo clippy --locked -p ant-core --lib --tests -- -D warnings` and `cargo clippy --locked -p ant-core --lib --no-default-features --target wasm32-unknown-unknown --features browser-wasm,browser-staged-records,test-utils -- -D warnings` passed.
- From ant-core, `wasm-pack build --target web --out-dir wasm-tests/pkg --release . --no-default-features --features browser-wasm,test-utils --locked` built the test client. In wasm-tests, `node --import ./setup-wasm.mjs --test --test-concurrency=4 ./*.test.mjs` passed all 287 tests on the final fixture. During test development, sequential read-ahead fetched the target before the mock could simulate a stall. The fixture now separates warm-up reads from the target and asserts it has never been requested. The same nine cases passed against the packaged WASM. Four timing-sensitive bootstrap tests failed earlier on the intermediate build under load and passed on rerun without changing limits.
- In the SDK, `ANT_CLIENT_DIR=/path/to/ant-client PYTHON=python3.11 npm run sync:wasm`, `npm run check` (285 tests), `npm run build:examples` (five apps), `npm pack`, `python3.11 scripts/adr-governance.py` and `python3.11 .github/scripts/test_check_pr.py` (52 cases) passed. The staged SDK output used for the live run matched the rebuilt package in all code and binary files. The final package records the clean core commit in source.json.
- In the Chromium browser-tests harness a scratch copy ran `npm test` with the SDK all-in-one demo, the pinned seven-node devnet, Anvil and a seeded WebM. All five tests passed, including frame presentation, a SHA-256 check of the requested HTTP 206 slice and a byte-identical download. The core-only module used `--features browser-wasm`. The SDK demo used the production `browser-wasm,browser-staged-records` module.
- In the extension playback checkout, `npm install --no-save --package-lock=false` used the local SDK tarball, then `npm run check` passed 111 tests. A clean archive of the same extension revision with that dependency tree ran `npm run package`. The extension ZIP contains the identical WASM. The ZIP SHA-256 is `abc67787746dc68013a4011bd8073d23395f90b228519ae2ada5d1b5a0dd135e`. Registry dependencies are unchanged. Release verification against main was not run.
- In a separate smoke test, two fresh Chrome profiles loaded the unpacked final ZIP. Both embedded manifests produced a presented frame, the correct duration and a service worker HTTP 206 response at the same midpoint byte offset as the comparison. Title A took 7.38 s to start and 2.47 s to seek, and title B took 4.63 s and 3.32 s. These two observations are excluded from the SDK comparison.
