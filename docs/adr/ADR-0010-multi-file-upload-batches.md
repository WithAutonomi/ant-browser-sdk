# ADR-0010: One browser payment plan for multiple files

- **Status:** Proposed
- **Date:** 2026-12-16
- **Decision owners:** Browser SDK maintainers
- **Reviewers:** Pending human engineering review
- **Supersedes:** none
- **Superseded by:** none
- **Related:** [ant-browser-sdk #16](https://github.com/WithAutonomi/ant-browser-sdk/issues/16), ADR-0005, ADR-0006, ADR-0009, ant-client ADR-0004

## Context

An application wanted one payment review for several private files. It had to
import internal staging code and assemble its own record batch. Once the batch
reached the Merkle threshold, concurrent pool lookups could exhaust browser
connections and time out before the wallet was called.

## Decision Drivers

- Preserve Rust validation and payment recovery across the whole operation.
- Keep the DataMap for each private file out of both IndexedDB and network storage.
- Let applications identify each output without exposing worker or record internals.

## Considered Options

1. Call the single-file API repeatedly. This cannot combine small files for payment.
2. Expose raw staged records. Callers must implement privacy, cleanup and payment recovery.
3. Stage a bounded set of files and pass the combined record list to Rust once.

## Decision

Use option 3. Add `uploadBatch` and `resumeUploadBatch`. The inputs share one
visibility, payment policy and checkpoint. A separate staging session per file
preserves the single-file worker contract. The SDK maps global record positions
back to their sessions, withholding each private DataMap. The SDK returns file
descriptors in input order and one aggregate payment history.

Rust verifies every record and owns deduplication, peer selection, payment
partitioning, settlement and retries. The SDK builds the staged-records feature
of the shared core and forwards its progress and failure messages. It verifies
release provenance against ant-client main on GitLab.

## Consequences

### Positive

- Small files can share a Merkle payment without using internal modules.
- Retrying a failed payment or store keeps one coherent payment history.

### Negative / Trade-offs

- A batch needs enough local storage for all its encrypted records. Reducing
  the batch after a payment would change its checkpoint scope.
- One invocation can still require several wallet confirmations, including
  when automatic mode falls back to single-node quotes.

### Neutral / Operational

- Single-file uploads retain their windowing behavior. After a reload, resume
  a batch using the original input order. Release builds must pass the core
  provenance check after the Rust change reaches main.

## Validation

Check per-file privacy, staging limits, replay after interruption, input order,
cleanup and TypeScript inference. On a WebRTC devnet, download each file after
both a Merkle payment and a forced lookup timeout. Compare every byte, the
number of wallet calls and the reported payment mode.

## Notes for AI-assisted work

This proposal requires human engineering review before acceptance.
