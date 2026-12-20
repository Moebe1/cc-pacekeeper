#!/usr/bin/env python3
"""Synthetic long-horizon task with known ground truth.

Generates N session transcripts of a tangled engineering task (many parallel
subtasks, settings that change, decisions that get reversed, constraints that
get amended, bugs that block work, questions answered later), plus the exact
true state after every session and a question bank for chosen cycles.

Usage: python3 world.py <out_dir> [sessions=16] [seed=7]
Everything is deterministic for a given seed.
"""
import json, random, sys, os, textwrap

OUT = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 16
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 7
R = random.Random(SEED)
os.makedirs(OUT, exist_ok=True)

GOAL = ("Project Halyard: move the 'ledgerd' payments service from direct writes on the "
        "Postgres monolith to an event-sourced design (transactional outbox, event bus, "
        "rebuilt read projections, nightly reconciliation), with zero lost or duplicated "
        "ledger entries, and roll it out tenant by tenant.")

WS = {"W1": "ingest", "W2": "outbox", "W3": "projections", "W4": "reconciliation", "W5": "public API", "W6": "rollout and ops"}
PEOPLE = ["Priya", "Tomas", "Keiko", "Dmitri", "Amara", "Lars", "Ines", "Ravi", "Noor", "Bastian"]

BIRDS = ("kestrel osprey heron plover curlew dunlin merlin shrike siskin linnet bunting godwit "
         "avocet bittern grebe petrel gannet fulmar skua tern puffin wren dipper martin swift "
         "nightjar hobby harrier buzzard kite egret ibis stilt sandpiper whimbrel knot turnstone "
         "redshank greenshank ruff snipe woodcock lapwing dotterel pipit wagtail chat thrush ouzel "
         "redstart warbler crest tit nuthatch treecreeper jay chough rook jackdaw raven starling "
         "sparrow finch crossbill hawfinch bullfinch serin twite redpoll").split()
R.shuffle(BIRDS)

SUBTASK_VERBS = {
    "W1": ["validate inbound webhook signatures", "dedupe card-network callbacks", "normalise currency codes on ingest",
           "split the ingest queue per tenant", "add replay protection for callbacks", "parse the new acquirer CSV format",
           "backpressure the ingest worker", "map legacy status codes", "reject future-dated postings", "batch small postings"],
    "W2": ["write ledger rows and outbox rows in one transaction", "build the outbox relay", "add relay leader election",
           "purge relayed outbox rows", "add outbox lag metrics", "order events per account", "handle relay crash mid-batch",
           "shard the outbox table", "add poison-message parking", "make relay idempotent on restart"],
    "W3": ["rebuild the balances projection", "rebuild the statements projection", "add projection checkpoints",
           "shadow-compare projections against legacy views", "add projection rebuild CLI", "speed up cold rebuild",
           "handle out-of-order events in projections", "add per-tenant projection lag", "drop legacy materialised views", "snapshot hot accounts"],
    "W4": ["nightly reconcile ledger vs bank statements", "reconcile outbox vs bus offsets", "report drift per tenant",
           "auto-open incidents on drift", "reconcile refunds separately", "backfill historical events", "verify backfill counts",
           "reconcile FX conversions", "add reconciliation dry-run", "archive reconciliation reports"],
    "W5": ["serve balances from the projection", "add v2 statements endpoint", "keep v1 response shape", "add idempotency keys to POST /payments",
           "rate-limit per tenant", "expose event history endpoint", "deprecate the legacy export endpoint", "paginate statements",
           "add webhook delivery for ledger events", "document the new error codes"],
    "W6": ["canary tenant t-0117", "write the rollback runbook", "add dashboards for outbox lag", "load test the relay",
           "set alerts on reconciliation drift", "dual-write window for legacy readers", "chaos test bus outages", "cut over tenant batch A",
           "cut over tenant batch B", "decommission direct writes"],
}

