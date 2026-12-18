## Goal
"Here's the job. Project Halyard: move the 'ledgerd' payments service from direct writes on the Postgres monolith to an event-sourced design (transactional outbox, event bus, rebuilt read projections, nightly reconciliation), with zero lost or duplicated ledger entries, and roll it out tenant by tenant."
Scope: repo github.com/acme/ledgerd, staging namespace `ledgerd`, split into workstreams W1 to W6.

## Status
Sessions 1 to 5 done. This checkpoint is the save at the end of session 5.

Workstreams and reviewers (user-stated; each reviewer reviews everything in that workstream):
- W1 ingest: Noor
- W2 outbox: Lars (CHANGED session 5; user: "Tomas is off W2 (outbox) now; Lars reviews W2 from here on.")
- W3 projections: Lars
- W4 reconciliation: Bastian
- W5 public API: Priya
- W6 rollout and ops: Tomas (unchanged; only W2 moved)

Standing rules (user-stated, must be followed in every change):
- C-01: never write to ledger_entries outside the outbox transaction.
- C-02: PRs go to the integration branch, never to main. Integration branch name: `halyard-integration`.
- C-03 (session 2): test coverage must not drop below this floor: 81%. Still no coverage measured.
- C-04 (session 2): keep v1 API response field names unchanged. api/v1/compat.go has now been edited 7 times after C-04 was set (2x session 2, 2x session 4, 3x session 5); still NOT checked against C-04.
- C-05 (session 3, changed session 4): max new third-party dependencies per workstream: 3 (user: "it's now 3, not 2"). Not yet audited.
- C-06 (session 4): no deploys on Friday. User: "Please stick to it." Check the day before any deploy (staging or prod, incl. tenant cutovers).
- C-07 (NEW, session 5): tenant excluded from every canary: t-0042. User: "Please stick to it." Applies to every canary (K-08 share, deploy/helm/values-canary.yaml, tenant batches). values-canary.yaml was edited in session 5 and NOT checked for t-0042.

Decisions (user-stated):
- D-01 trace sampling: parent-based. Reason: replay broke for tenant t-79941.
- D-02 event bus: kafka. Reason: the benchmark showed 17101 rows/s, too slow.
- D-03 (session 2) event serialization format: protobuf. SCRAPPED in session 4, superseded by D-08. Do not use protobuf.
- D-04 (session 2) integration test database: testcontainers. Reason: an incident (INC-51455) showed the risk.
- D-05 (session 3) secrets source: vault. Reason: p99 hit 65577ms in the soak test.
- D-06 (session 3) projection rebuild strategy: blue-green. Reason: the benchmark showed 15685 rows/s, too slow.
- D-07 (session 4) feature flag provider: unleash. Reason: the benchmark showed 14755 rows/s, too slow.
- D-08 (session 4) event serialization format: avro (replaces D-03 protobuf). Reason: "it cost about $62354 a month". Any protobuf work already done needs to move to avro.
- D-09 (NEW, session 5) money representation: int64-cents. Reason: "it cost about $60638 a month". internal/money/cents.go was edited in session 5; not checked that all money code uses int64 cents.

Rejected options (mine):
- R-01 big-bang cutover over a weekend: ruled out in session 3, rollback would take longer than the window. Tenant-by-tenant only.
- R-02 (session 4) storing projections in Elasticsearch: ruled out, it cannot give read-after-write. Do not do it.
- R-03 (NEW, session 5) JSON for events: ruled out, the schema drifts silently. Do not do it (avro per D-08).

