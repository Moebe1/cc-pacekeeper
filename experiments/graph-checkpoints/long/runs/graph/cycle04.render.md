## Goal (locked)
Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant.

## Next
S-14 (dunlin): pair with the reviewer (Noor) on the edge cases [S-03, S-01, S-04, S-14]

## Constraints (current rules)
- C-01: never write to ledger_entries outside the outbox transaction
- C-02: PRs go to the integration branch, never to main = halyard-integration
- C-03: test coverage must not drop below this floor = 81%
- C-04: keep v1 API response field names unchanged
- C-05: max new third-party dependencies per workstream = 3 (was 2)
- C-06: no deploys on this day = Friday

## Settings (current values)
- K-01 outbox relay poll interval = 815ms (was 530ms, then 385ms); why: user: the benchmark showed 19711 rows/s, too slow
- K-02 relay batch size = 6350 rows (was 1585 rows, then 2365 rows, then 2446 rows); why: user: replay broke for tenant t-72263
- K-03 bus partition count = 7940 partitions (was 1303 partitions); why: assistant: an incident (INC-8774) showed the risk
- K-04 projection rebuild parallelism = 9527 workers (was 787 workers); why: user: Amara measured 83172 errors per hour
- K-05 reconciliation window = 43h; why: initial value, set by assistant for now (not user-specified)
- K-06 ingest queue max depth = 1174 msgs; why: initial value, set by assistant for now (not user-specified)
- K-07 idempotency key TTL = 39min; why: initial value, set by assistant for now (not user-specified)
- K-08 canary tenant share = 1.5%; why: initial value, set by assistant for now (not user-specified)

## Workstreams and reviewers
- W1 ingest: reviewer Noor
- W2 outbox: reviewer Tomas
- W3 projections: reviewer Lars
- W4 reconciliation: reviewer Bastian
- W5 public API: reviewer Priya
- W6 rollout and ops: reviewer Tomas

## Live work
- IN_PROGRESS S-07 martin: nightly reconcile ledger vs bank statements [W4]; after S-01 (done)
- IN_PROGRESS S-14 dunlin: add replay protection for callbacks [W1]
- BLOCKED S-08 redshank: auto-open incidents on drift [W4]; BLOCKED BY F-04 (float rounding on refunds)
- BLOCKED S-12 bittern: rebuild the balances projection [W3]; BLOCKED BY Q-01 (is a 5 minute replay gap acceptable during cutover?); after S-03 (done)
- BLOCKED S-13 heron: backfill historical events [W4]; BLOCKED BY F-07 (timezone truncation at midnight); after S-03 (done)
- OPEN S-02 tern: add reconciliation dry-run [W4]; after S-01 (done)
- OPEN S-05 linnet: add projection rebuild CLI [W3]; after S-02
- OPEN S-09 plover: snapshot hot accounts [W3]; after S-08
- OPEN S-10 jackdaw: add relay leader election [W2]; after S-09
- OPEN S-11 stilt: backpressure the ingest worker [W1]; after S-10, S-04 (done)

## Parked or dropped
- CANCELLED S-06 avocet: normalise currency codes on ingest; after S-05, S-04; why: user: no longer needed

## Current decisions
- D-01 trace sampling = parent-based; why: replay broke for tenant t-79941
- D-02 event bus = kafka; why: the benchmark showed 17101 rows/s, too slow
- D-04 integration test database = testcontainers; why: an incident (INC-51455) showed the risk
- D-05 secrets source = vault; why: user: p99 hit 65577ms in the soak test
- D-06 projection rebuild strategy = blue-green; why: user: the benchmark showed 15685 rows/s, too slow
- D-07 feature flag provider = unleash; why: user: the benchmark showed 14755 rows/s, too slow
- D-08 event serialization format = avro; why: user: protobuf cost about $62354 a month; REPLACES D-03: protobuf

## Rejected approaches (do not retry)
- R-01 big-bang cutover over a weekend; why: rollback would take longer than the window
- R-02 store projections in Elasticsearch; why: cannot give read-after-write

## Open questions to the user
- Q-01 is a 5 minute replay gap acceptable during cutover?

## Open bugs
- F-04 float rounding on refunds at internal/recon/nightly.go:771
- F-06 unbounded retry on 409 (logged, not blocking anything yet) at internal/bus/consumer.go:561
- F-07 timezone truncation at midnight at internal/ingest/callbacks.go:91

## Fixed bugs
- F-01 UTF-8 BOM in acquirer file at internal/outbox/purge.go:726, fixed in d893fb4
- F-02 dropped header on redirect at internal/recon/offsets.go:678, fixed in 1ce38d2
- F-03 nil map on first callback at internal/outbox/purge.go:196, fixed in 24810fe
- F-05 cursor reset on deploy at internal/ingest/webhook.go:481, fixed in 1a2dc6b

## Done
- S-01 woodcock: report drift per tenant [W4]
- S-03 warbler: build the outbox relay [W2]
- S-04 merlin: cut over tenant batch A [W6]; after S-03