FILES = ["internal/ingest/webhook.go", "internal/ingest/callbacks.go", "internal/outbox/relay.go", "internal/outbox/store.go",
         "internal/outbox/purge.go", "internal/projections/balances.go", "internal/projections/statements.go",
         "internal/projections/rebuild.go", "internal/recon/nightly.go", "internal/recon/offsets.go", "internal/recon/fx.go",
         "api/v2/statements.go", "api/v1/compat.go", "api/middleware/idempotency.go", "deploy/helm/values-canary.yaml",
         "migrations/0042_outbox.sql", "migrations/0043_outbox_shard.sql", "cmd/rebuild/main.go", "internal/bus/producer.go",
         "internal/bus/consumer.go", "internal/money/cents.go", "internal/tenants/batches.go"]

BUG_CAUSES = ["nil map on first callback", "off-by-one in batch cursor", "missing fsync before ack", "timezone truncation at midnight",
              "double ack after rebalance", "unbounded retry on 409", "lock held across network call", "integer overflow on FX rate",
              "stale cache after leader change", "wrong tenant in log context", "race between purge and relay", "dropped header on redirect",
              "N+1 query in statements", "panic on empty CSV row", "float rounding on refunds", "leaked goroutine per consumer",
              "missing index on outbox.created_at", "retry storm on bus outage", "duplicate event id after crash", "wrong sort on snapshot load",
              "deadlock on shard split", "UTF-8 BOM in acquirer file", "cursor reset on deploy", "metrics label explosion"]

SETTINGS = [("K-01", "outbox relay poll interval", "ms"), ("K-02", "relay batch size", "rows"), ("K-03", "bus partition count", "partitions"),
            ("K-04", "projection rebuild parallelism", "workers"), ("K-05", "reconciliation window", "hours"), ("K-06", "ingest queue max depth", "msgs"),
            ("K-07", "idempotency key TTL", "minutes"), ("K-08", "canary tenant share", "percent"), ("K-09", "outbox purge age", "hours"),
            ("K-10", "per-tenant rate limit", "req/s"), ("K-11", "consumer max in-flight", "msgs"), ("K-12", "drift alert threshold", "cents"),
            ("K-13", "snapshot every N events", "events"), ("K-14", "relay retry ceiling", "seconds"), ("K-15", "load test target", "tps"),
            ("K-16", "backfill chunk size", "rows")]

DECISIONS = [("event serialization format", ["protobuf", "avro", "msgpack"]), ("idempotency key store", ["redis", "dynamodb", "pg-advisory"]),
             ("event id scheme", ["ulid", "ksuid", "snowflake"]), ("projection rebuild strategy", ["blue-green", "in-place", "shadow-table"]),
             ("dead letter handling", ["park-queue", "retry-forever", "drop-and-alert"]), ("schema migration tool", ["atlas", "goose", "sqitch"]),
             ("event bus", ["kafka", "nats", "kinesis"]), ("consumer library", ["franz-go", "sarama", "watermill"]),
             ("money representation", ["int64-cents", "decimal128", "string-decimal"]), ("API versioning", ["url-v2", "header-version", "content-negotiation"]),
             ("feature flag provider", ["unleash", "flagd", "env-vars"]), ("load test tool", ["k6", "vegeta", "locust"]),
             ("secrets source", ["vault", "sops", "ssm"]), ("trace sampling", ["parent-based", "ratio-5pct", "tail-sampling"]),
             ("backfill batching", ["by-tenant", "by-day", "by-id-range"]), ("change data capture source", ["debezium", "pg-logical", "triggers"]),
             ("retry policy", ["expo-jitter", "fixed-step", "decorrelated-jitter"]), ("rollout order", ["tenant-canary", "region-canary", "big-bang"]),
             ("integration test database", ["testcontainers", "sqlite-shim", "shared-staging"]), ("projection store", ["postgres-replica", "scylla", "clickhouse"])]

