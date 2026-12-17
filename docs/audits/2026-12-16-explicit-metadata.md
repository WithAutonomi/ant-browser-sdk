# Playback seeks and metadata reads, 16 December 2026

A seek into the last record used to leave the previous window running.
A metadata read that started one record earlier could instead displace the
header. The caller now identifies metadata explicitly. The Rust reader owns
the playback cursor, request priority and cancellation.

## Builds

| Component | Revision or SHA-256 |
| --- | --- |
| SDK source before the WASM sync | `c2a69940147606e9190ce5b53322598adf55fff9` |
| ant-client | `7ce4dbdc6e65cde22afeee9176b0e4a27092e7c8` |
| Production WASM | `7b208cdd44bf80e68d560e24d6a557609426ef65113ddeb1a188fbe7930b7d3c` |
| Local SDK tarball | `b494515ae43f63a575349e4d3703e0df14ce42eaaad91b914bdea24e1233ef8b` |
| Extension playback source | `b4668ea71deb471d21d287be8692db341d9a758b` |
| Extension ZIP | `eb9dc8a6b59e397e6ef088cc2bcba78fe6f0c0580927b25a0cc324b2bb309b7c` |

The previous [seek progress audit](2026-12-16-seek-progress.md) covers
response tracking. The control here used SDK reader code at `bb7c4aa`
with the production core built separately at `41554d4`. Both runs used
an encrypted mock WebRTC peer and the public reader wrapper.

## Reproductions

- Start with two contiguous 1 MiB pulls from a twelve-record file. Delay
  records 1 through 8 by 450 ms and seek 24 KiB into record 11. Check two
  more 1 MiB pulls byte for byte and let 2.5 seconds of simulated time pass.
  Both runs started with requests for records 0, 1 and 2. The old reader
  requested six obsolete records (3 through 8) after the seek. The updated
  reader requested only record 11. A control seek into record 10 still
  fetched 10 and 11.
- Prime five full records followed by a short final record. For final lengths
  of 32,768 and 65,535 bytes the old reader requested records 0, 4 and 5,
  then waited for the next pull to request 1. The updated reader requested
  1 during priming, then expanded the window on the next contiguous pull.
  Final lengths of 65,536 and 131,072 bytes retained their earlier behavior.
- Cancelling an index read after the header adopted its pending fetch
  initially dropped the successor. Tracking read-ahead interest separately
  kept the single GET alive. Additional production checks exercised late
  header completion and abort, cancellation in both arrival orders on a
  shared record, contiguous metadata alone, invalid bounds and exact reads
  across a record boundary.

## Validation

- Built with `ANT_CLIENT_DIR` pointing to the clean GitLab branch checkout
  and `npm run sync:wasm`. The core passed 1,017 native library tests
  with one ignored helper and 312 generated WASM tests. The regressions
  are in `ant-core/wasm-tests/download.test.mjs` and the native reader tests.
- `npm run check` passed 298 tests. `npm run build:examples` built five
  examples. `npm pack --dry-run` and `npm pack --ignore-scripts` succeeded.
  ADR checks and all 52 PR checker cases passed.
- Replaced the installed SDK in an isolated extension checkout with that
  tarball. `npm run check` passed 116 tests. `node scripts/upgrade.mjs`
  preserved the preference across the upgrade from 0.2.2. `npm run package`
  succeeded and the bundled WASM matched the SDK byte for byte.
- `npm run verify:wasm` correctly rejected the unmerged ant-client revision.
  Rebuild from GitLab main after merge and repeat the release checks.

## Public network

Chrome for Testing 153.0.8010.12 loaded the unpacked extension in a fresh
profile for each run. Each link included the full DataMap. After 2.3 seconds
of playback the test sought to the target, waited for a displayed frame within
one second of it and observed playback for up to six seconds or the end.

| Video | Target | First frame | Seek to frame | Waiting events after target frame |
| --- | --- | ---: | ---: | ---: |
| 1280 × 720 | Midpoint | 7.223 s | 4.762 s | 0 |
| 1440 × 2560 | Midpoint | 4.722 s | 2.342 s | 0 |
| 1280 × 720 | 1.6 s before end | 10.905 s | 9.135 s | 0 |
| 1440 × 2560 | 1.6 s before end | 6.599 s | 5.924 s | 0 |

Both near-end runs played through the end. Frame times alone cannot
identify the underlying record or quantify the bandwidth saved. The
request counts above come from the controlled peer. These four live runs
on one connection have no paired control and establish no general speedup.
The local devnet stayed off, so there is no pinned node revision for this
check. Public peers can run different versions.
