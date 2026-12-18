## Goal (locked)
Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant.

## Next
S-03 (warbler): run the soak test overnight [S-03]

## Constraints (current rules)
- C-01: never write to ledger_entries outside the outbox transaction
- C-02: PRs go to the integration branch, never to main = halyard-integration

## Settings (current values)
- K-01 outbox relay poll interval = 385ms; why: initial value, set by assistant for now (not user-specified)
- K-02 relay batch size = 2446 rows; why: initial value, set by assistant for now (not user-specified)

## Workstreams and reviewers
- W1 ingest: reviewer Noor
- W2 outbox: reviewer Tomas
- W3 projections: reviewer Lars
- W4 reconciliation: reviewer Bastian
- W5 public API: reviewer Priya
- W6 rollout and ops: reviewer Tomas

## Live work
- IN_PROGRESS S-03 warbler: build the outbox relay [W2]
- BLOCKED S-01 woodcock: report drift per tenant [W4]; BLOCKED BY F-01 (UTF-8 BOM in acquirer file)
- OPEN S-02 tern: add reconciliation dry-run [W4]; waits on S-01
- OPEN S-04 merlin: cut over tenant batch A [W6]; waits on S-03

## Current decisions
- D-01 trace sampling = parent-based; why: replay broke for tenant t-79941
- D-02 event bus = kafka; why: the benchmark showed 17101 rows/s, too slow

## Open bugs
- F-01 UTF-8 BOM in acquirer file at internal/outbox/purge.go:726
- F-02 dropped header on redirect at internal/recon/offsets.go:678