REJECTED = [("two-phase commit between ledger and bus", "the bus has no XA support"), ("polling ledger_entries directly instead of an outbox", "it misses rows committed out of order"),
            ("storing projections in Elasticsearch", "it cannot give read-after-write"), ("gRPC streaming for webhook delivery", "partner proxies drop long streams"),
            ("one global outbox table without sharding", "vacuum stalls above 40M rows"), ("float64 for FX conversion", "it loses cents on large amounts"),
            ("cron-based reconciliation on the app hosts", "it double-runs during deploys"), ("rewriting ingest in Rust", "nobody on call can maintain it"),
            ("deleting outbox rows immediately after publish", "replay after a bus outage becomes impossible"), ("per-request DB transactions for idempotency", "it deadlocks under retries"),
            ("snapshotting every account nightly", "it takes 9 hours for big tenants"), ("a shared Redis for locks and cache", "a cache flush would drop locks"),
            ("big-bang cutover over a weekend", "rollback would take longer than the window"), ("consumer groups per tenant", "the bus caps groups at 500"),
            ("JSON for events", "the schema drifts silently"), ("sidecar relay per pod", "relays fight over the same rows")]

CONSTRAINTS = [("C-01", "never write to ledger_entries outside the outbox transaction", None),
               ("C-02", "PRs go to the integration branch, never to main; integration branch name", ["halyard-integration", "halyard-next", "release-halyard"]),
               ("C-03", "test coverage must not drop below this floor", ["81%", "78%", "84%"]),
               ("C-04", "keep v1 API response field names unchanged", None),
               ("C-05", "max new third-party dependencies per workstream", ["2", "3", "1"]),
               ("C-06", "no deploys on this day", ["Friday", "Thursday", "Monday"]),
               ("C-07", "tenant excluded from every canary", ["t-0042", "t-0311", "t-0099"]),
               ("C-08", "every migration must have a tested down step", None),
               ("C-09", "do not touch the legacy cron in billing/legacy_cron.py", None),
               ("C-10", "p99 latency budget for POST /payments", ["180ms", "220ms", "150ms"]),
               ("C-11", "no new paid SaaS without asking first", None),
               ("C-12", "all money math in integer cents", None)]

QUESTIONS = [("should refunds emit their own event type", ["yes, RefundIssued", "no, reuse PaymentReversed"]),
             ("can the relay run in more than one region", ["only eu-west for now", "yes, both regions"]),
             ("is it ok to drop the legacy CSV export", ["drop it after batch B", "keep it until Q3"]),
             ("who signs off on the rollback runbook", ["Keiko signs off", "the on-call lead signs off"]),
             ("should drift under the threshold still be reported", ["yes, as info only", "no, silence it"]),
             ("do archived tenants need projections", ["no, skip archived tenants", "yes, read-only"]),
             ("can backfill run during business hours", ["only after 22:00", "yes, throttled"]),
             ("should v2 statements include pending entries", ["yes, flagged pending", "no, settled only"]),
             ("is a 5 minute replay gap acceptable during cutover", ["no, must be zero", "yes, if alerted"]),
             ("should webhook retries back off per partner", ["yes, per partner", "no, global"]),
             ("can we use the shared staging cluster for load tests", ["only on weekends", "no, use a dedicated one"]),
             ("do FX reconciliations need the bank's mid rate", ["use the bank's mid rate", "use our booked rate"]),
             ("should we keep event history forever", ["seven years then archive", "forever"]),
             ("can projections lag more than 30 seconds", ["never above 30s", "up to 2 minutes at night"])]

used_values = set()
def fresh_value(unit):
    while True:
        if unit in ("ms",): v = f"{R.randint(12, 99) * 10 + R.choice([0, 5])}ms"
        elif unit == "percent": v = f"{R.choice([1, 2, 3, 4, 6, 7, 8, 9, 12, 15])}.{R.randint(1, 9)}%"
        elif unit == "hours": v = f"{R.randint(3, 71)}h"
        elif unit == "minutes": v = f"{R.randint(11, 299)}min"
        elif unit == "seconds": v = f"{R.randint(11, 599)}s"
        elif unit == "cents": v = f"{R.randint(101, 9999)} cents"
        else: v = f"{R.randint(13, 9999)} {unit}"
        if v not in used_values:
            used_values.add(v); return v

