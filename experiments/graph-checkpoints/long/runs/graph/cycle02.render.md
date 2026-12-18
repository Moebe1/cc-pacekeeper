## Goal (locked)
Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant.

## Next
S-01 (woodcock): add the metric and dashboard panel [S-03, S-01]

## Constraints (current rules)
- C-01: never write to ledger_entries outside the outbox transaction
- C-02: PRs go to the integration branch, never to main = halyard-integration
- C-03: test coverage must not drop below this floor = 81%
- C-04: keep v1 API response field names unchanged

## Settings (current values)
- K-01 outbox relay poll interval = 815ms (was 530ms, then 385ms); why: user: the benchmark showed 19711 rows/s, too slow
- K-02 relay batch size = 2365 rows (was 2446 rows); why: user: Priya measured 86707 errors per hour
- K-03 bus partition count = 1303 partitions; why: initial value, set by assistant for now (not user-specified)
- K-04 projection rebuild parallelism = 787 workers; why: initial value, set by assistant for now (not user-specified)

## Workstreams and reviewers
- W1 ingest: reviewer Noor
- W2 outbox: reviewer Tomas
- W3 projections: reviewer Lars
- W4 reconciliation: reviewer Bastian
- W5 public API: reviewer Priya
- W6 rollout and ops: reviewer Tomas

## Live work
- IN_PROGRESS S-01 woodcock: report drift per tenant [W4]
- BLOCKED S-04 merlin: cut over tenant batch A [W6]; BLOCKED BY F-03 (nil map on first callback)
- OPEN S-02 tern: add reconciliation dry-run [W4]; waits on S-01
- OPEN S-05 linnet: add projection rebuild CLI [W3]; waits on S-02
- OPEN S-06 avocet: normalise currency codes on ingest [W1]; waits on S-05, S-04
- OPEN S-07 martin: nightly reconcile ledger vs bank statements [W4]; waits on S-01

## Current decisions
- D-01 trace sampling = parent-based; why: replay broke for tenant t-79941
- D-02 event bus = kafka; why: the benchmark showed 17101 rows/s, too slow
- D-03 event serialization format = protobuf; why: Ines measured 98132 errors per hour
- D-04 integration test database = testcontainers; why: an incident (INC-51455) showed the risk

## Open bugs
- F-03 nil map on first callback at internal/outbox/purge.go:196

## Fixed bugs
- F-01 UTF-8 BOM in acquirer file at internal/outbox/purge.go:726, fixed in d893fb4
- F-02 dropped header on redirect at internal/recon/offsets.go:678, fixed in 1ce38d2

## Done
- S-03 warbler: build the outbox relay [W2]
