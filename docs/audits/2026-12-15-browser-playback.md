# Browser playback validation, 15 December 2026

## Scope and reproducibility

- SDK implementation `5c4e704a65eafd66417bdc5783fa486e8fb1707c` based on
  `7c545016555f1a351595f1ac428c394b08fc84d8`. The local package still has
  the development checkout's version number. The control uses npm 0.1.5.
- Clean ant-client build `a563a761f1e91404fb1085de0831de65511280de`
  based on `5b50edfaff47c6e034ab138e7f8614ac216374ae`.
  WASM SHA-256 `574940df98f4bcb565aa66987e8a946016adaeb166ca2e79c24e5cdd046f353a`.
  See [source.json](../../src/wasm/source.json) for build inputs and notices.
  This revision is local. Release verification requires an upstream main build.
- Seven local nodes at `26129a2611cac08f9f53a557f91fb8806b40a1cc`.
  Node.js 22.23.1. Live extension trials used Chrome for Testing 153.0.8010.12.
- Extension `a5ee2a089ed9e99cba269ac92b4047646cdd74d0` with the local
  SDK tarball, compared with `4e73b295f5d825c1e9d3f4398c680f927970e573`.
  A normal install of the locked extension still uses the published SDK.

```sh
ANT_CLIENT_DIR=/path/to/ant-client npm run sync:wasm
npm run check
npm run build:examples
npm pack --dry-run
python3 scripts/adr-governance.py
python3 .github/scripts/test_check_pr.py
```

All 276 SDK tests, five example builds, package dry run and governance checks
passed. The core passed the three targeted native tests, WASM Clippy with
warnings denied and 276 generated-binding tests. The extension passed
`npm run check` (109 tests) with each SDK, the Chromium upgrade test and
all 12 live checks in `npm run e2e`.

## Local network and ordinary reads

Ran `npm test` in a scratch copy of ant-core/browser-tests with the pinned
`ANT_NODE_DIR`. The devnet used `--locked --features test-utils` to seed a
3,791,375-byte generated WebM. The demo served the built all-in-one example
on loopback port 35175 using the SDK's production WASM. The four core tests
used browser-wasm alone. Chromium decoded a 640 by 360 frame, returned
HTTP 206 and the expected SHA-256 for bytes 1048576 through 2842352, then
downloaded a byte-identical file. The first run encountered a cancelled
native save dialog. Hiding the picker API in the headless test selected the
SDK's anchor download fallback. All five tests passed in that configuration.

In 64 paired trials against a mock WebRTC peer, each fresh client opened
the same generated file and read the header, an overlapping block, the
tail, the middle and a further range using exact reads. The two batches
reversed module order and excluded three warm-up rounds each. Every response
matched its input and every trial issued eight GETs. Median elapsed time
was 227.14 ms for the control and 227.34 ms for the candidate. Median paired
change was +0.29% in elapsed time and −0.43% in CPU time. This checks local
overhead on one workload. It cannot predict live peer latency.

## Extension playback

Each pair used a fresh profile per launch, the same full embedded DataMap,
the same MP4 size and a matching post-seek byte offset. Two videos ran
four times each with each build, alternating which build went first.
Start ends on the first presented frame. A midpoint seek follows 2.3 s
later. A pause counts a new waiting event over 100 ms after the first
midpoint frame, clipped to six seconds of observation.

| Final comparison | Control | Candidate |
| --- | ---: | ---: |
| Median first frame, video A | 8.45 s | 8.11 s |
| Median first frame, video B | 6.68 s | 5.02 s |
| Median first frame, all launches | 7.25 s | 7.80 s |
| Median midpoint seek, all launches | 3.23 s | 3.07 s |
| Runs with a post-seek pause | 3/8 | 1/8 |
| Total paused across the eight windows | 5.53 s | 1.17 s |

The candidate started sooner in six pairs. The median paired startup
difference was −777 ms. Pooling timings ignores pairing and gives a higher
candidate median. Seeks were slower in five pairs, with a median paired
difference of +772 ms and one candidate seek of 11.17 s. The earlier
prototype had zero pauses against five in eight pairs, but was slower
on video B. Keep those results separate from the final comparison.

These trials suggest fewer interruptions after seeking. Startup and seek
times remain variable. This sample covers one network and two files. It
does not isolate changes to individual scheduler settings or establish
a general speedup. Cache capacities were unchanged.

## Direct player comparison

In four additional pairs, each video ran once in each order against the
Ants Tube watch page. Each site response contained the same public DataMap
as the inline manifest. The site retained its own metadata, hints and peer
roster. We suppressed unrelated API writes. The two players ran serially.
A local rebuild and mock-peer check overlapped part of this comparison.

| Median | Ants Tube | Extension with local SDK |
| --- | ---: | ---: |
| First frame from navigation | 6.42 s | 7.24 s |
| Midpoint seek to frame | 1.38 s | 5.03 s |
| First HTTP range headers to loaded metadata | 1.52 s | 4.83 s |
| Open WebRTC connections at first frame | 84 | 28.5 |

The site started and sought faster in three of four pairs. Neither player
paused during the four six-second windows. HTTP response headers can precede
actual media bytes. The timing gap includes record lookup, retrieval and
browser processing. These observations cannot establish which caused it.

Repeating the 64 ordinary-read pairs with a fresh extension build gave
228.16 ms and 226.74 ms respectively, with a median paired change of
−0.37% and eight GETs per trial. Both batches used the same WASM binaries.
