## Goal (locked)
Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant.

## Next
S-39 (tit): add the metric and dashboard panel [S-03, S-01, S-04, S-14, S-17, S-18, S-20, S-21, S-22, S-35, S-41, S-39, S-23, S-39, S-26, S-39]

## Constraints (current rules)
- C-01: never write to ledger_entries outside the outbox transaction
- C-02: PRs go to the integration branch, never to main = halyard-integration
- C-03: test coverage must not drop below this floor = 81%
- C-04: keep v1 API response field names unchanged
- C-05: max new third-party dependencies per workstream = 3 (was 2)
- C-06: no deploys on this day = Thursday (was Friday)
- C-07: tenant excluded from every canary = t-0042
- C-08: every migration must have a tested down step
- C-09: do not touch the legacy cron in this file = billing/legacy_cron.py
- C-10: p99 latency budget for POST /payments = 180ms

## Settings (current values)
- K-01 outbox relay poll interval = 375ms (was 680ms, then 815ms, then 530ms, then 385ms); why: assistant changed it: p99 hit 56497ms in the soak test
- K-02 relay batch size = 6319 rows (was 3737 rows, then 16 rows, then 6350 rows, then 1585 rows, then 2365 rows, then 2446 rows); why: user: Ravi measured 32991 errors per hour
- K-03 bus partition count = 115 partitions (was 5954 partitions, then 7940 partitions, then 1303 partitions); why: assistant changed it: p99 hit 44735ms in the soak test
- K-04 projection rebuild parallelism = 8575 workers (was 9527 workers, then 787 workers); why: user: it cost about $74841 a month
- K-05 reconciliation window = 7h (was 11h, then 43h); why: assistant changed it: an incident (INC-42931) showed the risk
- K-06 ingest queue max depth = 3678 msgs (was 7795 msgs, then 6584 msgs, then 3329 msgs, then 6630 msgs, then 1174 msgs); why: user: Dmitri measured 4461 errors per hour
- K-07 idempotency key TTL = 28min (was 192min, then 190min, then 61min, then 39min); why: user: replay broke for tenant t-43060
- K-08 canary tenant share = 15.9% (was 12.3%, then 1.5%); why: user: p99 hit 78144ms in the soak test
- K-09 outbox purge age = 10h (was 58h); why: assistant changed it: an incident (INC-20775) showed the risk
- K-10 per-tenant rate limit = 3702 req/s; why: initial value, set by assistant for now (not user-specified)
- K-11 consumer max in-flight = 705 msgs (was 6488 msgs, then 2410 msgs); why: assistant changed it: replay broke for tenant t-13816
- K-12 drift alert threshold = 9630 cents (was 5673 cents); why: user: an incident (INC-14062) showed the risk
- K-13 snapshot every N events = 2722 events (was 7183 events); why: user: an incident (INC-21799) showed the risk
- K-14 relay retry ceiling = 591s; why: initial value, set by assistant for now (not user-specified)

## Workstreams and reviewers
- W1 ingest: reviewer Amara (was Noor)
- W2 outbox: reviewer Amara (was Lars, then Tomas)
- W3 projections: reviewer Keiko (was Noor, then Lars)
- W4 reconciliation: reviewer Dmitri (was Bastian)
- W5 public API: reviewer Ines (was Priya)
- W6 rollout and ops: reviewer Tomas

