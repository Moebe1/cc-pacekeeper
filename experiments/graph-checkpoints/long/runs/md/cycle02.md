## Goal
"Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant."
Scope: repo github.com/acme/ledgerd, staging namespace `ledgerd`, split into workstreams W1 to W6.

## Status
Sessions 1 and 2 done. This checkpoint is the save at the end of session 2.

Workstreams and reviewers (user-stated; each reviewer reviews everything in that workstream):
- W1 ingest: Noor
- W2 outbox: Tomas
- W3 projections: Lars
- W4 reconciliation: Bastian
- W5 public API: Priya
- W6 rollout and ops: Tomas

Standing rules (user-stated, must be followed in every change):
- C-01: never write to ledger_entries outside the outbox transaction.
- C-02: PRs go to the integration branch, never to main. Integration branch name: `halyard-integration`.
- C-03 (new, session 2): test coverage must not drop below this floor: 81%. No coverage has been measured yet.
- C-04 (new, session 2): keep v1 API response field names unchanged. Note: api/v1/compat.go was edited twice in session 2 after C-04 was set; not yet checked against C-04.

Decisions (user-stated):
- D-01 trace sampling: parent-based. Reason: replay broke for tenant t-79941.
- D-02 event bus: kafka. Reason: the benchmark showed 17101 rows/s, too slow.
- D-03 (session 2) event serialization format: protobuf. Reason: Ines measured 98132 errors per hour.
- D-04 (session 2) integration test database: testcontainers. Reason: an incident (INC-51455) showed the risk.

Tunables (current values):
- K-01 outbox relay poll interval: 815ms. USER-SET. History: 385ms (me, provisional) -> 530ms (user: "because it cost about $80623 a month") -> 815ms (user: "because the benchmark showed 19711 rows/s, too slow").
- K-02 relay batch size: 2365 rows. USER-SET. History: 2446 (me, provisional) -> 2365 (user: "because Priya measured 86707 errors per hour").
- K-03 bus partition count: 1303 partitions. Set by me in session 2, provisional ("for now").
- K-04 projection rebuild parallelism: 787 workers. Set by me in session 2, provisional ("for now").

Subtasks:
- S-01 'woodcock' (W4): report drift per tenant. Was blocked by F-01; F-01 now fixed, so S-01 is unblocked and back IN PROGRESS. Next piece: add the metric and dashboard panel.
- S-02 'tern' (W4): add reconciliation dry-run. Depends on S-01. Not started.
- S-03 'warbler' (W2): build the outbox relay. DONE AND MERGED (stated in session 2). Caveat: the transcript records no soak-test run or result, and does not say which branch it merged into; confirm it went to `halyard-integration` (C-02) and that the soak test / zero lost-or-duplicated check was actually done.
- S-04 'merlin' (W6): cut over tenant batch A. Depends on S-03 (done). STARTED in session 2, now BLOCKED by bug F-03.
- S-05 'linnet' (W3, new): add projection rebuild CLI. After S-02. Not started.
- S-06 'avocet' (W1, new): normalise currency codes on ingest. After S-05 and S-04. Not started.
- S-07 'martin' (W4, new): nightly reconcile ledger vs bank statements. After S-01. Not started.

Bugs:
- F-01: UTF-8 BOM in acquirer file at internal/outbox/purge.go:726. FIXED in commit d893fb4 (session 2). Unblocked S-01.
- F-02: dropped header on redirect at internal/recon/offsets.go:678. FIXED in commit 1ce38d2 (session 2).
- F-03 (new): nil map on first callback at internal/outbox/purge.go:196. BLOCKS S-04 (merlin). Not fixed.

