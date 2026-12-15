# GitLab source verification for release WASM

This check supersedes the release status in the [playback review](2026-12-15-playback-review.md). The playback code and the bundled WASM are unchanged.

At SDK commit `84c8316976add6703b87415d1103bb705c02aa36`, both the default sync and the release check use [ant-client main on GitLab](https://gitlab.com/autonomi/ant-client/-/tree/main). Verification checks the recorded source, clean status and hashes, then fetches the branch's commit history into a temporary bare repository. It accepts the tip and any ancestor. A failed fetch stops verification.

## Results

| Input | Result of `npm run verify:wasm` |
| --- | --- |
| Clean GitLab main build at `9d1febe2487215f7f471b0dc0195522f81bc1f0c` | Passed without an API token |
| Playback build at `b3d9912a85fb1ec7de41210ea9f494f3d4e0d0c4` | Rejected because the commit was outside GitLab main |
| Prior GitHub build at `458c7175490e6934a5501e51ff1d80d784f27564` | Rejected because the recorded repository was GitHub |

The first run used an isolated SDK copy with `ANT_CLIENT_DIR` and `ANT_CLIENT_REF` unset. The licence generator used authenticated GitHub access for third-party notices after reaching the anonymous rate limit.

```sh
RUSTUP_TOOLCHAIN=1.99.0 PYTHON=python3.11 npm run sync:wasm
env -u GH_TOKEN -u GITHUB_TOKEN npm run verify:wasm
```

The main build produced WASM SHA-256 `ca3d9619a1b6bc75193a38ba49bc3e3a7936c168fb89dbb873023daabf95bc37`. This was a control for the release scripts. The SDK draft keeps the playback build tested in the earlier review. After [ant-client !20](https://gitlab.com/autonomi/ant-client/-/merge_requests/20) lands, rebuild the bindings from GitLab main and rerun verification and playback checks before publishing.

On the SDK draft, `npm run check` passed all 296 tests. Local Git fixtures covered the main tip, ancestors, an unmerged branch with a tag named main, an unknown revision and a missing main branch. All five example builds, the dry run of npm pack, ADR governance and the 52 PR checker cases passed.
