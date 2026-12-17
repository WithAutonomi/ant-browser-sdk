# Playback lifecycle review, 17 December 2026

[SDK 996f0b9](https://github.com/WithAutonomi/ant-browser-sdk/commit/996f0b939751feebd779758491b42d820b6af204) rejects missing WASM reader and staged upload exports before
initialization. A rejected module leaves initialization available for a retry.
Closing a reader now rejects an outstanding `primePlayback()` with the same
abort reason as a shared playback read. Network failures during priming remain
best effort.

## Builds and checks

The [extension at aee0f67](https://github.com/WithAutonomi/ant-browser-extension/commit/aee0f67339cc4305d0b38bf3f6aeeb746530d2df) uses the SDK
commit above in its preview. The [package workflow](https://github.com/WithAutonomi/ant-browser-extension/actions/runs/50107047669)
produced both ZIPs. All 33 entries of each matched the corresponding clean
local build. The release lockfile still uses SDK 0.1.5.

- The preview uses [GitLab main at 9ea7901](https://gitlab.com/autonomi/ant-client/-/commit/9ea790100a2d700fca7c38d1f006d13af3935a62)
  with WASM SHA-256 `052844d6f8d4393b8c86d65ded87d2ca0f7cd105e399ba1a5dc46e18d42ba9a3`.
  The main ancestry and licence checks passed.
- A separate local build used [ant-client 62da23e](https://gitlab.com/autonomi/ant-client/-/commit/62da23e2dacec8c281d80ebd03c63ac8bd073b0b)
  from [!24](https://gitlab.com/autonomi/ant-client/-/merge_requests/24), with WASM SHA-256
  `8c9f482ef4edecbfa7c4c76e265b4eec31d7abb0e5587e0e8ab6bfe618a546fd`. It preserves pending
  playback when concurrent exact reads finish or are cancelled. This build
  is for integration testing. After the MR merges, resync the SDK from main,
  verify it and advance the extension preview pin.
- Both SDK builds passed 307 tests. The main build passed the five example
  builds, packaging, ADR checks and PR template tests. Each extension build
  passed type checks, 139 tests and packaging, including the published SDK
  configuration. Both playback ZIPs contain the corresponding SDK binary and
  licence notices byte for byte.
- The core change passed 356 WASM tests and 1,032 native library tests with
  one ignored helper. All four production browser integration tests passed
  using seven local nodes at `26129a2611cac08f9f53a557f91fb8806b40a1cc`
  and a temporary Anvil chain. The test processes shut down afterward.

The SDK checks used Node 22.23.1. Run the following in a clean SDK checkout,
using a separate checkout with `ANT_CLIENT_DIR` set for the draft build.

```sh
PYTHON=python3.11 npm run sync:wasm
npm run check
npm run build:examples
npm pack --dry-run
npm run verify:wasm
```

Release verification requires main ancestry. In the extension checkout,
install the packed SDK over `npm ci` with `npm install --no-save --ignore-scripts`,
then run `npm run check` and `npm run package`.

## Live playback

Chrome for Testing 153.0.8010.12 used a fresh profile for each full-DataMap
manifest. We checked the frame displayed after a midpoint seek and watched
the next six seconds for waiting events. Each row is a single smoke test.
These measurements do not establish a performance difference.

| Core | Video | First frame | Seek to frame | Waiting events |
| --- | --- | ---: | ---: | ---: |
| GitLab main | 1280 × 720 | 5.738 s | 3.175 s | 0 |
| GitLab main | 1440 × 2560 | 4.042 s | 1.837 s | 0 |
| Draft !24 | 1280 × 720 | 7.055 s | 1.576 s | 0 |
| Draft !24 | 1440 × 2560 | 3.677 s | 1.768 s | 0 |