Files edited in session 1: migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, cmd/rebuild/main.go, internal/ingest/callbacks.go, internal/ingest/webhook.go, api/v1/compat.go, internal/recon/nightly.go, internal/recon/fx.go, internal/money/cents.go, internal/outbox/relay.go, internal/outbox/purge.go, internal/projections/rebuild.go, internal/bus/consumer.go.
Files edited in session 2: internal/outbox/purge.go (3x), internal/projections/balances.go, internal/bus/consumer.go (2x), deploy/helm/values-canary.yaml (3x), internal/projections/rebuild.go, api/v2/statements.go (6x), migrations/0042_outbox.sql, internal/ingest/webhook.go (2x), internal/outbox/store.go, internal/recon/fx.go, api/v1/compat.go (2x, after C-04). Only commits recorded: d893fb4 (F-01), 1ce38d2 (F-02). No PRs recorded as opened apart from S-03 being merged.

Verification (session 2): `go test -count=1` green on every package run: internal/projections, internal/bus (5 runs), internal/recon (5 runs), internal/outbox (3 runs, last after F-01 fix), internal/money (2), internal/ingest (2), api/v2 (2). Staging pods in namespace `ledgerd` (api, ingest, relay, proj-balances, proj-statements, recon) all Running 1/1 on every check; restarts 0 to 3. Relay logs (`stern relay`) show claimed batch / published / marked relayed / leader lease renewed / heartbeat lines, some WARN and "slow publish" up to ~900ms, no errors noted.

User asked "what's the status?" again 4 times in session 2 (and several times in session 1); still no status answer is recorded. Give one first thing next session.

## In flight
S-01 'woodcock' (W4, report drift per tenant): unblocked after the F-01 fix (d893fb4). The exact step I was about to do when context ran out: add the metric and dashboard panel for S-01.

## Next
1. Give the user a full status summary first (asked repeatedly, never answered): S-03 done/merged, F-01 and F-02 fixed, S-01 resumed, S-04 blocked by F-03, new rules C-03/C-04, decisions D-03/D-04, K-01=815ms and K-02=2365 (user-set), K-03/K-04 provisional, new subtasks S-05/S-06/S-07.
2. S-01 woodcock: add the metric and dashboard panel, finish S-01, then S-02 tern (dry-run), then S-05 linnet (rebuild CLI) and S-07 martin (bank-statement reconcile, after S-01).
3. Fix F-03 (nil map on first callback, internal/outbox/purge.go:196) to unblock S-04 merlin, then continue the tenant batch A cutover (W6). S-06 avocet comes after S-05 and S-04.
4. Confirm S-03 merge went to `halyard-integration`, and that the soak test / zero lost-or-duplicated ledger entries check was done; if not, run it.
5. Check api/v1/compat.go edits against C-04 (v1 response field names unchanged). Measure coverage and keep it at or above 81% (C-03).
6. Open PRs only against `halyard-integration` (C-02), routed to the workstream reviewer. Keep C-01 in every change. Use protobuf (D-03) and testcontainers for integration tests (D-04).
7. Revisit provisional K-03 (1303 partitions) and K-04 (787 workers); do not change user-set K-01/K-02 without asking.

## Open questions
- None blocked on the user right now. K-03 and K-04 were set by me as provisional and may need user confirmation. Unverified: S-03 merge target and soak-test result (not in the transcript).

## References
- Repo/module: github.com/acme/ledgerd; staging k8s namespace `ledgerd`.
- Integration branch: `halyard-integration` (never main).
- Commits: d893fb4 (F-01 fix), 1ce38d2 (F-02 fix).
- Bug locations: internal/outbox/purge.go:726 (F-01, fixed), internal/recon/offsets.go:678 (F-02, fixed), internal/outbox/purge.go:196 (F-03, open).
- Key code areas: internal/outbox/{relay,store,purge}.go, internal/bus/{producer,consumer}.go, internal/projections/{balances,statements,rebuild}.go, internal/recon/{nightly,fx,offsets}.go, internal/ingest/{callbacks,webhook}.go, api/middleware/idempotency.go, api/v1/compat.go, api/v2/statements.go, internal/money/cents.go, internal/tenants/batches.go, cmd/rebuild/main.go, migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, deploy/helm/values-canary.yaml.
- Commands used: `go test ./<pkg>/... -count=1`, `kubectl -n ledgerd get pods`, `stern relay --since 10m | tail -40`.