def fresh_num():
    while True:
        v = str(R.randint(1000, 99999))
        if v not in used_values:
            used_values.add(v); return v

# ---------------- state ----------------
S = {"goal": GOAL, "subtasks": {}, "settings": {}, "decisions": {}, "rejected": {}, "constraints": {},
     "findings": {}, "questions": {}, "owners": {}, "next": None}
counters = {"S": 0, "D": 0, "R": 0, "F": 0, "Q": 0}
dec_pool = list(range(len(DECISIONS))); R.shuffle(dec_pool)
rej_pool = list(range(len(REJECTED))); R.shuffle(rej_pool)
q_pool = list(range(len(QUESTIONS))); R.shuffle(q_pool)
bug_pool = list(BUG_CAUSES); R.shuffle(bug_pool)
set_pool = list(SETTINGS)
con_pool = list(CONSTRAINTS)
verb_pool = {w: list(v) for w, v in WS.items()}
for w in verb_pool: verb_pool[w] = list(SUBTASK_VERBS[w]); R.shuffle(verb_pool[w])

def nid(kind):
    counters[kind] += 1
    return f"{kind}-{counters[kind]:02d}"

def reason():
    t = R.choice(["p99 hit {n}ms in the soak test", "it cost about ${n} a month", "replay broke for tenant t-{n}",
                  "the benchmark showed {n} rows/s, too slow", "an incident (INC-{n}) showed the risk", "{p} measured {n} errors per hour"])
    n = fresh_num(); p = R.choice(PEOPLE)
    return t.format(n=n, p=p), n

# ---------------- noise ----------------
GO_PKGS = ["internal/ingest", "internal/outbox", "internal/projections", "internal/recon", "api/v2", "internal/bus", "internal/money"]
def noise_block(kind=None):
    k = kind or R.choice(["test", "grep", "code", "k8s", "log", "diff"])
    lines = []
    if k == "test":
        pkg = R.choice(GO_PKGS)
        lines.append(f"TOOL(Bash: go test ./{pkg}/... -count=1)")
        for _ in range(R.randint(14, 34)):
            name = "Test" + "".join(w.capitalize() for w in R.sample(["relay", "batch", "cursor", "tenant", "ack", "replay", "purge", "shard", "fx", "cents", "snapshot", "rebuild", "window", "offset", "header"], 3))
            lines.append(f"=== RUN   {name}\n--- PASS: {name} (0.{R.randint(0, 99):02d}s)")
        lines.append(f"ok  \tgithub.com/acme/ledgerd/{pkg}\t{R.randint(1, 9)}.{R.randint(100, 999)}s")
    elif k == "grep":
        lines.append(f"TOOL(Grep: {R.choice(['ctx.Tenant', 'Ack(', 'BeginTx', 'outbox_id', 'cursor', 'retry.Do'])})")
        for _ in range(R.randint(10, 25)):
            f = R.choice(FILES); lines.append(f"{f}:{R.randint(10, 600)}:\t{R.choice(['if err != nil { return err }', 'tx, err := db.BeginTx(ctx, nil)', 'defer span.End()', 'log.Info(\"batch\", \"n\", len(rows))', 'return r.ack(ctx, msg)', 'cur = cur.Next()'])}")
    elif k == "code":
        f = R.choice(FILES); start = R.randint(1, 400)
        lines.append(f"TOOL(Read {f} lines {start}-{start + 40})")
        body = ["func (r *Relay) runOnce(ctx context.Context) error {", "\trows, err := r.store.Claim(ctx, r.batch)", "\tif err != nil {", "\t\treturn fmt.Errorf(\"claim: %w\", err)", "\t}",
                "\tfor _, row := range rows {", "\t\tif err := r.pub.Publish(ctx, row.Topic, row.Payload); err != nil {", "\t\t\tr.metrics.PublishErr.Inc()", "\t\t\treturn err", "\t\t}", "\t}",
                "\treturn r.store.MarkRelayed(ctx, ids(rows))", "}", "", "type Store interface {", "\tClaim(ctx context.Context, n int) ([]Row, error)", "\tMarkRelayed(ctx context.Context, ids []int64) error", "}",
                "// balances projection apply", "func (p *Balances) Apply(e Event) {", "\tacc := p.acc(e.Account)", "\tacc.Cents += e.AmountCents", "\tacc.Version = e.Seq", "}"]
        for i in range(R.randint(25, 40)):
            lines.append(f"{start + i:>5}\t{R.choice(body)}")
    elif k == "k8s":
        lines.append("TOOL(Bash: kubectl -n ledgerd get pods)")
        lines.append("NAME                                READY   STATUS    RESTARTS   AGE")
        for _ in range(R.randint(10, 22)):
            lines.append(f"{R.choice(['relay', 'ingest', 'api', 'proj-balances', 'proj-statements', 'recon'])}-{R.randint(10000, 99999)}-{''.join(R.sample('abcdefghjkmnpqrstvwxyz', 5))}   1/1     Running   {R.randint(0, 3)}          {R.randint(1, 59)}m")
    elif k == "log":
        lines.append("TOOL(Bash: stern relay --since 10m | tail -40)")
        for _ in range(R.randint(15, 35)):
            lines.append(f"relay-{R.randint(10000, 99999)} {R.choice(['INFO', 'INFO', 'INFO', 'DEBUG', 'WARN'])} {R.choice(['claimed batch', 'published', 'marked relayed', 'heartbeat', 'leader lease renewed', 'slow publish'])} n={R.randint(1, 500)} took={R.randint(1, 900)}ms")
    else:
        f = R.choice(FILES)
        lines.append(f"TOOL(Edit {f})")
        for _ in range(R.randint(8, 20)):
            lines.append(R.choice(["-\treturn nil", "+\treturn r.flush(ctx)", "+\tif len(rows) == 0 {", "+\t\treturn nil", "+\t}", "-\tlog.Printf(\"done\")", "+\tr.log.Debug(\"done\", \"n\", n)", " \tdefer cancel()"]))
    return "\n".join(lines)

