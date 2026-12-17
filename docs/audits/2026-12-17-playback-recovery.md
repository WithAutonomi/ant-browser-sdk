# Playback recovery, 17 December 2026

The shared reader now tracks a peer until a cancelled response finishes
draining. During playback an authenticated endpoint can become available
before its routing response arrives. The transport still verifies record
contents. A warm reader can race an idle connected holder at three quarters
of the usual delay if a partial reply has stopped and at least 1 MiB is left.
The limit remains two simultaneous requests per record.

## Build and verification

The SDK source before sync was `1cd2f595200698711e996ddf885843cddfd864be`.
The clean [ant-client build](https://gitlab.com/autonomi/ant-client/-/commit/c0a198d9841b95b3f0fdea84f2f789d0328f7b2a)
includes GitLab main at `3b9615c961c0aa45de7c36a828e243ce14b75cb3`.
The WASM SHA-256 is `ad3f2251346835464e6edd36615e74b9ebb4ee9651be1117b267efc6dcaa3589`.
The generated source record contains the lockfile and licence digests.
This branch build cannot qualify for release until its source revision
is reachable from ant-client main.

With Rust 1.99.0, wasm-pack 0.15.0 and Node 22.23.1, the sync and SDK
checks passed, including 298 tests and all five example builds.

```sh
PYTHON=python3.11 ANT_CLIENT_DIR="$ANT_CLIENT_DIR" npm run sync:wasm
npm run check
npm run build:examples
npm pack --dry-run
python3.11 scripts/adr-governance.py
python3.11 .github/scripts/test_check_pr.py
```

## Live comparison before merging main

The comparison used the same SDK JavaScript and service worker with two
local WASM builds based on ant-client `7ce4dbd`. The updated production
source was subsequently committed as [8348350](https://gitlab.com/autonomi/ant-client/-/commit/83483501d94152599e13e9d06d861800eac54aab).
The baseline included the peer-priority changes alone.

| Build | WASM SHA-256 |
| --- | --- |
| Priority only | `5460b502e5ead7db50eb22806c7ced2a57e719dc0fa0cee71aea0eca188ad86b` |
| Priority, earlier discovery hints and partial races | `71f5f6b7f459ab64ed8b0588bfa184f5786a2150b418ea423191434816a20d7a` |

Chrome for Testing 153.0.8010.12 used fresh profiles and full embedded
DataMaps. There were six pairs per video on one internet connection, with
each build going first three times per video. The player sought to the
unbuffered midpoint after 2.3 seconds of playback. The harness observed
six more seconds after the first frame at the target. Node revisions on
the public network were unknown. No private testnet was started.

| Median | Priority only | Updated |
| --- | ---: | ---: |
| Startup | 6.05 s | 6.05 s |
| Seek to first response bytes | 4.18 s | 3.10 s |
| Seek to displayed frame | 4.27 s | 3.17 s |
| Seek including subsequent waits | 4.27 s | 3.48 s |
| Total received per launch | 60.3 MiB | 62.7 MiB |

The update won 9 of 12 seeks and 8 of 12 including waits. One updated
launch paused again for 2.48 s. The slowest updated seek took 9.29 s.
This sample does not isolate individual policies or establish a universal
speedup. An encrypted mock with an idle alternate recovered a frozen
partial reply in 1.606 s vs 1.981 s. The healthy case stayed at 492 ms.
