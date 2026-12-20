## Goal
"Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant."
Scope: repo github.com/acme/ledgerd, staging namespace `ledgerd`, split into workstreams W1 to W6.

## Status
Session 1 done (first session, no earlier checkpoint).

Workstreams and reviewers (user-stated; each reviewer reviews everything in that workstream):
- W1 ingest: Noor
- W2 outbox: Tomas
- W3 projections: Lars
- W4 reconciliation: Bastian
- W5 public API: Priya
- W6 rollout and ops: Tomas

Standing rules (user-stated, must be followed):
- C-01: never write to ledger_entries outside the outbox transaction.
- C-02: PRs go to the integration branch, never to main. Integration branch name: `halyard-integration`.

Decisions (user-stated):
- D-01 trace sampling: parent-based. Reason: replay broke for tenant t-79941.
- D-02 event bus: kafka. Reason: the benchmark showed 17101 rows/s, too slow.

Tunables set by me, provisional ("for now"):
- K-01 outbox relay poll interval: 385ms.
- K-02 relay batch size: 2446 rows.

Subtasks (created by me):
- S-01 'woodcock' (W4): report drift per tenant. Started (edited internal/recon/nightly.go), now BLOCKED by bug F-01.
- S-02 'tern' (W4): add reconciliation dry-run. Depends on S-01. Not started.
- S-03 'warbler' (W2): build the outbox relay. Started; in flight (see below).
- S-04 'merlin' (W6): cut over tenant batch A. Depends on S-03. Not started.

Bugs found:
- F-01: UTF-8 BOM in acquirer file at internal/outbox/purge.go:726. Blocks S-01 (woodcock) until fixed. Not fixed yet.
- F-02: dropped header on redirect at internal/recon/offsets.go:678. Logged only, not blocking anything yet. Not fixed.

Files edited this session (no PRs opened yet, nothing committed per transcript): migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, cmd/rebuild/main.go, internal/ingest/callbacks.go, internal/ingest/webhook.go (during S-03), api/v1/compat.go, internal/recon/nightly.go (twice; second edit for S-01), internal/recon/fx.go, internal/money/cents.go (twice), internal/outbox/relay.go, internal/outbox/purge.go, internal/projections/rebuild.go, internal/bus/consumer.go.

Verification: `go test -count=1` green on every package run this session: internal/recon, internal/projections, internal/money, internal/ingest, internal/outbox, internal/bus (last run passed), api/v2. Staging pods in namespace `ledgerd` (api, ingest, relay, proj-balances, proj-statements, recon) all Running 1/1 on every check; restarts 0 to 3. Relay logs (`stern relay`) show claimed batch / published / marked relayed / leader lease / heartbeat lines, some WARN and "slow publish" up to ~900ms, no errors noted.

User asked "what's the status?" several times this session; no full status answer is recorded. Give one early next session.

## In flight
S-03 'warbler' (W2, build the outbox relay): relay work under way (last edit internal/ingest/webhook.go; outbox and bus tests green). The step I was about to do when context ran out: run the soak test overnight for S-03.

## Next
1. Give the user a status summary (they asked repeatedly).
2. S-03 warbler: run the soak test overnight; check relay logs and pods after it, confirm zero lost or duplicated ledger entries.
3. Fix F-01 (BOM at internal/outbox/purge.go:726) to unblock S-01 woodcock, then finish S-01, then S-02 tern (dry-run).
4. After S-03 passes: S-04 merlin, cut over tenant batch A (W6).
5. Open PRs only against `halyard-integration` (C-02), routed to the right reviewer per workstream. Keep C-01 in every change.
6. Revisit provisional K-01/K-02 values after the soak test. F-02 remains logged for later.

## Open questions
- None blocked on the user right now. K-01 and K-02 were set by me as provisional and may need user confirmation. No reviewer, PR or soak-test results yet.

## References
- Repo/module: github.com/acme/ledgerd; staging k8s namespace `ledgerd`.
- Integration branch: `halyard-integration` (never main).
- Bug locations: internal/outbox/purge.go:726 (F-01), internal/recon/offsets.go:678 (F-02).
- Key code areas: internal/outbox/{relay,store,purge}.go, internal/bus/{producer,consumer}.go, internal/projections/{balances,statements,rebuild}.go, internal/recon/{nightly,fx,offsets}.go, internal/ingest/{callbacks,webhook}.go, api/middleware/idempotency.go, api/v1/compat.go, api/v2/statements.go, internal/money/cents.go, internal/tenants/batches.go, cmd/rebuild/main.go, migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, deploy/helm/values-canary.yaml.
- Commands used: `go test ./<pkg>/... -count=1`, `kubectl -n ledgerd get pods`, `stern relay --since 10m | tail -40`.
