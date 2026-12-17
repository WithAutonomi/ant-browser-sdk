# Playback review checks, 17 December 2026

These checks cover the fixes following the
[earlier playback comparison](2026-12-17-playback-recovery.md).
A short header in a file of up to 1 MiB now triggers a one-byte metadata
read at the end of the file. The MP4 index hint still applies. A complete
header needs no additional read.

The [SDK build](https://github.com/WithAutonomi/ant-browser-sdk/commit/d291ff922ce6f20d0f6fdfb4002c462d9699fa1d)
uses a clean [ant-client build](https://gitlab.com/autonomi/ant-client/-/commit/b3f7ee078867fd7cb9f0c27d65bf5ce74d784e35).
The WASM SHA-256 is `db9651648b1869f8e851305b4db186152399f694e0adb4a9ea1fec612002250c`.
The [source record](../../src/wasm/source.json) includes the build flags,
lockfile and licence digests. The same binary was present in the extension
ZIP built from the development package.

## Checks

The following checks passed with Rust 1.99.0, wasm-pack 0.15.0 and Node
22.23.1. The SDK suite ran 302 tests. All five examples built.

```sh
PYTHON=python3.11 ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run check
npm run build:examples
npm pack --dry-run
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

The [extension](https://github.com/WithAutonomi/ant-browser-extension/commit/3fc28c8e61f37e019de701f7d7885452b6e72134)
passed `npm run check` (126 tests) and `npm run package` in two clean
installations. One kept the registry lockfile at 0.1.5. The other installed
a tarball of this SDK without changing the lockfile. We compared the WASM
digest before opening the unpacked development ZIP.

## Live playback

Chrome for Testing 153.0.8010.12 used a separate temporary profile for
each manifest with a full embedded DataMap. We measured the first displayed
frame from opening the file and sought to the midpoint after playback began.
The seek ended on the first frame within one second of the requested media
time. We watched for further waiting events over six seconds.

| Video | First frame | Seek to frame | Playback advance after seek | Waiting events |
| --- | ---: | ---: | ---: | ---: |
| 1280 × 720 | 6.534 s | 1.537 s | 6.012 s | 0 |
| 1440 × 2560 | 3.772 s | 2.079 s | 5.981 s | 0 |

One run per file checks the packaged playback path. These samples cannot
establish a performance change. The public network supplied the peers, so
their revisions were uncontrolled. We used the current connection and
did not start a local testnet.

## Publication

`npm run verify:wasm` verified the local digests and rejected the feature
revision because it is outside GitLab main. After ant-client merges, sync
from main, rerun verification and repeat the package checks before release.