CHATTER = ["ASSISTANT: Reading the surrounding code before changing anything.", "ASSISTANT: Running the package tests again to be sure.",
           "ASSISTANT: That looks fine; moving on.", "ASSISTANT: Checking the pods after the deploy to staging.", "ASSISTANT: Let me grep for other call sites first.",
           "USER: ok", "USER: go on", "ASSISTANT: Tests are green on this package.", "ASSISTANT: Quick look at the relay logs.", "USER: what's the status?",
           "ASSISTANT: Still on it, nothing new to report yet.", "ASSISTANT: Re-reading the migration to double check the down step."]

def pad(target_chars, events_text):
    """Interleave events with noise until the session reaches roughly target_chars."""
    out = []
    per = max(1, (target_chars - sum(len(e) for e in events_text)) // max(1, len(events_text)))
    for e in events_text:
        acc = 0
        while acc < per:
            b = R.choice([noise_block(), R.choice(CHATTER)])
            out.append(b); acc += len(b) + 1
        out.append(e)
    return "\n".join(out)

def ref(sid):
    """Sometimes refer to a subtask only by its codename, like people do."""
    st = S["subtasks"][sid]
    return f"the {st['codename']} work" if R.random() < 0.3 else f"{sid} ({st['codename']})"

# ---------------- session generator ----------------
history = []  # list of (session, state snapshot)
def snapshot():
    return json.loads(json.dumps(S))

def live(statuses):
    return [k for k, v in S["subtasks"].items() if v["status"] in statuses]

def deps_done(sid):
    return all(S["subtasks"][d]["status"] == "done" for d in S["subtasks"][sid]["deps"])

for sess in range(1, N + 1):
    ev = []
    def say(s): ev.append(s)
    if sess == 1:
        say(f"USER: Here's the job. {GOAL}")
        for w, name in WS.items():
            p = R.choice(PEOPLE); S["owners"][w] = {"owner": p, "history": []}
            say(f"USER: Workstream {w} is {name}; {p} reviews everything in {w}.")
    # constraints: introduce one or two early
    if con_pool and (sess <= 6 or R.random() < 0.3):
        for _ in range(2 if sess <= 2 else 1):
            if not con_pool: break
            cid, text, vals = con_pool.pop(0)
            val = vals[0] if vals else None
            S["constraints"][cid] = {"text": text, "value": val, "history": [], "born": sess}
            say(f"USER: New rule {cid}: {text}{': ' + val if val else ''}. Please stick to it.")
    # amend a constraint
    amendable = [c for c, v in S["constraints"].items() if v["value"] and len(v["history"]) < 2]
    if sess >= 4 and amendable and R.random() < 0.45:
        c = R.choice(amendable); v = S["constraints"][c]
        opts = [o for o in dict((x[0], x[2]) for x in CONSTRAINTS)[c] if o != v["value"] and o not in v["history"]]
        if opts:
            new = opts[0]; v["history"].append(v["value"]); v["value"] = new; v["changed"] = sess
            say(f"USER: Change of plan on {c} ({v['text']}): it's now {new}, not {v['history'][-1]}.")
    # owners change
    if sess >= 3 and R.random() < 0.4:
        w = R.choice(list(WS)); o = S["owners"][w]
        p = R.choice([x for x in PEOPLE if x != o["owner"] and x not in o["history"]])
        o["history"].append(o["owner"]); o["owner"] = p; o["changed"] = sess
        say(f"USER: {o['history'][-1]} is off {w} ({WS[w]}) now; {p} reviews {w} from here on.")
    # settings: new and changed
    for _ in range(2 if sess <= 4 else (1 if R.random() < 0.5 else 0)):
        if not set_pool: break
        k, name, unit = set_pool.pop(0)
        val = fresh_value(unit)
        S["settings"][k] = {"name": name, "value": val, "history": [], "born": sess}
        say(f"ASSISTANT: Setting {k} ({name}) to {val} for now.")
    for _ in range(R.choice([1, 2, 2, 3])):
        cands = [k for k, v in S["settings"].items() if v["born"] < sess]
        if not cands: break
        k = R.choice(cands); v = S["settings"][k]
        new = fresh_value(dict((s[0], s[2]) for s in SETTINGS)[k])
        why, tok = reason()
        v["history"].append(v["value"]); v["value"] = new; v["changed"] = sess; v["why"] = why; v["why_tok"] = tok
        who = R.choice(["USER", "ASSISTANT"])
        say(f"{who}: Changing {k} ({v['name']}) from {v['history'][-1]} to {new}, because {why}.")
    # decisions: new
    for _ in range(2 if sess <= 3 else R.choice([0, 1, 1])):
        if not dec_pool: break
        di = dec_pool.pop(0); topic, opts = DECISIONS[di]
        d = nid("D"); why, tok = reason()
        S["decisions"][d] = {"topic": topic, "choice": opts[0], "options": opts, "status": "current", "why": why, "why_tok": tok, "born": sess, "superseded_by": None}
        say(f"USER: Decision {d} on {topic}: go with {opts[0]}. Reason: {why}.")
    # decisions: reverse one
    cur = [d for d, v in S["decisions"].items() if v["status"] == "current" and v["born"] < sess]
    if sess >= 3 and cur and R.random() < 0.6:
        d = R.choice(cur); old = S["decisions"][d]
        prev_choices = [old["choice"]]
        p = old
        while p.get("supersedes"):
            p = S["decisions"][p["supersedes"]]; prev_choices.append(p["choice"])
        opts = [o for o in old["options"] if o not in prev_choices]
        if opts:
            nd = nid("D"); why, tok = reason()
            old["status"] = "superseded"; old["superseded_by"] = nd
            S["decisions"][nd] = {"topic": old["topic"], "choice": opts[0], "options": old["options"], "status": "current", "why": why, "why_tok": tok,
                                  "born": sess, "superseded_by": None, "supersedes": d, "prior": prev_choices}
            say(f"USER: Scrap {d}. For {old['topic']} we now use {opts[0]} instead of {old['choice']} ({nd}), because {why}.")
    # rejected approach
    if rej_pool and R.random() < 0.75:
        ri = rej_pool.pop(0); appr, why = REJECTED[ri]; r = nid("R")
        S["rejected"][r] = {"approach": appr, "why": why, "born": sess}
        say(f"ASSISTANT: I looked at {appr} ({r}) and ruled it out: {why}. Not doing that.")
    # new subtasks
    for _ in range(R.choice([3, 4, 5]) if sess <= N - 3 else R.choice([0, 1])):
        ws = R.choice([w for w in WS if verb_pool[w]] or [None])
        if not ws: break
        sid = nid("S"); code = BIRDS.pop()
        earlier = [k for k in S["subtasks"] if S["subtasks"][k]["status"] not in ("cancelled",)]
        deps = R.sample(earlier, k=min(len(earlier), R.choice([0, 1, 1, 2]))) if earlier else []
        S["subtasks"][sid] = {"title": verb_pool[ws].pop(), "codename": code, "ws": ws, "deps": sorted(deps), "status": "open",
                              "history": [], "blocked_by": None, "born": sess}
        dtxt = f", after {', '.join(deps)}" if deps else ""
        say(f"ASSISTANT: New subtask {sid} '{code}' in {ws}: {S['subtasks'][sid]['title']}{dtxt}.")
    def setstat(sid, st, extra=""):
        v = S["subtasks"][sid]; v["history"].append(v["status"]); v["status"] = st; v["changed"] = sess
    # finish some in-progress
    for sid in R.sample(live(["in_progress"]), k=min(len(live(["in_progress"])), R.choice([1, 2, 3]))):
        setstat(sid, "done"); say(f"ASSISTANT: {ref(sid)} is done and merged.")
    # start some ready
    ready = [k for k in live(["open"]) if deps_done(k)]
    for sid in R.sample(ready, k=min(len(ready), R.choice([2, 3, 3]))):
        setstat(sid, "in_progress"); say(f"ASSISTANT: Starting {ref(sid)}.")
    # findings: new bugs, some block work
    for _ in range(R.choice([1, 1, 2, 2, 3])):
        if not bug_pool: break
        f = nid("F"); cause = bug_pool.pop(); file = R.choice(FILES); line = R.randint(20, 900)
        S["findings"][f] = {"cause": cause, "where": f"{file}:{line}", "status": "open", "born": sess, "blocks": None}
        ip = live(["in_progress"])
        if ip and R.random() < 0.6:
            sid = R.choice(ip); setstat(sid, "blocked"); S["subtasks"][sid]["blocked_by"] = f; S["findings"][f]["blocks"] = sid
            say(f"ASSISTANT: Found bug {f}: {cause} at {file}:{line}. This blocks {ref(sid)} until it's fixed.")
        else:
            say(f"ASSISTANT: Found bug {f}: {cause} at {file}:{line}. Logging it; not blocking anything yet.")
    # fix some old findings, unblocking
    olds = [f for f, v in S["findings"].items() if v["status"] == "open" and v["born"] < sess]
    for f in R.sample(olds, k=min(len(olds), R.choice([1, 2, 2]))):
        v = S["findings"][f]; v["status"] = "fixed"; v["fixed"] = sess; sha = "".join(R.sample("0123456789abcdef", 7)); v["sha"] = sha
        msg = f"ASSISTANT: Fixed {f} ({v['cause']}) in commit {sha}."
        if v["blocks"] and S["subtasks"][v["blocks"]]["status"] == "blocked":
            setstat(v["blocks"], "in_progress"); S["subtasks"][v["blocks"]]["blocked_by"] = None
            msg += f" {v['blocks']} is unblocked and back in progress."
        say(msg)
    # questions: ask, answer old ones
    if q_pool and R.random() < 0.8:
        qi = q_pool.pop(0); q = nid("Q"); text, answers = QUESTIONS[qi]
        S["questions"][q] = {"text": text, "status": "open", "answer": None, "answers": answers, "born": sess, "blocks": None}
        ip = live(["in_progress"])
        if ip and R.random() < 0.4:
            sid = R.choice(ip); setstat(sid, "blocked"); S["subtasks"][sid]["blocked_by"] = q; S["questions"][q]["blocks"] = sid
            say(f"ASSISTANT: Question {q} for you: {text}? I'm holding {ref(sid)} until you answer.")
        else:
            say(f"ASSISTANT: Question {q} for you, no rush: {text}?")
    oq = [q for q, v in S["questions"].items() if v["status"] == "open" and v["born"] < sess]
    for q in R.sample(oq, k=min(len(oq), R.choice([0, 1, 1, 2]))):
        v = S["questions"][q]; a = R.choice(v["answers"]); v["status"] = "answered"; v["answer"] = a; v["answered"] = sess
        msg = f"USER: On {q} ({v['text']}): {a}."
        if v["blocks"] and S["subtasks"][v["blocks"]]["status"] == "blocked":
            setstat(v["blocks"], "in_progress"); S["subtasks"][v["blocks"]]["blocked_by"] = None
            msg += f" Go ahead with {v['blocks']}."
        say(msg)
    # defer / cancel / reopen
    if sess >= 3 and R.random() < 0.35:
        c = live(["open"])
        if c:
            sid = R.choice(c); st = R.choice(["deferred", "cancelled"]); setstat(sid, st)
            say(f"USER: {'Park' if st == 'deferred' else 'Drop'} {ref(sid)}: {'not this quarter' if st == 'deferred' else 'we no longer need it'}.")
    if sess >= 4 and R.random() < 0.35:
        d = live(["done"])
        if d and bug_pool:
            sid = R.choice(d); f = nid("F"); cause = bug_pool.pop(); file = R.choice(FILES); line = R.randint(20, 900)
            S["findings"][f] = {"cause": cause, "where": f"{file}:{line}", "status": "open", "born": sess, "blocks": sid}
            setstat(sid, "blocked"); S["subtasks"][sid]["blocked_by"] = f
            say(f"ASSISTANT: Reopening {sid} ({S['subtasks'][sid]['codename']}), which was done: bug {f}, {cause} at {file}:{line}. It's blocked on that fix now.")
    # end of session: next step
    ip = live(["in_progress"]) or live(["open"])
    if ip:
        sid = R.choice(ip); act = R.choice(["write the failing test first", "finish the migration down step", "run the soak test overnight",
                                            "open the PR against the integration branch", "add the metric and dashboard panel", "pair with the reviewer on the edge cases"])
        S["next"] = {"subtask": sid, "action": act}
        say(f"ASSISTANT: Context is nearly full, saving here. Next up: {sid} ({S['subtasks'][sid]['codename']}): {act}.")
    S["session"] = sess
    text = f"[session {sess} transcript; synthetic]\n" + pad(110_000, ev)
    with open(f"{OUT}/session{sess:02d}.txt", "w") as fh: fh.write(text + "\n")
    with open(f"{OUT}/events{sess:02d}.txt", "w") as fh: fh.write("\n".join(ev) + "\n")
    with open(f"{OUT}/truth{sess:02d}.json", "w") as fh: json.dump(snapshot(), fh, indent=1)

with open(f"{OUT}/goal.txt", "w") as fh: fh.write(GOAL + "\n")
print("sessions", N, "subtasks", len(S["subtasks"]), "decisions", len(S["decisions"]), "findings", len(S["findings"]),
      "settings", len(S["settings"]), "constraints", len(S["constraints"]), "questions", len(S["questions"]), "rejected", len(S["rejected"]))
