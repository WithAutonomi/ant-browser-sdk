# Playback on GitLab main, 17 December 2026

[ant-client !20](https://gitlab.com/autonomi/ant-client/-/merge_requests/20)
merged at `9ea790100a2d700fca7c38d1f006d13af3935a62`. The merge has the
same tree as the approved head `dd2541da7d97ec1820636986064bda653f0a40f2`.
It includes the cancellation accounting fix made after the
[previous playback checks](2026-12-17-playback-review.md).

## SDK build

[SDK 6d10d3f](https://github.com/WithAutonomi/ant-browser-sdk/commit/6d10d3fb040d9843a803b6547db34382f6824bde)
was generated from a clean checkout of that merge. The WASM SHA-256 is
`052844d6f8d4393b8c86d65ded87d2ca0f7cd105e399ba1a5dc46e18d42ba9a3`.
The [source record](../../src/wasm/source.json) includes the build flags,
lockfile and licence digests.

The following commands passed with Rust 1.99.0, wasm-pack 0.15.0 and
Node 22.23.1. The checks included 302 tests and five example builds.
The release check verified the packaged binary and licence inputs and
confirmed that the revision is reachable from GitLab main.

```sh
PYTHON=python3.11 ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run verify:wasm
npm run check
npm run build:examples
npm pack --dry-run
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

## Extension playback

The [extension preview](https://github.com/WithAutonomi/ant-browser-extension/pull/2)
uses the pinned SDK commit. We installed the local tarball over a clean
extension installation with `npm install --no-save --ignore-scripts`.
Type checks, 126 tests and packaging passed. We compared the WASM and
both licence notices in the resulting ZIP with the SDK build byte for byte.
The extension lockfile still selects the published SDK 0.1.5.

Chrome for Testing 153.0.8010.12 opened the unpacked preview in a fresh
profile for each full-DataMap manifest. We sought to the midpoint and
checked the displayed frame and six seconds of subsequent playback.

| Video | First frame | Seek to frame | Waiting events after seek |
| --- | ---: | ---: | ---: |
| 1280 × 720 | 5.816 s | 1.325 s | 0 |
| 1440 × 2560 | 3.604 s | 1.906 s | 0 |

These are single live checks on one connection. Public peer versions
were uncontrolled. We did not start a local testnet or publish a package.