## Live work
- IN_PROGRESS S-04 merlin: cut over tenant batch A [W6]; after S-03 (done); REOPENED after being done
- IN_PROGRESS S-26 snipe: reconcile refunds separately [W4]; after S-09 (done)
- IN_PROGRESS S-27 dotterel: rebuild the statements projection [W3]; after S-01 (done), S-23 (done)
- IN_PROGRESS S-34 pipit: dual-write window for legacy readers [W6]; after S-23 (done)
- IN_PROGRESS S-39 tit: add idempotency keys to POST /payments [W5]
- IN_PROGRESS S-40 fulmar: reconcile outbox vs bus offsets [W4]; after S-13 (done)
- IN_PROGRESS S-44 kite: dedupe card-network callbacks [W1]; after S-32 (done), S-02 (done)
- IN_PROGRESS S-45 wren: add webhook delivery for ledger events [W5]
- IN_PROGRESS S-48 ouzel: handle out-of-order events in projections [W3]; after S-05 (done), S-02 (done)
- BLOCKED S-15 harrier: add poison-message parking [W2]; BLOCKED BY F-09 (off-by-one in batch cursor); after S-12 (done), S-01 (done)
- BLOCKED S-43 hawfinch: map legacy status codes [W1]; BLOCKED BY Q-11 (can we use the shared staging cluster for load tests?); after S-08 (done)
- BLOCKED S-49 swift: write ledger rows and outbox rows in one transaction [W2]; BLOCKED BY Q-12 (do FX reconciliations need the bank's mid rate?)
- OPEN S-11 stilt: backpressure the ingest worker [W1]; after S-10, S-04
- OPEN S-16 hobby: add dashboards for outbox lag [W6]; after S-09 (done), S-04
- OPEN S-28 sparrow: canary tenant t-0117 [W6]; after S-10
- OPEN S-29 thrush: reject future-dated postings [W1]; after S-27
- OPEN S-31 redpoll: shadow-compare projections against legacy views [W3]; after S-13 (done), S-15
- OPEN S-37 skua: load test the relay [W6]; after S-05 (done), S-31
- OPEN S-47 buzzard: speed up cold rebuild [W3]; after S-09 (done), S-31

## Parked or dropped
- CANCELLED S-06 avocet: normalise currency codes on ingest; after S-05, S-04; why: user: no longer needed
- DEFERRED S-10 jackdaw: add relay leader election; after S-09; why: user: parked, not this quarter
- CANCELLED S-19 jay: make relay idempotent on restart; after S-16; why: user: no longer needed
- DEFERRED S-30 chat: verify backfill counts; after S-11; why: user: parked, not this quarter
- DEFERRED S-36 siskin: paginate statements; after S-34, S-07; why: user: parked, not this quarter
- DEFERRED S-38 nuthatch: expose event history endpoint; after S-18, S-36; why: user: parked, not this quarter

## Current decisions
- D-05 secrets source = vault; why: user: p99 hit 65577ms in the soak test
- D-07 feature flag provider = unleash; why: user: the benchmark showed 14755 rows/s, too slow
- D-08 event serialization format = avro; why: user: protobuf cost about $62354 a month; REPLACES D-03: protobuf
- D-09 money representation = int64-cents; why: user: it cost about $60638 a month
- D-10 trace sampling = ratio-5pct; why: user: replay broke for tenant t-42159; REPLACES D-01: parent-based
- D-11 idempotency key store = redis; why: user: it cost about $71192 a month
- D-13 integration test database = sqlite-shim; why: user: the benchmark showed 60565 rows/s, too slow (testcontainers scrapped); REPLACES D-04: testcontainers
- D-14 dead letter handling = park-queue; why: user: it cost about $31328 a month
- D-15 projection store = postgres-replica; why: user: an incident (INC-70271) showed the risk
- D-16 rollout order = region-canary; why: user: replay broke for tenant t-29991 (tenant-canary scrapped); REPLACES D-12: tenant-canary
- D-17 load test tool = k6; why: user: it cost about $68167 a month
- D-18 schema migration tool = atlas; why: user: Lars measured 77850 errors per hour
- D-19 projection rebuild strategy = in-place; why: user: Priya measured 50177 errors per hour (blue-green scrapped); REPLACES D-06: blue-green
- D-20 backfill batching = by-tenant; why: user: it cost about $73898 a month
- D-21 change data capture source = debezium; why: user: the benchmark showed 62350 rows/s, too slow
- D-22 retry policy = expo-jitter; why: user: it cost about $12643 a month
- D-23 event bus = nats; why: user: replay broke for tenant t-4733 (kafka scrapped); REPLACES D-02: kafka

## Rejected approaches (do not retry)
- R-01 big-bang cutover over a weekend; why: rollback would take longer than the window
- R-02 store projections in Elasticsearch; why: cannot give read-after-write
- R-03 JSON for events; why: the schema drifts silently
- R-04 rewrite ingest in Rust; why: nobody on call can maintain it
- R-05 cron-based reconciliation on the app hosts; why: it double-runs during deploys
- R-06 gRPC streaming for webhook delivery; why: partner proxies drop long streams
- R-07 one global outbox table without sharding; why: vacuum stalls above 40M rows
- R-08 shared Redis for locks and cache; why: a cache flush would drop locks
- R-09 sidecar relay per pod; why: relays fight over the same rows
- R-10 float64 for FX conversion; why: it loses cents on large amounts
- R-11 per-request DB transactions for idempotency; why: it deadlocks under retries

## Open questions to the user
- Q-11 can we use the shared staging cluster for load tests?
- Q-12 do FX reconciliations need the bank's mid rate?

## Answered questions
- Q-01 is a 5 minute replay gap acceptable during cutover? -> yes, if alerted; go ahead with S-12
- Q-02 should webhook retries back off per partner? (no rush) -> no, global
- Q-03 can backfill run during business hours? (no rush) -> only after 22:00
- Q-04 is it ok to drop the legacy CSV export? (no rush) -> keep it until Q3
- Q-05 who signs off on the rollback runbook? (no rush) -> Keiko signs off
- Q-06 should we keep event history forever? (no rush) -> seven years then archive
- Q-07 do archived tenants need projections? -> yes, read-only; go ahead with S-26
- Q-08 can projections lag more than 30 seconds? (no rush) -> never above 30s
- Q-09 should refunds emit their own event type? (no rush) -> yes, RefundIssued
- Q-10 can the relay run in more than one region? (no rush) -> yes, both regions

## Open bugs
- F-09 off-by-one in batch cursor at internal/ingest/callbacks.go:350
- F-21 panic on empty CSV row (logged, not blocking anything yet) at internal/ingest/webhook.go:599
- F-22 wrong sort on snapshot load (logged, not blocking anything yet) at internal/ingest/webhook.go:764
- F-23 duplicate event id after crash (logged, not blocking anything yet) at internal/outbox/relay.go:554

## Fixed bugs
- F-01 UTF-8 BOM in acquirer file at internal/outbox/purge.go:726, fixed in d893fb4
- F-02 dropped header on redirect at internal/recon/offsets.go:678, fixed in 1ce38d2
- F-03 nil map on first callback at internal/outbox/purge.go:196, fixed in 24810fe
- F-04 float rounding on refunds at internal/recon/nightly.go:771, fixed in 54eb3a0
- F-05 cursor reset on deploy at internal/ingest/webhook.go:481, fixed in 1a2dc6b
- F-06 unbounded retry on 409 (logged, not blocking anything yet) at internal/bus/consumer.go:561, fixed in 3591ed8
- F-07 timezone truncation at midnight at internal/ingest/callbacks.go:91, fixed in 178654a
- F-08 leaked goroutine per consumer (logged, not blocking anything yet) at api/v1/compat.go:547, fixed in df34956
- F-10 retry storm on bus outage at api/middleware/idempotency.go:855, fixed in 5691c02
- F-11 N+1 query in statements at api/middleware/idempotency.go:537, fixed in 0bc73f1
- F-12 double ack after rebalance at deploy/helm/values-canary.yaml:828, fixed in 4c629fe
- F-13 missing fsync before ack at internal/recon/offsets.go:230, fixed in 5c6d37b
- F-14 deadlock on shard split at internal/recon/fx.go:109, fixed in dfa6738
- F-15 lock held across network call at internal/outbox/store.go:561, fixed in 491357c
- F-17 integer overflow on FX rate at internal/outbox/relay.go:114, fixed in 196ae38
- F-16 wrong tenant in log context (logged, not blocking anything yet) at migrations/0042_outbox.sql:584, fixed in 586342b
- F-18 metrics label explosion at internal/outbox/relay.go:766, fixed in a7c19d8
- F-19 missing index on outbox.created_at at internal/recon/nightly.go:50, fixed in 98c3012
- F-20 race between purge and relay (logged, not blocking anything yet) at internal/recon/offsets.go:572, fixed in 53c9048
- F-24 stale cache after leader change (logged, not blocking anything yet) at internal/outbox/store.go:72, fixed in 0f13892

## Done
- S-01 woodcock: report drift per tenant [W4]
- S-02 tern: add reconciliation dry-run [W4]; after S-01
- S-03 warbler: build the outbox relay [W2]
- S-05 linnet: add projection rebuild CLI [W3]; after S-02
- S-07 martin: nightly reconcile ledger vs bank statements [W4]; after S-01
- S-08 redshank: auto-open incidents on drift [W4]
- S-09 plover: snapshot hot accounts [W3]; after S-08
- S-12 bittern: rebuild the balances projection [W3]; after S-03
- S-13 heron: backfill historical events [W4]; after S-03
- S-14 dunlin: add replay protection for callbacks [W1]
- S-17 curlew: parse the new acquirer CSV format [W1]
- S-18 petrel: write the rollback runbook [W6]; after S-14, S-02
- S-20 knot: split the ingest queue per tenant [W1]; after S-02, S-14
- S-21 treecreeper: cut over tenant batch B [W6]
- S-22 starling: set alerts on reconciliation drift [W6]
- S-23 turnstone: deprecate the legacy export endpoint [W5]
- S-24 shrike: batch small postings [W1]; after S-03
- S-25 grebe: order events per account [W2]
- S-32 nightjar: validate inbound webhook signatures [W1]; after S-20
- S-33 lapwing: drop legacy materialised views [W3]; after S-18
- S-35 chough: add v2 statements endpoint [W5]; after S-25
- S-41 ruff: add projection checkpoints [W3]; after S-07
- S-42 raven: serve balances from the projection [W5]; after S-41
- S-46 serin: handle relay crash mid-batch [W2]
