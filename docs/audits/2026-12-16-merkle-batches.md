# Browser Merkle uploads and shared payment review

[SDK issue 16](https://github.com/WithAutonomi/ant-browser-sdk/issues/16)
reported a lookup timeout before the wallet appeared for 68 private records.
This audit covers the SDK 0.2.0 candidate on 2026-12-16.

## Revisions

| Component | Revision |
| --- | --- |
| SDK implementation | `117b3268b03987728ec4df1d9542c5826fa041ac` |
| ant-client, ant-core 0.17.0 | `bc1ecbd8d4249a8a3bd77d4075be8bf0be9eeade` |
| ant-node devnet | `26129a2611cac08f9f53a557f91fb8806b40a1cc` |
| Browser | Chromium 151.0.7922.34, Playwright 1.62.1, macOS |
| WASM SHA-256 | `14f82cd2812f63c2482bb2efb54d199909955d605582386ec08019ef0223e251` |
| Local npm tarball SHA-256 | `62ab11cceca60b5943a6953bea707513490e39d0be3cd15525d1044b983837cc` |

The [source record](../../src/wasm/source.json) includes Rust 1.99.0,
wasm-pack 0.15.0, the Cargo lockfile hash and the licence notice hashes.
The clean development checkout enabled `browser-wasm,browser-staged-records`
with default features off.

## Mainnet payment review

One Chromium run used the default mainnet seeds, three synthetic files of
10, 60 and 200 MiB, private visibility and automatic payment mode. Each file
contained random bytes. Both payment callbacks stopped immediately on review.
The client authenticated a bootstrap node in one second, reached candidate
collection at 193 seconds and filled the last of 16 pools at 713 seconds.
The Merkle callback received one plan with 16 pool hashes. No wallet was
connected and no transaction was signed or sent.

This run used the same ant-client revision compiled with Rust 1.96.1
(WASM SHA-256 `d2b7e0a5cee71d406b603112e39a124d9608dac940ede348be88ecfea1823147`).
The packaged build matches 0.1.5's compiler version. Both builds passed the
devnet scenarios below. One mainnet run cannot establish a success rate.
The wait for review was still nearly twelve minutes. Mainnet storage and
Brave remain unverified.

## Browser devnet

A local 20-node WebRTC Direct devnet used Anvil for settlement. Each input
was a new 4,096-byte file of random data. The test read each returned file
through the public SDK, compared every byte and checked file order, visibility
and the absence of pending recoveries.

| Input | Records | Storage payments | Result |
| --- | ---: | --- | --- |
| 17 public files | 68 | One Merkle payment | 17 files read back |
| 23 private files | 69 | One Merkle payment | 23 files read back, none in the public list |
| 17 public files with candidate lookup expiry | 68 | Per-record waves of 64 and 4 | 17 files read back |

The timeout case accelerates the 60 and 120 second timers only while collecting
candidate pools. Progress identified the failed pool and the switch to per-record
quotes. The test uses real quote validation, payment receipts and storage.
The built private-key demo also accepted 17 public files in a single selection,
reported a confirmed Merkle payment and returned 17 addresses. Its disposable
wallet was funded on the local Anvil chain.

### Repeat the batch checks

Use the SDK branch with this audit and clean checkouts of the Rust revisions
above. Set `SDK`, `ANT_CLIENT_DIR` and
`ANT_NODE_DIR` to their absolute paths. Install Anvil and the pinned Rust
toolchain. Use a host where the devnet ports 33000–33019, 34000–34019, 35000
and the Vite port 35173 are free. The first run may need to download Chromium.

```sh
cd "$SDK"
export RUSTUP_TOOLCHAIN=1.99.0
npm ci
ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run check
npm run build:examples
npm pack --dry-run
python3 scripts/adr-governance.py
python3 .github/scripts/test_check_pr.py

test "$(git -C "$ANT_NODE_DIR" rev-parse HEAD)" = "$(cat "$ANT_CLIENT_DIR/ant-core/browser-tests/node-revision")"
export ANT_NODE_DIR
work=$(mktemp -d)
cp -R "$ANT_CLIENT_DIR/ant-core/browser-tests" "$work/"
cd "$work/browser-tests"
cp -R "$SDK/dist" sdk
mkdir -p ../wasm-tests/pkg
cp sdk/wasm/ant_core* ../wasm-tests/pkg/
cp "$SDK/docs/audits/2026-12-16-merkle-batches.spec.mjs" sdk16.spec.js
python3 - <<'PY'
from pathlib import Path
import re
p = Path("start-devnet.mjs")
p.write_text(re.sub(r'"--nodes", "\d+"', '"--nodes", "20"', p.read_text()))
PY
npm ci
npx playwright install chromium
CI=true npm test -- sdk16.spec.js
```

The [Playwright test](2026-12-16-merkle-batches.spec.mjs) uses the SDK's public
entry points. Timers, Vite settings and the node count apply to the isolated
test environment only.

## Packaging and release

All 281 SDK tests passed. All five example applications built. The package
dry run, ADR governance and 52 PR checker cases passed. A clean consumer
installed the local tarball and imported both batch methods. The packaged
binary matched the recorded SHA-256.

`npm run verify:wasm` rejected the candidate because its Rust revision is
outside ant-client main. After [ant-client !22](https://gitlab.com/autonomi/ant-client/-/merge_requests/22)
lands, rebuild from main with
`ANT_CLIENT_DIR` and `ANT_CLIENT_REF` unset, verify the resulting artefacts and
repeat the browser checks before release. No package was published in this audit.