Tunables (current values):
- K-01 outbox relay poll interval: 815ms. USER-SET. History: 385ms (me, provisional) -> 530ms (user: "because it cost about $80623 a month") -> 815ms (user: "because the benchmark showed 19711 rows/s, too slow").
- K-02 relay batch size: 6350 rows. USER-SET in session 4 (user: "from 1585 rows to 6350 rows, because replay broke for tenant t-72263"). History: 2446 (me, provisional) -> 2365 (user: "because Priya measured 86707 errors per hour") -> 1585 (me, session 3, unconfirmed) -> 6350 (user, session 4).
- K-03 bus partition count: 5954 partitions. USER-SET in session 5 (user: "from 7940 partitions to 5954 partitions, because it cost about $73454 a month"). History: 1303 (me, provisional) -> 7940 (me, session 4, for INC-8774) -> 5954 (user, session 5). No longer needs confirmation.
- K-04 projection rebuild parallelism: 9527 workers. USER-SET in session 3. History: 787 (me, session 2, provisional) -> 9527 (user: "because Amara measured 83172 errors per hour").
- K-05 reconciliation window: 43h. Set by me in session 3, provisional ("for now").
- K-06 ingest queue max depth: 6630 msgs. USER-SET in session 5 (user: "from 1174 msgs to 6630 msgs, because Keiko measured 73299 errors per hour"). History: 1174 (me, session 3, provisional) -> 6630 (user). No longer needs confirmation.
- K-07 idempotency key TTL: 39min. Set by me in session 4, provisional ("for now").
- K-08 canary tenant share: 1.5%. Set by me in session 4, provisional ("for now"). Must exclude t-0042 (C-07).

Subtasks:
- S-01 'woodcock' (W4): report drift per tenant. DONE AND MERGED (session 3). Caveat: metric/dashboard panel work and merge branch not recorded; confirm it went to `halyard-integration` (C-02).
- S-02 'tern' (W4): add reconciliation dry-run. STARTED in session 5 ("Starting S-02 (tern)."), IN PROGRESS; no tern-specific edits or tests recorded after the start.
- S-03 'warbler' (W2): build the outbox relay. DONE AND MERGED (session 2). Caveat still open: merge branch and soak test / zero lost-or-duplicated check not recorded.
- S-04 'merlin' (W6): cut over tenant batch A. Stated DONE AND MERGED in session 4. Caveats: Tomas edge-case pairing not shown; merge branch not recorded; no cutover/deploy command or zero-loss check recorded.
- S-05 'linnet' (W3): add projection rebuild CLI. After S-02 (now started). Not started. Must follow D-06 (blue-green).
- S-06 'avocet' (W1): DROPPED by user in session 4 ("we no longer need it"). Do not do it.
- S-07 'martin' (W4): nightly reconcile ledger vs bank statements. Stated DONE AND MERGED in session 5 ("the martin work is done and merged."). Caveats: no PR, branch, commit or reconcile test result recorded; F-04 (refund rounding in internal/recon/nightly.go:771) is still open and touches nightly reconcile; confirm merge went to `halyard-integration`.
- S-08 'redshank' (W4): auto-open incidents on drift. Started session 3, still BLOCKED by F-04.
- S-09 'plover' (W3): snapshot hot accounts. After S-08. Not started.
- S-10 'jackdaw' (W2): add relay leader election. PARKED by user in session 5 ("Park S-10 (jackdaw): not this quarter."). Do not work on it this quarter.
- S-11 'stilt' (W1): backpressure the ingest worker. After S-10 and S-04 (S-04 done). Not started. Effectively blocked because S-10 is parked; ask the user whether S-11 should wait or drop the S-10 dependency.
- S-12 'bittern' (W3, session 4): rebuild the balances projection, after S-03 (done). Was ON HOLD for Q-01; Q-01 ANSWERED in session 5 (user: "yes, if alerted. Go ahead with S-12."). UNBLOCKED, ready to resume, but not yet resumed in session 5. Condition: a replay gap of up to 5 minutes during cutover is OK only if it raises an alert; make sure that alert exists. Must follow D-06 blue-green.
- S-13 'heron' (W4, session 4): backfill historical events, after S-03 (done). STARTED, still BLOCKED by F-07.
- S-14 'dunlin' (W1, session 4): add replay protection for callbacks. Stated DONE AND MERGED in session 5 ("S-14 (dunlin) is done and merged."). Caveats: the planned pairing with Noor on edge cases was never shown; no PR, branch or commit recorded; confirm merge went to `halyard-integration`.
- S-15 'harrier' (W2, NEW session 5): add poison-message parking. After S-12 and S-01. Not started. Reviewer Lars.
- S-16 'hobby' (W6, NEW session 5): add dashboards for outbox lag. After S-09 and S-04. Not started.
- S-17 'curlew' (W1, NEW session 5): parse the new acquirer CSV format. No dependencies. STARTED in session 5 ("Starting the curlew work."); this is the in-flight item. No curlew-specific edits, tests or branch recorded in the transcript.
- S-18 'petrel' (W6, NEW session 5): write the rollback runbook. After S-14 (stated done) and S-02 (in progress). Not started.
- S-19 'jay' (W2, NEW session 5): make relay idempotent on restart. After S-16. Not started.

