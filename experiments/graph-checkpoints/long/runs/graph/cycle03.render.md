## Goal (locked)
Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant.

## Next
S-04 (merlin): pair with the reviewer (Tomas) on the edge cases [S-03, S-01, S-04]

## Constraints (current rules)
- C-01: never write to ledger_entries outside the outbox transaction
- C-02: PRs go to the integration branch, never to main = halyard-integration
- C-03: test coverage must not drop below this floor = 81%
- C-04: keep v1 API response field names unchanged
- C-05: max new third-party dependencies per workstream = 2

## Settings (current values)
- K-01 outbox relay poll interval = 815ms (was 530ms, then 385ms); why: user: the benchmark showed 19711 rows/s, too slow
- K-02 relay batch size = 1585 rows (was 2365 rows, then 2446 rows); why: assistant: replay broke for tenant t-31687
- K-03 bus partition count = 1303 partitions; why: initial value, set by assistant for now (not user-specified)
- K-04 projection rebuild parallelism = 9527 workers (was 787 workers); why: user: Amara measured 83172 errors per hour
- K-05 reconciliation window = 43h; why: initial value, set by assistant for now (not user-specified)
- K-06 ingest queue max depth = 1174 msgs; why: initial value, set by assistant for now (not user-specified)

## Workstreams and reviewers
- W1 ingest: reviewer Noor
- W2 outbox: reviewer Tomas
- W3 projections: reviewer Lars
- W4 reconciliation: reviewer Bastian
- W5 public API: reviewer Priya
- W6 rollout and ops: reviewer Tomas

## Live work
- IN_PROGRESS S-04 merlin: cut over tenant batch A [W6]
- BLOCKED S-07 martin: nightly reconcile ledger vs bank statements [W4]; BLOCKED BY F-05 (cursor reset on deploy)
- BLOCKED S-08 redshank: auto-open incidents on drift [W4]; BLOCKED BY F-04 (float rounding on refunds)
- OPEN S-02 tern: add reconciliation dry-run [W4]
- OPEN S-05 linnet: add projection rebuild CLI [W3]; waits on S-02
- OPEN S-06 avocet: normalise currency codes on ingest [W1]; waits on S-05, S-04
- OPEN S-09 plover: snapshot hot accounts [W3]; waits on S-08
- OPEN S-10 jackdaw: add relay leader election [W2]; waits on S-09
- OPEN S-11 stilt: backpressure the ingest worker [W1]; waits on S-10, S-04

## Current decisions
- D-01 trace sampling = parent-based; why: replay broke for tenant t-79941
- D-02 event bus = kafka; why: the benchmark showed 17101 rows/s, too slow
- D-03 event serialization format = protobuf; why: Ines measured 98132 errors per hour
- D-04 integration test database = testcontainers; why: an incident (INC-51455) showed the risk
- D-05 secrets source = vault; why: user: p99 hit 65577ms in the soak test
- D-06 projection rebuild strategy = blue-green; why: user: the benchmark showed 15685 rows/s, too slow

## Rejected approaches (do not retry)
- R-01 big-bang cutover over a weekend; why: rollback would take longer than the window

## Open bugs
- F-04 float rounding on refunds at internal/recon/nightly.go:771
- F-05 cursor reset on deploy at internal/ingest/webhook.go:481
- F-06 unbounded retry on 409 (logged, not blocking anything yet) at internal/bus/consumer.go:561

## Fixed bugs
- F-01 UTF-8 BOM in acquirer file at internal/outbox/purge.go:726, fixed in d893fb4
- F-02 dropped header on redirect at internal/recon/offsets.go:678, fixed in 1ce38d2
- F-03 nil map on first callback at internal/outbox/purge.go:196, fixed in 24810fe

## Done
- S-01 woodcock: report drift per tenant [W4]
- S-03 warbler: build the outbox relay [W2]
