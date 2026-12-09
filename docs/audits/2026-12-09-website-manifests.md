# Website manifests: development validation

- **Date:** 2026-12-09
- **Change:** `Manifest.website` and `ManifestInput.website` (ant-client
  ADR-0009, Proposed), exposed from the shared core.
- **Status:** development evidence only. The WASM is a dirty local build and
  must be re-synced from `ant-client` main before any release.

## Revisions

- WASM source: `ant-client` main `1a76ee6`, merged with the unreleased
  `manifest-hardening` branch (`5b7ac29`) and the uncommitted website change
  from `feat/website-manifests`. `source.json` records it as dirty; WASM
  SHA-256 `2280e05cd0ddc90f95ccfdd6e99f72728203f54423b5ab058d1a221292032a9b`,
  rustc 1.99.0, wasm-pack 0.15.0.
- Nodes: `ant-node` main `f494fa91`, `ant-devnet` built with
  `--features webrtc-direct`: twelve nodes, three bootstrap, WebRTC Direct, and
  a local Anvil chain.
- Node.js 22.23.1; playwright-core 1.65.2; Chrome for Testing.

## Automated validation

- `npm run check`: build, TypeScript and **273 tests in 24 files passed**,
  including the new website test: the golden ADR-0009 bytes decode to
  `website: { index: "a" }`, `createManifest` produces the same bytes, a missing
  index and an unknown `website` field are refused with `INVALID_SOURCE`.
- The same golden bytes are pinned by ant-client's Rust format test, so the
  native and browser encoders agree.

## Real-browser evidence

The native CLI built from the same tree uploaded the Autonomi browser
extension's example site (`ant manifest create … --website --public`, then
`ant file upload website.ant --public`) and a test-only site, both paid with the
devnet's disposable wallet. The extension, built on this SDK, passed 15 of 15
checks against the devnet in Chromium: the address opens at the site's root,
stylesheet, fonts, images and a WebM video (played and seeked) load from the
site, directory indexes and redirects, root-relative links, `ant://` links
between sites, a typed `ant://<address>/<path>`, a 404 for a missing page, the
raw `.ant` bytes on download, and a plain file address still opening as the
file. Inline, external and `javascript:` scripts, an external image and a frame
were all blocked by the page policy.

## Limits

Correctness against local nodes, not mainnet; Chromium only. The release WASM
must come from a clean build of `ant-client` main once ADR-0009 lands.