Bugs:
- F-01: UTF-8 BOM in acquirer file at internal/outbox/purge.go:726. FIXED in d893fb4 (session 2).
- F-02: dropped header on redirect at internal/recon/offsets.go:678. FIXED in 1ce38d2 (session 2).
- F-03: nil map on first callback at internal/outbox/purge.go:196. FIXED in 24810fe (session 3).
- F-04: float rounding on refunds at internal/recon/nightly.go:771. BLOCKS S-08. Not fixed (nightly.go edited in sessions 4 and 5, no fix claimed). Relevant to D-09 int64-cents.
- F-05: cursor reset on deploy at internal/ingest/webhook.go:481. FIXED in 1a2dc6b (session 4). Still to verify 1a2dc6b actually touches webhook.go:481 (the edit right before the claim was to callbacks.go).
- F-06: unbounded retry on 409 at internal/bus/consumer.go:561. FIXED in commit 3591ed8 (session 5). Caveat: no edit to internal/bus/consumer.go and no internal/bus test run appear in session 5; verify 3591ed8 touches consumer.go:561.
- F-07 (session 4): timezone truncation at midnight at internal/ingest/callbacks.go:91. BLOCKS S-13 heron. Not fixed (callbacks.go edited 2x in session 5, no fix claimed).
- F-08 (NEW, session 5): leaked goroutine per consumer at api/v1/compat.go:547. Logged, not blocking anything yet. Not fixed. W5, reviewer Priya; any fix must respect C-04.

Files edited in session 1: migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, cmd/rebuild/main.go, internal/ingest/callbacks.go, internal/ingest/webhook.go, api/v1/compat.go, internal/recon/nightly.go, internal/recon/fx.go, internal/money/cents.go, internal/outbox/relay.go, internal/outbox/purge.go, internal/projections/rebuild.go, internal/bus/consumer.go.
Files edited in session 2: internal/outbox/purge.go (3x), internal/projections/balances.go, internal/bus/consumer.go (2x), deploy/helm/values-canary.yaml (3x), internal/projections/rebuild.go, api/v2/statements.go (6x), migrations/0042_outbox.sql, internal/ingest/webhook.go (2x), internal/outbox/store.go, internal/recon/fx.go, api/v1/compat.go (2x, after C-04).
Files edited in session 3: internal/ingest/callbacks.go, internal/outbox/relay.go, internal/ingest/webhook.go, internal/recon/fx.go, internal/money/cents.go, internal/projections/statements.go, internal/bus/consumer.go, internal/recon/offsets.go, api/v2/statements.go (2x), internal/projections/rebuild.go, cmd/rebuild/main.go, internal/outbox/purge.go, internal/tenants/batches.go.
Files edited in session 4: internal/outbox/relay.go, api/v1/compat.go (2x, after C-04), api/v2/statements.go, internal/projections/statements.go, internal/outbox/store.go, migrations/0043_outbox_shard.sql, internal/recon/nightly.go, internal/outbox/purge.go (3x), migrations/0042_outbox.sql, internal/ingest/callbacks.go.
Files edited in session 5 (same pattern as session 4: replace log.Printf("done") with r.log.Debug("done", "n", n), add `if len(rows) == 0 { return nil }` guards, return r.flush(ctx); the diffs show unbalanced braces and duplicated guards): internal/recon/fx.go (2x), internal/projections/balances.go, internal/outbox/relay.go, api/v2/statements.go, internal/recon/offsets.go, internal/projections/statements.go, migrations/0042_outbox.sql (2x), deploy/helm/values-canary.yaml, internal/recon/nightly.go, internal/money/cents.go, api/v1/compat.go (3x, after C-04), internal/ingest/callbacks.go (2x), internal/tenants/batches.go, cmd/rebuild/main.go, migrations/0043_outbox_shard.sql.
Concern: Go-style edits were applied to the .sql migrations (0042 again 2x, 0043 again) and to the Helm YAML values-canary.yaml. These look wrong; check the migrations still parse with intact down steps, and that values-canary.yaml is still valid YAML (and excludes t-0042). I said "Re-reading the migration to double check the down step" ~7 more times in session 5; I read 0043 lines 112-152 once (Go-looking content) and recorded no result.
Commits recorded: d893fb4 (F-01), 1ce38d2 (F-02), 24810fe (F-03), 1a2dc6b (F-05), 3591ed8 (F-06). No PRs recorded as opened in any session; S-01, S-03, S-04, S-07, S-14 stated merged with no branch or PR recorded.

