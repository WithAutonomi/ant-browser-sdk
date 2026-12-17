# Playback review follow-up, 15 December 2026

This follows [the full DataMap comparison](2026-12-15-playback-holders.md). It covers [V2-2057](https://linear.app/autonominetwork/issue/V2-2057) and the fixes made after that comparison. The earlier speed comparison with Ants Tube was not repeated for these revisions.

| Component | Revision or SHA-256 |
| --- | --- |
| [ant-client](https://gitlab.com/autonomi/ant-client/-/merge_requests/20) | `b3d9912a85fb1ec7de41210ea9f494f3d4e0d0c4` |
| SDK implementation before this report | `91de31e031d7a7a9d3b4b141e84b04f6fb9e2305` |
| [Extension](https://github.com/WithAutonomi/ant-browser-extension/pull/2) | `b4668ea71deb471d21d287be8692db341d9a758b` |
| Local ant-node | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |
| SDK WASM | `f71d259d494d974c0c030fad1a433732417e158229c527173e5c8f39549ad447` |
| Cargo.lock | `e036c608af22a0d4a3f218a895c58c84769f0275adbfe30b4b50a2772abb7fd3` |

## Reproductions

- A late cancellation discarded the successor of a completed seek. Restarting at byte zero also left the old window running. Both cases now preserve the current position. The restart test checks that an old window never expands to the next distant record.
- Two readers of one file issued a second GET when the leading reader cancelled or immediately closed. The new tests assert one GET when the other reader finishes, one GET when both cancel and zero active fetches after both cancel.
- Editing a reused options object changed how the SDK handled cancellation. Regression cases cover exact reads, media blocks, priming and sequential streams. Each operation now uses the original signal and reason.
- A delayed page check could evict a new player. Other regressions left a closed keepalive client idle or dispatched an abandoned legacy read after a slow open. The extension tests exercise each case.

## Checks

From the SDK directory with ANT_CLIENT_DIR set to the clean checkout above and OUTPUT_DIR set to an empty directory, the following commands passed.

```sh
RUSTUP_TOOLCHAIN=1.99.0 PYTHON=python3.11 ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run check
npm run build:examples
npm pack --pack-destination "$OUTPUT_DIR"
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

All 293 SDK tests passed. The sync included the browser and staged-record features. The Rust suite passed 1,012 native library tests with one existing ignore and 294 browser WASM tests. Formatting, ADR governance and Clippy with warnings denied passed on the relevant targets. The extension passed all 116 tests with the registry SDK and the development package.

The local harness ran the ant-core browser tests and the built SDK all-in-one example against seven isolated nodes and Anvil. The SDK check streamed and downloaded a WebM fixture. All five tests passed. The uninstrumented extension ZIP was loaded in a fresh profile for each of the two full manifests from the earlier audit. The harness checked the WASM hash, duration, HTTP 206 ranges and a rendered frame at startup and after a midpoint seek.

| Chrome for Testing | Video | First frame | Seek |
| --- | --- | ---: | ---: |
| 151.0.7922.34 | A | 5.68 s | 5.65 s |
| 151.0.7922.34 | B | 9.74 s | 5.82 s |
| 153.0.8010.12 | A | 9.44 s | 2.48 s |
| 153.0.8010.12 | B | 5.84 s | 3.35 s |

These four runs are compatibility checks on a single connection. The source metadata was corrected separately. The executable WASM and packaged extension files were compared after the final sync.

## Ordinary reads

Using the encrypted mock peer and five ranges from the earlier audit, the candidate ran 64 paired trials per API against the previous draft at `4e4fd8a8217df929dd57d92c52e16eba556d8651`. Every trial made eight GETs and verified every returned byte. Median paired elapsed time changed by +0.32% through the SDK reader and −0.44% through raw WASM. Median paired process CPU changed by −0.77% for both. The controls alternate order, reverse module initialisation between batches and exclude three warmup cycles per batch.

## Release status

The core branch includes compatible updates to serde_json, saorsa-pqc and fips204. The same RustSec database reported six findings on the previous lockfile and two on the new one. The two outstanding transitive dependencies are tracked on [ant-client !20](https://gitlab.com/autonomi/ant-client/-/merge_requests/20). No audit exceptions were added.

The local development package records the GitLab ant-client repository. The release gate still requires the configured GitHub main branch. As expected, `npm run verify:wasm` rejected the draft build and accepted the existing SDK main package in a clean control. Before publishing, the merged changes must be available on the configured release source and a fresh main build must pass the gate.

See the [GitLab source verification follow-up](2026-12-15-gitlab-release-source.md) for the updated release check.
