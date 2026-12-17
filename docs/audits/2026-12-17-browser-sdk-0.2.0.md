# Browser SDK 0.2.0 release checks, 17 December 2026

[SDK d1516fc](https://github.com/WithAutonomi/ant-browser-sdk/commit/d1516fccb8648f7fdf5d0467019a7eb80684dd83)
combines the [playback changes](2026-12-17-playback-lifecycle.md) with
[multi-file uploads](2026-12-16-merkle-batches.md). Both sets of core changes
are now on [ant-client main at 645ed9e](https://gitlab.com/autonomi/ant-client/-/commit/645ed9e902a859fb8a460a3453f014e2c54ae226).
The SDK uses one clean build from that revision with `browser-wasm` and
`browser-staged-records` enabled. The earlier branch builds are historical.

## Build and package

The build used Node.js 22.23.1, Rust 1.99.0 and wasm-pack 0.15.0. To rebuild
the WASM after main advances, set `ANT_CLIENT_REF` to the revision above.
The original sync used the default GitLab main checkout.

```sh
RUSTUP_TOOLCHAIN=1.99.0 PYTHON=python3.11 npm run sync:wasm
npm ci
npm run verify:wasm
npm run check
npm run build:examples
npm pack --dry-run
npm pack --pack-destination "$package_dir"
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

Provenance, licence checks, type checks, all 312 tests, five example builds,
packaging, ADR governance and 52 PR checker tests passed. A clean consumer
imported the tarball and checked the reader and batch methods. The package
and the built demo used the same WASM. The measured SHA-256 values were

| File | SHA-256 |
| --- | --- |
| WASM | `a8cbba84d7288d97238cd87985add1f4aafeae488181f3cddaef91ef5ffaf3fc` |
| ant-client Cargo.lock | `e036c608af22a0d4a3f218a895c58c84769f0275adbfe30b4b50a2772abb7fd3` |
| Third-party notices | `7b900565884e4f2836387a24e76b697be580fd32af5f1a6f563f30ac7d6fd796` |
| Local npm tarball | `6915c141c0a3784c56c563e776dbaa60fb735aa996f645927c39b58f5b51aac6` |

An isolated copy of [extension aee0f67](https://github.com/WithAutonomi/ant-browser-extension/commit/aee0f67339cc4305d0b38bf3f6aeeb746530d2df)
passed `npm run check` (139 tests) and `npm run package` after `npm ci` and
`npm install --no-save --ignore-scripts <tarball>`. This left the extension's
release dependency unchanged. Its `^0.1.5` range excludes 0.2.0.

## Browser checks

The isolated devnet used node revision `26129a2611cac08f9f53a557f91fb8806b40a1cc`.
The node build and launch commands were

```sh
RUSTUP_TOOLCHAIN=1.99.0 cargo build --locked --bin ant-devnet --features test-utils
./ant-devnet --nodes 20 --data-dir "$temporary_dir" --base-port 33000 \
  --webrtc-direct --webrtc-direct-base-port 34000 --public-file fixture.webm \
  --serve-port 35000 --enable-evm
```

Playwright 1.62.1 ran four checks in Chromium 151.0.7922.34 with one worker
(`CI=true npm test -- media.spec.js merkle.spec.js` in a temporary harness).
The all-in-one build ran on port 35175 and the [batch test](2026-12-16-merkle-batches.spec.mjs)
ran against the extracted package on port 35173. All four passed.

- The all-in-one demo played a 640 × 360 WebM. After seeking to 55%, the
  displayed frame was at 3.96 s of 7.16 s. This is a media timestamp.
  A `bytes=131072-655359` request returned HTTP 206 and matched the original
  range. With the native save picker disabled, the full download matched all
  892,912 bytes (SHA-256 `1be2cdb06e4848f98b04b296a5a5f464f5b0007e8af315b09ed37b499c37cb79`).
- The public batch (17 files, 68 records) and private batch (23 files, 69
  records) each used one Merkle payment. A forced candidate lookup timeout
  in a second public batch led to two groups of 64 and 4 per-record quotes.
  Each case verified file order, visibility, downloaded bytes and zero pending
  recoveries. All payments ran on local Anvil chain 31337.

The devnet and Anvil stopped after the run. These checks cover local browser
behavior only. They do not measure public network performance, mainnet costs
or the native save picker. The [core audit job](https://gitlab.com/autonomi/ant-client/-/jobs/19091970470)
reported existing advisories for `crypto-bigint` 0.5.5 and `curve25519-dalek`
4.1.3. The playback follow-up left the core lockfile unchanged.

## Release decision

With `v0.2.0` absent, the local `scripts/release-decision.sh` check selected
`publish=true` and `dist_tag=latest` for a simulated push to main. A manual
workflow dispatch selected `publish=false`. The package version changes the
public API by adding media and batch methods. The actual release requires a
merge to main and successful publication.