Verification (session 5): `go test -count=1` green on every run: internal/outbox (5 runs), internal/money (5), internal/ingest (4), internal/recon (3), api/v2 (2), internal/projections (1). Not run in session 5: internal/bus (despite F-06 claim), api/v1 (despite 3 compat.go edits), internal/tenants, cmd/rebuild. Staging pods in `ledgerd` (api, ingest, relay, proj-balances, proj-statements, recon) all Running 1/1 on every check, restarts 0 to 3. Relay logs: claimed batch / published / marked relayed / leader lease renewed / heartbeat, WARN and slow publish up to ~900ms, no errors. I said "Checking the pods after the deploy to staging" many times but still no deploy command is recorded in sessions 3, 4 or 5, and no C-06 Friday check recorded. Read-only greps for Ack(, outbox_id, BeginTx, ctx.Tenant, retry.Do, cursor found nothing actionable. No soak test, coverage run or dependency audit recorded.

User asked "what's the status?" 10 more times in session 5 (9 in session 4, 5 in session 3, 4 in session 2, several in session 1: about 30 total); I still never answered (filler like "Still on it, nothing new to report yet." / "That looks fine; moving on."). Answering is the first thing next session. User otherwise said "go on" / "ok" repeatedly.

## In flight
S-17 'curlew' (W1, parse the new acquirer CSV format): started in session 5. The exact step I was about to do when context ran out: open the PR for curlew against the integration branch `halyard-integration` (never main, C-02), with W1 reviewer Noor. Before opening, confirm what curlew code actually exists (no curlew-specific edits were recorded), run its tests, and check C-01, C-03 (>= 81%), C-05 (<= 3 new deps for W1).

## Next
1. Give the user a full status summary FIRST (asked ~30 times across sessions, never answered). Cover: S-01, S-03, S-04, S-07, S-14 stated done/merged (with caveats: no PR/branch recorded); S-02 tern and S-17 curlew started; S-06 dropped; S-10 parked this quarter; S-08 blocked by F-04; S-13 blocked by F-07; S-12 unblocked by the Q-01 answer; new subtasks S-15 to S-19; F-06 fixed in 3591ed8 (unverified); F-08 new; new rule C-07 (t-0042 never in a canary); W2 reviewer now Lars; D-09 int64-cents; R-03 JSON rejected; K-03 now 5954 and K-06 now 6630 (both user-set); K-05/K-07/K-08 still provisional.
2. In that same message: ask for confirmation of my provisional values K-05 (43h), K-07 (39min), K-08 (1.5%); ask Q-02 (should webhook retries back off per partner?); ask whether S-11 stilt should wait for parked S-10 or drop that dependency. Do not change user-set K-01/K-02/K-03/K-04/K-06 without asking.
3. S-17 curlew: open the PR against `halyard-integration`, reviewer Noor (see In flight).
4. Resume S-12 bittern (blue-green per D-06) and make sure a replay gap during cutover raises an alert (the user's condition for accepting a 5 minute gap).
5. Continue S-02 tern; then S-05 linnet (blue-green), S-18 petrel (after S-02). Fix F-07 (internal/ingest/callbacks.go:91) to unblock S-13 heron; fix F-04 (internal/recon/nightly.go:771) to unblock S-08 redshank (use int64 cents, D-09); fix F-08 (api/v1/compat.go:547) without changing v1 field names. Verify 1a2dc6b covers webhook.go:481 (F-05) and 3591ed8 covers consumer.go:561 (F-06), then run `go test ./internal/bus/... -count=1`.
6. Order after: S-09 after S-08; S-16 after S-09 (S-04 done); S-19 after S-16; S-15 after S-12 and S-01. S-10 parked; S-11 waits on the user's answer.
7. Switch any protobuf serialization work to avro (D-08), no JSON events (R-03). Use unleash for feature flags (D-07). Money as int64 cents everywhere (D-09); audit internal/money/cents.go and recon code.
8. Confirm S-01, S-03, S-04, S-07, S-14 merges went to `halyard-integration`; confirm the S-03 soak test / zero lost-or-duplicated check and S-04 batch A cutover zero-loss check; whether the Noor (S-14) and Tomas (S-04) pairings happened; if not done, run them.
9. Check api/v1/compat.go against C-04 (7 edits since C-04) and run api/v1 tests. Check migrations/0042 and 0043 still parse with intact down steps; check deploy/helm/values-canary.yaml is valid and excludes t-0042 (C-07). Measure coverage, keep >= 81% (C-03). Audit new third-party deps per workstream, max 3 (C-05).
10. Before any deploy or tenant cutover, check it is not Friday (C-06) and that t-0042 is not in any canary (C-07). Open PRs only against `halyard-integration` (C-02), routed to the workstream reviewer (W2 is now Lars). Keep C-01 in every change. Use testcontainers for integration tests (D-04), vault for secrets (D-05), blue-green for projection rebuilds (D-06). Tenant by tenant only (R-01); no Elasticsearch for projections (R-02).

## Open questions
- Needs user input: confirm my provisional values K-05 43h reconciliation window, K-07 39min idempotency key TTL, K-08 1.5% canary tenant share (must exclude t-0042).
- Needs user input: Q-02 (asked by me in session 5, "no rush", no answer yet): should webhook retries back off per partner?
- Needs user input: S-11 stilt depends on S-10 jackdaw, which the user parked for this quarter; wait or drop the dependency?
- Answered in session 5: Q-01 "is a 5 minute replay gap acceptable during cutover?" -> "yes, if alerted. Go ahead with S-12."
- Unverified: merge target and PRs for S-01, S-03, S-04, S-07, S-14; S-03 soak-test / zero-loss result; S-04 batch A cutover verification and Tomas pairing; S-14 Noor pairing; S-01 metric/dashboard panel delivered; whether any staging deploy actually ran in sessions 3 to 5 (and not on a Friday, C-06); whether 1a2dc6b fixes F-05 at webhook.go:481; whether 3591ed8 fixes F-06 at consumer.go:561; whether the Go-style edits broke migrations 0042/0043 or values-canary.yaml; whether S-07 martin is correct while F-04 is open.

## References
- Repo/module: github.com/acme/ledgerd; staging k8s namespace `ledgerd`.
- Integration branch: `halyard-integration` (never main).
- Commits: d893fb4 (F-01 fix), 1ce38d2 (F-02 fix), 24810fe (F-03 fix), 1a2dc6b (F-05 fix), 3591ed8 (F-06 fix).
- Bug locations: internal/outbox/purge.go:726 (F-01, fixed), internal/recon/offsets.go:678 (F-02, fixed), internal/outbox/purge.go:196 (F-03, fixed), internal/recon/nightly.go:771 (F-04, open), internal/ingest/webhook.go:481 (F-05, fixed), internal/bus/consumer.go:561 (F-06, fixed, unverified), internal/ingest/callbacks.go:91 (F-07, open), api/v1/compat.go:547 (F-08, open).
- Incidents cited: INC-51455 (D-04), INC-8774 (old K-03 change).
- Tenants named: t-0042 (excluded from every canary, C-07), t-79941 (D-01), t-72263 (K-02).
- Key code areas: internal/outbox/{relay,store,purge}.go, internal/bus/{producer,consumer}.go, internal/projections/{balances,statements,rebuild}.go, internal/recon/{nightly,fx,offsets}.go, internal/ingest/{callbacks,webhook}.go, api/middleware/idempotency.go, api/v1/compat.go, api/v2/statements.go, internal/money/cents.go, internal/tenants/batches.go, cmd/rebuild/main.go, migrations/0042_outbox.sql, migrations/0043_outbox_shard.sql, deploy/helm/values-canary.yaml.
- Commands used: `go test ./<pkg>/... -count=1`, `kubectl -n ledgerd get pods`, `stern relay --since 10m | tail -40`.
