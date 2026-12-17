# Streaming reads and metadata validation, 15 December 2026

## Tested revisions

| Component | Local revision |
| --- | --- |
| ant-client, including ant-core | `38b7bd003d00db3662fcc1781bfb8b736f49724c` |
| ant-browser-sdk implementation | `d432f37620aec980c63d9092258290701d299c62` |
| ant-browser-extension | `5eb172527a3617d3f7b4234769954de25c8f38a7` |
| ant-node devnet | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |
| Packaged WASM SHA-256 | `c8a21083813062f916f9445463cbf860f5eb0cc8f6920656431aaac938adc397` |

The baseline is the previous local playback build of the same three
projects at `a563a761f1e91404fb1085de0831de65511280de`,
`46b6f44d9f887565fc3c77a750d40e2745b54b4a` and
`a5ee2a089ed9e99cba269ac92b4047646cdd74d0` respectively.
Both SDK tarballs have development version 0.1.5. A registry install of
0.1.5 still provides the original exact reader. This WASM build is from a
clean local feature branch. Release verification requires a build from a
commit on ant-client main.

## Functional checks

With Node.js 22.23.1 and Rust 1.99.0 the following passed.

- In ant-client, `cargo test --locked -p ant-core --lib` passed 1,011 tests.
  The existing ignored daemon helper process remained ignored. Native and
  browser Clippy passed with warnings denied.
- In ant-core, build the test package with
  `wasm-pack build --target web --out-dir wasm-tests/pkg --release . --no-default-features --features browser-wasm,test-utils --locked`.
  Inside wasm-tests, `node --import ./setup-wasm.mjs --test --test-concurrency=3 ./*.test.mjs`
  passed 278 tests including last-waiter cancellation and concurrent leases.
- In the SDK, `ANT_CLIENT_DIR=/path/to/ant-client npm run sync:wasm`,
  `npm run check` (285 tests), `npm run build:examples` (five apps),
  `npm pack --dry-run`, `python3 scripts/adr-governance.py` and
  `python3 .github/scripts/test_check_pr.py` (52 cases) passed.
- In the extension, `npm run check` passed 111 tests with both the locked
  dependency and the local tarball. `npm run e2e` passed the upgrade check
  and all 12 Chromium checks. One live 611,984,394-byte MP4 took 22.4 s to
  seek on first playback. `npm run package` produced a Manifest V3 ZIP with
  the same WASM as the tarball.
- The Chromium browser-tests suite ran against seven local nodes with
  `ANT_NODE_DIR` pinned as above, Anvil and a seeded WebM. A scratch copy
  of the harness built ant-devnet with `--locked --features test-utils`,
  served the SDK all-in-one example and ran `npm test`. All five tests
  passed. The example decoded video, matched the requested 206 slice by
  SHA-256 and downloaded a byte-identical file. The headless test used
  the download fallback. The SDK WASM excludes test-utils.
- A separate seven-node loopback run used QUIC and a deterministic
  25,165,953-byte file. The native streaming reader matched every block
  across forward and backward seeks, a complete pass and EOF (51 nonempty
  blocks). The probe used the same pinned node binary.

## Ordinary reads

Each test compared the previous playback and current build on one mock
WebRTC peer. Two batches reversed module order. Each excluded three warm-up
pairs then ran 32 recorded pairs, alternating the first build. Every trial
opened a fresh client, verified five byte ranges against the original and
sent eight GETs. Positive changes indicate additional time.

| Path | Previous median | New median | Median paired elapsed change | Median paired CPU change |
| --- | ---: | ---: | ---: | ---: |
| Raw exact WASM reads | 219.84 ms | 219.70 ms | −0.06% | +0.29% |
| Public SDK reader | 225.50 ms | 226.33 ms | +0.90% | +0.61% |

This measures local overhead on a single workload. Some SDK builds and
checks overlapped these trials. Differences at this scale may be noise.

## Isolated request racing

`cargo test --locked -p ant-core --lib streaming_race_benchmark` exercises
both Rust retrieval engines under a virtual clock. With an 8 s primary,
the second peer completed the native request in 350 ms versus 600 ms and
the browser policy in 1.9 s versus 3.4 s. The primary at 300 ms on native
triggered a redundant GET with no time saved.

For an independent wall-clock check the same packaged SDK and production
WASM opened two readers on one client. Each trial primed one cursor with
two verified network reads, then used either the fresh cursor (fixed
delay) or the primed cursor (adaptive delay) on an untouched last record.
Both authenticated peers had the record. Discovery was held pending. The
second GET, if dispatched, had a 400 ms response delay. Three trials per
arm per scenario verified the returned bytes and recorded actual GETs.

| First peer delay | Fixed median | Adaptive median | GETs fixed / adaptive |
| --- | ---: | ---: | ---: |
| 400 ms | 444 ms | 445 ms | 1 / 1 |
| 1,700 ms | 1,744 ms | 1,744 ms | 1 / 2 |
| 4,200 ms | 3,445 ms | 1,946 ms | 2 / 2 |

This isolates the delay effect with scripted peers. It cannot measure
contention on a shared uplink. Adaptive timing applies to foreground
streaming work. Ordinary reads retain fixed delays. All tests except the
specific WebRTC option checks used standard limits. No additional cache,
proactive holder preconnection or QUIC concurrency increase was enabled.

## Live Chromium playback

Chrome for Testing 153.0.8010.12 ran eight pairs on one internet connection.
Each title ran four times per build, twice in each order. Separate profiles
used the same full embedded DataMap for each pair. The harness checked
manifest checksums, byte offsets, dimensions and duration. It measured
first presented frame, then sought to the midpoint after 2.3 seconds of
playback and observed six more seconds after the first midpoint frame.
Both builds used standard WebRTC limits. A local QUIC test and a repeat
of the isolated racing test overlapped parts of this run.

| Measure | Previous playback build | New playback build |
| --- | ---: | ---: |
| Median first frame | 8.187 s | 8.371 s |
| Median midpoint seek | 4.762 s | 3.477 s |
| Median WebRTC bytes by first frame | 16,211,696 | 14,144,760 |
| Runs with a post-seek pause | 1 of 8 | 1 of 8 |
| Paused time across the eight windows | 3.053 s | 3.048 s |

Comparing each launch to its partner gives a median change of **+183 ms
to the first frame and +414 ms to seek**. Four pairs started faster and
three pairs sought faster. The separate seek medians above obscure that
five of eight paired seeks were slower. The first four pairs favoured
startup and the second four reversed that result. Median startup on title
A improved from 9.445 s to 8.658 s, while title B went from 6.222 s to
7.883 s. There is no consistent live speedup or change in pause frequency
in this sample. The live comparison combines multiple changes and cannot
attribute any difference to request racing alone.

Keep the expanded profile opt-in. Repeat on another network before
considering broader defaults. The tested implementation remains local.
