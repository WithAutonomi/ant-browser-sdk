# ADR-0010: Share records with other readers of a file

- **Status:** Proposed
- **Date:** 2026-11-10
- **Decision owners:** Anselme
- **Reviewers:** Pending human engineering review
- **Supersedes:** none
- **Superseded by:** none
- **Related:** ant-node ADR-0026 (WithAutonomi/ant-node#262); WithAutonomi/ant-client#244; WithAutonomi/ant-protocol#50; saorsa-labs/saorsa-core#183; saorsa-labs/saorsa-transport#231; WithAutonomi/try#21

## Context

The SDK bundles ant-client's browser core. ant-client #244 adds the peer swarm
of ant-node ADR-0026: every download, stream and reader joins its file's swarm
room at the closest nodes that host rooms, meets the file's other readers over
WebRTC data channels, takes records they hold beside the nodes, never instead
of them, and sends them records it holds. Every record from a reader is checked
against its address; nodes stay the last seed, and nodes without rooms are read
as before. The core joins rooms on every read, with no switch to turn that off,
and adds `joinSwarm`, `swarmStats` and `swarmRoomStats` to its browser client.

Bundling that core turns sharing on for every application built on the SDK, and
the SDK must decide how to present it. Its release rule also applies: a release
ships only a clean build of a commit on ant-client main (`verify:wasm`), and
#244 has not merged.

## Decision Drivers

- Many readers of one file load the nodes holding it; readers that already hold
  its records can carry part of that load.
- Reads must not depend on peers: integrity checks, the node path and its
  limits stay as they are.
- Sharing has a privacy and bandwidth cost: a file's other readers learn that a
  browser reads it and see the public address its links come from, and the
  browser sends records to them. Finding a file's room sends its key to the
  nodes a lookup asks, even where no node hosts rooms, and the nodes hosting
  the room see who joins it. Reads of private files join rooms too, keyed by
  the address the file's resolved root DataMap would have if published: that
  sends nodes neither the DataMap nor the file, but the key is the same on
  every read of the file.
- One core for the SDK, try.autonomi.com and the native client, with no
  browser-only bypass of its policy (AGENTS.md).
- Releases keep their provenance rule.

## Considered Options

1. Bundle the core as it behaves: sharing on for every application, the stats
   and the early join exposed in the SDK's typed API.
2. Add a switch to turn sharing off, which needs a change to ant-client #244.
3. Share only for applications that opt in, which needs the same change, and
   try.autonomi.com to opt in.

## Decision

We will bundle the core as it behaves (option 1). `AutonomiClient` gains
`joinSwarm(file)`, `swarmStats()` and `swarmRoomStats()`, returning frozen,
camelCase snapshots of the core's `SwarmStats` and `RoomStats` (with
`SwarmDiscoveryStats` and `SwarmLinkPeer`), a `swarm` operation for the join's
progress events and a `SWARM_FAILED` error code. The README states the cost of
sharing. The bundled WASM comes from ant-client main once #244 merges; until
then this branch carries #244's head, which `verify:wasm` and the release
workflow refuse, so nothing is released before then.

## Consequences

### Positive

- Where readers of a file overlap, a record another reader sends first is one
  the nodes need not send, with no code in the application. How much that
  relieves the nodes is what the testnet runs below measure.
- Applications can show how much of a file came from other readers.

### Negative / Trade-offs

- Every application shares; one that cannot accept the privacy cost has no
  SDK-level way out until the core offers a switch (option 2, a later decision).
- Browsers send records to other readers, also after their reads end: they
  stay in up to four rooms until a read of another file needs the place or the
  application closes the client, which stops sharing at once (a paid pointer
  write still settling keeps only the transport to the nodes open).
- The SDK cannot release this until ant-client #244 merges and the WASM is
  rebuilt from main.

### Neutral / Operational

- On networks whose nodes host no rooms, including mainnet until nodes from
  ant-node #262 run there, reads go to the nodes alone, as before; the client
  still connects to each room's closest nodes to learn that from their
  greeting, and sends them no swarm request.
- The stats mirror the core's fields one for one. A test against the packaged
  WASM fails if the core adds, removes or renames a `SwarmStats` or
  `DiscoveryStats` field; `RoomStats` and its links need a joined room, so the
  audit's devnet run checks them.

## Validation

- Unit tests of the three methods and their errors, a type test of the public
  declarations, and a test of the packaged WASM's stats fields.
- ant-client #244's real-Chromium swarm job and Browser WASM tests at
  `9e4f986`, and try.autonomi.com's client tests on that revision. At the
  bundled `c444bb1`, #244's CI has not run (the PR conflicts with ant-client
  main); the [2026-11-11 audit](../audits/2026-11-11-ant-client-swarm-c444bb1.md)
  records ant-client's local checks there and the SDK's own devnet run,
  cancelling included.
- Dev testnet runs of these heads, under evaluation. Revisit the default (option
  2) if they show sharing does not relieve nodes or harms reads.

## Notes for AI-assisted work

AI tools may help draft this ADR, but **must not mark it Accepted without human review**. Accepted ADRs are immutable: create a new superseding ADR rather than editing an Accepted ADR.
