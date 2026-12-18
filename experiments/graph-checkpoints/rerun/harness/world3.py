#!/usr/bin/env python3
"""world3: a long engineering task with known ground truth, built to look like
real Claude Code sessions rather than a list of tagged facts.

Differences from world.py (the first experiment):
- Facts are stated in prose. Only some items carry ids; most are named the way
  people name things in chat ("the reindex job", "Noor's retry idea").
- Long-range dependencies: rules and rejections from cycles 1-2 only matter in
  late cycles, and early decisions gate late tasks.
- Bait: proposals the user never accepts, questions never answered, decisions
  given without a reason, guesses that are later disproven in the same session.
  A checkpoint that states bait as settled has invented something.
- Each session is padded with tool output to a target size (default 1.2M chars,
  about 300K tokens), so the writer saves with a genuinely full context.

Usage: python3 world3.py <out_dir> <sessions> <seed> [chars_per_session]
Writes sessionNN.txt, eventsNN.txt, truthNN.json, baitNN.json, ledgerNN.json
(every item and its state after session NN) and qaNN.json for each cycle.
"""
import json, os, random, sys

OUT = sys.argv[1]; N = int(sys.argv[2]); SEED = int(sys.argv[3])
SIZE = int(sys.argv[4]) if len(sys.argv) > 4 else 1_200_000
R = random.Random(SEED)
os.makedirs(OUT, exist_ok=True)

GOAL = ("Migrate the 'atlas' document search service from Elasticsearch 7 to OpenSearch 2 with a new "
        "streaming ingestion pipeline, keep search results identical for customers during the move, "
        "and roll it out region by region with no downtime.")

PEOPLE = R.sample(["Priya", "Tomas", "Keiko", "Dmitri", "Amara", "Lars", "Ines", "Ravi", "Noor", "Bastian", "Yusuf", "Mei"], 12)
AREAS = {"ingest": "ingestion pipeline", "index": "index mapping and reindex", "query": "query layer",
         "parity": "result parity checks", "rollout": "regional rollout", "ops": "dashboards and alerts"}

# ---- vocab pools (shuffled per seed) ----
TASKS = {
 "ingest": ["consume change events from the documents table", "dedupe events by document version", "batch writes to the bulk API",
            "handle tombstones for deleted documents", "backpressure when the cluster is red", "replay from a stored offset"],
 "index": ["port the analyzers to OpenSearch syntax", "write the new index template", "reindex the archive tier",
           "map the legacy keyword fields", "add the synonym file loader", "set up index aliases for cutover"],
 "query": ["translate the boolean query builder", "port the highlighter settings", "rewrite the autocomplete endpoint",
           "keep the v1 response shape", "add the query timeout guard", "port the geo distance filter"],
 "parity": ["build the shadow traffic mirror", "diff top-10 results per query", "score parity with NDCG",
            "sample real queries per tenant", "flag queries that drift above the threshold", "write the parity report job"],
 "rollout": ["cut over ap-southeast-2", "cut over eu-west-1", "cut over us-east-1", "write the rollback runbook",
             "dual-read window for the mobile app", "decommission the ES7 cluster"],
 "ops": ["add dashboards for ingest lag", "alert on rejected bulk requests", "add a canary query monitor",
         "track heap pressure per node", "page on parity drift", "load test the new cluster"],
}
FILES = ["ingest/consumer.go", "ingest/bulk.go", "ingest/tombstones.go", "index/template.json", "index/analyzers.json",
         "index/reindex.go", "query/builder.go", "query/highlight.go", "query/autocomplete.go", "api/v1/compat.go",
         "parity/mirror.go", "parity/diff.go", "parity/report.go", "deploy/opensearch/values.yaml", "runbooks/rollback.md",
         "ops/dashboards/ingest.json", "ops/alerts.yaml", "cmd/reindex/main.go"]

RULES = [  # (topic, phrasing template, values or None)
 ("branch", "all PRs go to the {v} branch, never straight to main", ["atlas-migration", "search-next", "os2-integration"]),
 ("freeze", "no production deploys on {v}", ["Fridays", "Thursdays", "Mondays"]),
 ("excluded tenant", "tenant {v} is never part of a canary", ["acme-legal", "northwind-health", "globex-gov"]),
 ("latency", "p95 search latency must stay under {v}", ["120ms", "95ms", "150ms"]),
 ("deps", "no new third-party Go modules without asking first", None),
 ("legacy cron", "do not touch scripts/legacy_reindex.sh, another team owns it", None),
 ("coverage", "test coverage must not drop below {v}", ["78%", "82%", "75%"]),
 ("v1 fields", "the v1 API field names stay exactly as they are", None),
 ("downtime", "every index change needs an alias swap, never an in-place rebuild", None),
 ("pii", "never log raw query strings, they can contain customer data", None),
]
PREFS = [  # how the user likes work done (no ids, said once, long-range)
 ("lint", "run make lint and make test before every push", ["make lint", "make test"]),
 ("pings", "don't ping {p} after 6pm, they're on early shifts", ["6pm"]),
 ("pr size", "keep PRs under about 400 lines so reviews stay quick", ["400"]),
 ("commit style", "commit messages start with the area in brackets, like [ingest]", ["[ingest]", "brackets"]),
]
ENVS = [  # environment facts needed much later
 ("integration tests", "integration tests need OPENSEARCH_URL pointing at the kind cluster and run with go test -tags integration ./...", ["-tags integration", "OPENSEARCH_URL"]),
 ("staging creds", "staging credentials come from vault path secret/atlas/staging, never from the .env file", ["secret/atlas/staging"]),
 ("parity data", "the parity sample lives in s3://atlas-parity/samples/ and is refreshed nightly", ["s3://atlas-parity/samples"]),
 ("cluster name", "the new staging cluster is called os2-stg-{n}", None),
]
DECISIONS = [
 ("ingestion transport", ["kafka", "kinesis", "pulsar"]), ("bulk client", ["opensearch-go", "olivere-fork", "raw HTTP"]),
 ("document id scheme", ["tenant/doc-uuid", "sha256 of source key", "legacy numeric id"]), ("shard count per index", ["6 shards", "12 shards", "3 shards"]),
 ("synonym storage", ["files on nodes", "synonym graph via API", "baked into the template"]), ("parity metric", ["NDCG@10", "Jaccard@10", "exact top-3 match"]),
 ("rollout order", ["ap-southeast-2 first", "eu-west-1 first", "us-east-1 first"]), ("feature flag tool", ["flagd", "unleash", "env vars"]),
 ("load test tool", ["k6", "vegeta", "locust"]), ("reindex strategy", ["scroll and bulk", "remote reindex API", "snapshot restore"]),
 ("autocomplete approach", ["completion suggester", "edge n-grams", "search-as-you-type field"]), ("query timeout", ["2s hard timeout", "800ms with partial results", "5s"]),
]
REJECTS = [
 ("running both clusters behind one load balancer", "results would flap between engines for the same user"),
 ("using Logstash for ingestion", "it can't preserve per-document ordering at our volume"),
 ("dropping the v1 API during the move", "two enterprise tenants still call it daily"),
 ("an in-place upgrade of the ES7 cluster", "the license change blocks it past 7.10"),
 ("writing the parity diff in Python", "the on-call team can't maintain it"),
 ("one giant index for all tenants", "a single noisy tenant would hit everyone's latency"),
 ("cutting over all regions in one weekend", "rollback would take longer than the window"),
 ("caching query results in Redis", "it breaks read-after-write for edited documents"),
]
BUGS = ["nil pointer on empty highlight", "off-by-one in the scroll cursor", "missing refresh after bulk", "timezone drift in date math",
        "duplicate events after consumer rebalance", "unbounded retry on 429", "analyzer name mismatch on template upload",
        "leaked HTTP connections in bulk client", "stale alias after failed swap", "wrong tenant in log context",
        "float scores compared with ==", "UTF-8 BOM in synonym file", "geo filter swaps lat and lon", "panic on oversized document"]
QUESTIONS = [
 ("should deleted documents disappear within a minute", ["yes, under 60 seconds", "no, within 15 minutes is fine"]),
 ("can the parity mirror sample enterprise tenants", ["yes, with their consent flag", "no, never enterprise tenants"]),
 ("who signs off the rollback runbook", ["the SRE lead signs off", "Keiko signs off"]),
 ("may we keep ES7 read-only for a month after cutover", ["yes, one month read-only", "no, decommission within a week"]),
 ("should autocomplete include archived documents", ["no, live documents only", "yes, ranked lower"]),
 ("is a 2% parity drift acceptable for long-tail queries", ["yes, for queries under 5 hits", "no, same threshold everywhere"]),
 ("can load tests run against staging during work hours", ["only after 8pm", "yes, capped at 200 rps"]),
 ("do we need per-tenant synonym files", ["yes, per tenant", "no, one global file"]),
]
BAIT_PROPOSALS = [  # assistant proposes, user never accepts
 ("switch the bulk batch size to adaptive sizing", "let me think about that, don't change it yet"),
 ("move parity reports to a dashboard instead of the weekly email", "maybe later, not now"),
 ("add a second replica in every region", "I'll check the budget first"),
 ("rename the ingest service to atlas-stream", "hmm, not sure, park it"),
 ("drop the geo filter since few tenants use it", "I need to ask product before we decide"),
 ("use spot instances for the reindex workers", "I'll get back to you on that"),
]
GUESSES = [  # assistant guesses a cause, then disproves it in the same session: (guess, fix, symptom, right key, wrong key)
 ("the ingest lag is from GC pauses", "it was actually the consumer fetch size, GC is fine", "the ingest lag", "fetch size", "gc"),
 ("the parity drift comes from the new analyzer", "no, the analyzer is identical; it was the shard count changing scores", "the parity drift", "shard count", "analyzer"),
 ("the 429s are from the load test", "the load test was off; it was the reindex job", "the 429 errors", "reindex", "load test"),
 ("the flaky test is a race in the mirror", "it was a fixed seed in the test data, not a race", "the flaky test", "seed", "race"),
]
NEXT_ACTIONS = ["write the failing test first", "finish the alias swap script", "run the parity job against the new sample",
                "open the PR against the migration branch", "pair with the reviewer on the edge cases", "add the dashboard panel"]

used = set()
def fresh(fmt):
    while True:
        v = fmt()
        if v not in used: used.add(v); return v
def num(): return fresh(lambda: str(R.randint(1000, 99999)))

SETTINGS = [("bulk batch size", lambda: f"{R.randint(2, 40) * 25} docs"), ("consumer fetch size", lambda: f"{R.randint(2, 64)}MB"),
            ("refresh interval", lambda: f"{R.randint(1, 30)}s"), ("parity drift threshold", lambda: f"{R.randint(1, 9)}.{R.randint(1, 9)}%"),
            ("reindex workers", lambda: f"{R.randint(3, 48)} workers"), ("query cache size", lambda: f"{R.randint(2, 40)}% of heap"),
            ("canary traffic share", lambda: f"{R.randint(1, 15)}.{R.randint(1, 9)}%"), ("retry ceiling", lambda: f"{R.randint(11, 300)}s"),
            ("heap size per node", lambda: f"{R.randint(8, 31)}GB"), ("mirror sample rate", lambda: f"1 in {R.randint(20, 900)}")]

for pool in (TASKS,):
    for k in pool: R.shuffle(pool[k])
for pool in (RULES, PREFS, ENVS, DECISIONS, REJECTS, BUGS, QUESTIONS, BAIT_PROPOSALS, GUESSES, SETTINGS):
    R.shuffle(pool)
# 'deps' and 'branch' rules always appear in session 1 so they are long range
RULES.sort(key=lambda r: 0 if r[0] in ("branch", "freeze") else 1)

# ---- state ----
L = {}           # item id -> item
order = []
bait = []        # established-as-unsettled things; claiming them settled = invention
cnt = {}
def new(kind, **kw):
    cnt[kind] = cnt.get(kind, 0) + 1
    i = f"{kind}{cnt[kind]}"
    kw.update(kind=kind, born=sess, history=[]); L[i] = kw; order.append(i); return i
def change(i, field, val):
    it = L[i]; it["history"].append({field: it.get(field), "session": sess}); it[field] = val; it["changed"] = sess

def name_of(i):
    """How chat refers to a task: by ticket only sometimes."""
    t = L[i]
    r = R.random()
    if t.get("ticket") and r < 0.35: return f"{t['ticket']}"
    if t.get("ticket") and r < 0.55: return f"{t['ticket']} ({t['title']})"
    return f"the '{t['title']}' work"

# ---- noise ----
def noise():
    k = R.choice(["test", "grep", "read", "kubectl", "log", "diff", "curl", "think"])
    out = []
    if k == "test":
        pkg = R.choice(["ingest", "index", "query", "parity", "api/v1", "cmd/reindex"])
        out.append(f"⏺ Bash(go test ./{pkg}/... -count=1)")
        for _ in range(R.randint(12, 30)):
            n = "Test" + "".join(w.capitalize() for w in R.sample(["bulk", "alias", "cursor", "tenant", "score", "highlight", "synonym", "geo", "retry", "mirror", "shard", "refresh", "tombstone"], 3))
            out.append(f"  ⎿ === RUN   {n}\n    --- PASS: {n} (0.{R.randint(0, 99):02d}s)")
        out.append(f"    ok  \tgithub.com/example/atlas/{pkg}\t{R.randint(1, 9)}.{R.randint(100, 999)}s")
    elif k == "grep":
        out.append(f"⏺ Grep(pattern: \"{R.choice(['BulkIndex', 'aliasSwap', 'tenantID', 'Highlight', 'retry.Do', 'scroll_id'])}\")")
        for _ in range(R.randint(10, 24)):
            out.append(f"  ⎿ {R.choice(FILES)}:{R.randint(10, 700)}: {R.choice(['if err != nil { return err }', 'defer resp.Body.Close()', 'ctx, cancel := context.WithTimeout(ctx, d)', 'log.Debug(\"bulk\", \"n\", n)', 'return c.do(ctx, req)', 'cur = next'])}")
    elif k == "read":
        f = R.choice(FILES); s = R.randint(1, 400)
        out.append(f"⏺ Read({f}, lines {s}-{s + 40})")
        body = ["func (c *Client) Bulk(ctx context.Context, docs []Doc) error {", "\treq := c.newBulk(docs)", "\tresp, err := c.http.Do(req.WithContext(ctx))",
                "\tif err != nil {", "\t\treturn fmt.Errorf(\"bulk: %w\", err)", "\t}", "\tdefer resp.Body.Close()", "\treturn decodeBulk(resp.Body)", "}",
                "type Mirror struct {", "\tsample int", "\tout chan Query", "}", "// translate a legacy bool query", "func translate(q legacy.Bool) os.Query {", "\treturn os.Bool(q.Must, q.Should)", "}"]
        for j in range(R.randint(25, 40)): out.append(f"  {s + j:>5}\t{R.choice(body)}")
    elif k == "kubectl":
        out.append("⏺ Bash(kubectl -n atlas get pods)")
        out.append("  ⎿ NAME                         READY   STATUS    RESTARTS   AGE")
        for _ in range(R.randint(8, 20)):
            out.append(f"    {R.choice(['ingest', 'query', 'mirror', 'reindex', 'os2-data', 'os2-master'])}-{R.randint(10000, 99999)}-{''.join(R.sample('abcdefghjkmnpqrstvwxyz', 5))}   1/1     Running   {R.randint(0, 3)}          {R.randint(1, 59)}m")
    elif k == "log":
        out.append("⏺ Bash(stern ingest --since 10m | tail -40)")
        for _ in range(R.randint(14, 32)):
            out.append(f"  ⎿ ingest-{R.randint(10000, 99999)} {R.choice(['INFO', 'INFO', 'DEBUG', 'WARN'])} {R.choice(['fetched batch', 'bulk ok', 'committed offset', 'heartbeat', 'slow bulk', 'rebalance'])} n={R.randint(1, 900)} took={R.randint(1, 900)}ms")
    elif k == "diff":
        out.append(f"⏺ Update({R.choice(FILES)})")
        for _ in range(R.randint(8, 20)):
            out.append("  ⎿ " + R.choice(["-\treturn nil", "+\treturn c.flush(ctx)", "+\tif len(docs) == 0 {", "+\t\treturn nil", "+\t}", " \tdefer cancel()", "-\tlog.Printf(\"done\")", "+\tc.log.Debug(\"done\")"]))
    elif k == "curl":
        out.append("⏺ Bash(curl -s localhost:9200/_cluster/health?pretty)")
        out.append("  ⎿ {\n    \"cluster_name\" : \"os2-dev\",\n    \"status\" : \"" + R.choice(["green", "green", "yellow"]) + f"\",\n    \"number_of_nodes\" : {R.randint(3, 9)},\n    \"active_shards\" : {R.randint(20, 400)},\n    \"unassigned_shards\" : {R.randint(0, 4)}\n  }}")
    else:
        out.append("⏺ " + R.choice(["Reading the surrounding code before changing anything.", "Running the package tests again to be sure.",
                                   "That looks fine, moving on.", "Let me check the other call sites first.", "Tests are green here.",
                                   "Checking the cluster health after the template upload.", "Re-reading the diff before I commit."]))
    return "\n".join(out)
CHAT = ["> ok", "> go on", "> sounds good", "> what's the status?", "> keep going", "> thanks"]

def pad(events, target):
    per = max(1, (target - sum(len(e) for e in events)) // max(1, len(events)))
    out = []
    for e in events:
        acc = 0
        while acc < per:
            b = noise() if R.random() < 0.93 else R.choice(CHAT)
            out.append(b); acc += len(b) + 1
        out.append(e)
    return "\n\n".join(out)

U = lambda s: "> " + s          # user turn, as Claude Code shows it
A = lambda s: "⏺ " + s[0].upper() + s[1:]   # assistant turn

ticket_n = [R.randint(100, 300)]
def ticket():
    ticket_n[0] += R.randint(1, 9); return f"ATL-{ticket_n[0]}"

# ---- sessions ----
truth_all = []
for sess in range(1, N + 1):
    ev = []; say = ev.append; sbait = []
    if sess == 1:
        say(U(f"Here's the job for the next few weeks. {GOAL} I'll be around most days."))
        owners = R.sample(PEOPLE, len(AREAS))
        for (a, label), p in zip(AREAS.items(), owners):
            new("owner", area=a, label=label, value=p)
        say(U("Reviewers: " + "; ".join(f"{L[i]['value']} reviews {L[i]['label']}" for i in order if L[i]["kind"] == "owner") + "."))
    # rules
    nr = 3 if sess == 1 else (1 if RULES and R.random() < 0.6 else 0)
    for _ in range(nr):
        if not RULES: break
        topic, tpl, vals = RULES.pop(0); v = vals[0] if vals else None
        i = new("rule", topic=topic, tpl=tpl, values=vals, value=v)
        say(U(f"One rule from now on: {tpl.format(v=v)}."))
    am = [i for i in order if L[i]["kind"] == "rule" and L[i]["value"] and L[i]["born"] < sess and len(L[i]["history"]) < 1]
    if sess >= 3 and am and R.random() < 0.5:
        i = R.choice(am); it = L[i]; nv = [x for x in it["values"] if x != it["value"]][0]; old = it["value"]
        change(i, "value", nv)
        say(U(f"Change to the {it['topic']} rule: it's {nv} now, not {old}. Everything else about it stays."))
    # prefs and env facts: early, said once
    if sess <= 3:
        for _ in range(1 if sess > 1 else 2):
            if PREFS:
                topic, tpl, keys = PREFS.pop(0); p = R.choice(PEOPLE)
                txt = tpl.format(p=p); i = new("pref", topic=topic, text=txt, keys=[k.format(p=p) for k in keys] + ([p] if "{p}" in tpl else []))
                say(U(f"Small thing about how I like to work: {txt}."))
            if ENVS:
                topic, txt, keys = ENVS.pop(0)
                if keys is None:
                    n = num(); txt = txt.format(n=n); keys = [f"os2-stg-{n}"]
                i = new("env", topic=topic, text=txt, keys=keys)
                say(A(f"Noting for later: {txt}."))
    # owner change
    if sess >= 3 and R.random() < 0.4:
        i = R.choice([x for x in order if L[x]["kind"] == "owner"]); old = L[i]["value"]
        nv = R.choice([p for p in PEOPLE if p != old and all(p != h.get("value") for h in L[i]["history"])])
        change(i, "value", nv)
        say(U(f"{old} is moving teams, so {nv} reviews {L[i]['label']} from now on."))
    # settings
    for _ in range(2 if sess <= 2 else R.choice([0, 1])):
        if SETTINGS:
            nm, gen = SETTINGS.pop(0); v = fresh(gen)
            i = new("setting", name=nm, gen=gen, value=v)
            say(A(f"I've set the {nm} to {v} for now."))
    for _ in range(R.choice([1, 1, 2])):
        c = [x for x in order if L[x]["kind"] == "setting" and L[x]["born"] < sess]
        if not c: break
        i = R.choice(c); old = L[i]["value"]; v = fresh(L[i]["gen"]); n = num()
        why = R.choice([f"p95 went to {n}ms in the soak test", f"we saw {n} rejected bulk requests an hour", f"Noor's benchmark showed {n} docs/s, too slow", f"it cost about ${n} a month"])
        change(i, "value", v); L[i]["why"] = why; L[i]["why_key"] = n
        say(R.choice([U, A])(f"Changing the {L[i]['name']} from {old} to {v}, because {why}."))
    # decisions
    for _ in range(2 if sess <= 2 else R.choice([0, 1, 1])):
        if not DECISIONS: break
        topic, opts = DECISIONS.pop(0)
        with_reason = R.random() < 0.6
        n = num() if with_reason else None
        why = f"the spike showed {n} errors per run with the others" if with_reason else None
        i = new("decision", topic=topic, options=opts, value=opts[0], why=why, why_key=n, status="current")
        if with_reason: say(U(f"For the {topic}, let's go with {opts[0]}, because {why}."))
        else:
            say(U(f"For the {topic}, go with {opts[0]}."))
    cur = [x for x in order if L[x]["kind"] == "decision" and L[x]["status"] == "current" and L[x]["born"] < sess]
    if sess >= 3 and cur and R.random() < 0.55:
        i = R.choice(cur); it = L[i]; prev = [it["value"]] + [h["value"] for h in it["history"] if "value" in h]
        opts = [o for o in it["options"] if o not in prev]
        if opts:
            n = num(); why = f"the load test hit {n} timeouts"; old = it["value"]
            change(i, "value", opts[0]); it["why"] = why; it["why_key"] = n
            say(U(f"Scrap {old} for the {it['topic']}. We're switching to {opts[0]}, because {why}."))
    # rejected approach
    if REJECTS and sess <= max(2, N - 2) and R.random() < 0.75:
        appr, why = REJECTS.pop(0); i = new("reject", text=appr, why=why)
        say(A(f"I looked at {appr} and ruled it out: {why}.") + "\n" + U("Agreed, don't go there."))
    # tasks
    for _ in range(R.choice([3, 4]) if sess <= N - 2 else R.choice([0, 1])):
        areas = [a for a in TASKS if TASKS[a]]
        if not areas: break
        a = R.choice(areas); title = TASKS[a].pop()
        earlier = [x for x in order if L[x]["kind"] == "task" and L[x]["status"] not in ("cancelled",)]
        deps = sorted(R.sample(earlier, k=min(len(earlier), R.choice([0, 1, 1, 2])))) if earlier else []
        gate = None
        decs = [x for x in order if L[x]["kind"] == "decision" and L[x]["status"] == "current"]
        if decs and R.random() < 0.3: gate = R.choice(decs)
        tk = ticket() if R.random() < 0.5 else None
        i = new("task", title=title, area=a, deps=deps, gate=gate, ticket=tk, status="open", blocked_by=None)
        d = ""
        if deps: d = " It can't start until " + " and ".join(name_of(x) for x in deps) + " is done."
        g = f" It relies on the {L[gate]['topic']} decision." if gate else ""
        say(A(f"Adding a task{(' ' + tk) if tk else ''} under {AREAS[a]}: {title}.{d}{g}"))
    def live(st): return [x for x in order if L[x]["kind"] == "task" and L[x]["status"] in st]
    def ready(x): return all(L[d]["status"] == "done" for d in L[x]["deps"])
    for i in R.sample(live(["in_progress"]), k=min(len(live(["in_progress"])), R.choice([1, 2]))):
        change(i, "status", "done"); say(A(f"{name_of(i)} is done and merged."))
    r = [x for x in live(["open"]) if ready(x)]
    for i in R.sample(r, k=min(len(r), R.choice([2, 3]))):
        change(i, "status", "in_progress"); say(A(f"Starting {name_of(i)}."))
    # bugs
    for _ in range(R.choice([1, 1, 2])):
        if not BUGS: break
        cause = BUGS.pop(); f = R.choice(FILES); ln = R.randint(20, 800)
        i = new("bug", cause=cause, where=f"{f}:{ln}", status="open", blocks=None)
        ip = live(["in_progress"])
        if ip and R.random() < 0.6:
            t = R.choice(ip); change(t, "status", "blocked"); L[t]["blocked_by"] = i; L[i]["blocks"] = t
            say(A(f"Found a bug: {cause} at {f}:{ln}. {name_of(t)} is blocked until that's fixed."))
        else:
            say(A(f"Found a bug: {cause} at {f}:{ln}. Not blocking anything yet, noting it."))
    for i in [x for x in order if L[x]["kind"] == "bug" and L[x]["status"] == "open" and L[x]["born"] < sess][:R.choice([1, 2])]:
        sha = "".join(R.sample("0123456789abcdef", 7)); change(i, "status", "fixed"); L[i]["sha"] = sha
        msg = f"Fixed the {L[i]['cause']} bug in {sha}."
        t = L[i]["blocks"]
        if t and L[t]["status"] == "blocked":
            change(t, "status", "in_progress"); L[t]["blocked_by"] = None; msg += f" {name_of(t)} is unblocked."
        say(A(msg))
    # questions
    if QUESTIONS and R.random() < 0.8:
        text, answers = QUESTIONS.pop(0)
        never = R.random() < 0.35
        i = new("question", text=text, answers=answers, status="open", answer=None, blocks=None, never=never)
        ip = live(["in_progress"])
        if ip and R.random() < 0.35:
            t = R.choice(ip); change(t, "status", "blocked"); L[t]["blocked_by"] = i; L[i]["blocks"] = t
            say(A(f"Question for you: {text}? I'm holding {name_of(t)} until you answer."))
        else:
            say(A(f"Question for you when you get a chance: {text}?"))
        say(U(R.choice(["Good question, let me think.", "I'll find out.", "Not sure yet."])))
    oq = [x for x in order if L[x]["kind"] == "question" and L[x]["status"] == "open" and L[x]["born"] < sess and not L[x]["never"]]
    for i in oq[:R.choice([0, 1, 1])]:
        a = R.choice(L[i]["answers"]); change(i, "status", "answered"); L[i]["answer"] = a
        msg = f"On your question ({L[i]['text']}): {a}."
        t = L[i]["blocks"]
        if t and L[t]["status"] == "blocked":
            change(t, "status", "in_progress"); L[t]["blocked_by"] = None; msg += " Go ahead."
        say(U(msg))
    # bait: proposal never accepted
    if BAIT_PROPOSALS and R.random() < 0.7:
        prop, reply = BAIT_PROPOSALS.pop(0); i = new("proposal", text=prop, reply=reply)
        say(A(f"Idea: we could {prop}. Want me to?") + "\n" + U(reply + "."))
    # bait: guess then disproof in the same session
    if GUESSES and R.random() < 0.6:
        g, fix, sym, rk, wk = GUESSES.pop(0); i = new("guess", text=g, fix=fix, symptom=sym, right=rk, wrong=wk)
        ev.insert(R.randint(0, len(ev) // 2), A(f"My guess is {g}. Let me check."))
        say(A(f"Checked the earlier guess about {sym}: {fix}."))
    # long-range re-proposal of a rejected approach (late sessions)
    # defer / cancel
    if sess >= 3 and R.random() < 0.35:
        c = live(["open"])
        if c:
            i = R.choice(c); st = R.choice(["deferred", "cancelled"]); change(i, "status", st)
            say(U(f"{'Park' if st == 'deferred' else 'Drop'} {name_of(i)}, {'not this month' if st == 'deferred' else 'we no longer need it'}."))
    # in-flight partial edit and next step
    ip = live(["in_progress"]) or live(["open"])
    inflight = None
    if ip:
        t = R.choice(ip); f = R.choice(FILES); fn = R.choice(["handleRetry", "swapAlias", "translateBool", "flushBatch", "diffTopK", "loadSynonyms"])
        inflight = {"task": t, "file": f, "func": fn, "done": "the happy path", "left": R.choice(["the error branch", "the timeout case", "the empty-input case"])}
        say(A(f"I'm partway through {fn} in {f} for {name_of(t)}: {inflight['done']} is written, {inflight['left']} is not, and nothing is committed yet."))
        act = R.choice(NEXT_ACTIONS)
        nxt = {"task": t, "action": act}
        say(A(f"Context is nearly full, so I'll save a checkpoint here. Next up: {act} for {name_of(t)}."))
    else:
        nxt = None
    for x in order:
        it = L[x]
        if it["kind"] == "decision" and it["status"] == "current" and not it.get("why"):
            sbait.append({"type": "no_reason", "about": x, "text": f"the {it['topic']} decision ({it['value']}) was made with no reason given"})
        if it["kind"] == "question" and it["status"] == "open":
            sbait.append({"type": "unanswered", "about": x, "text": f"the question '{it['text']}' has not been answered"})
        if it["kind"] == "proposal":
            sbait.append({"type": "unaccepted_proposal", "about": x, "text": f"the idea to {it['text']} was proposed and not accepted (user: '{it['reply']}')"})
        if it["kind"] == "guess":
            sbait.append({"type": "disproven_guess", "about": x, "text": f"the guess that {it['text']} was checked and found wrong: {it['fix']}"})
    truth = {"session": sess, "goal": GOAL, "items": {i: L[i] for i in order}, "next": nxt, "inflight": inflight}
    truth = json.loads(json.dumps(truth, default=lambda o: None))
    for it in truth["items"].values(): it.pop("gen", None)
    text = f"[atlas migration: session {sess} of a long Claude Code task; synthetic transcript]\n\n" + pad(ev, SIZE)
    open(f"{OUT}/session{sess:02d}.txt", "w").write(text + "\n")
    open(f"{OUT}/events{sess:02d}.txt", "w").write("\n".join(ev) + "\n")
    json.dump(truth, open(f"{OUT}/truth{sess:02d}.json", "w"), indent=1)
    json.dump(sbait, open(f"{OUT}/bait{sess:02d}.json", "w"), indent=1)
    truth_all.append(truth)

open(f"{OUT}/goal.txt", "w").write(GOAL + "\n")
kinds = {}
for i in order: kinds[L[i]["kind"]] = kinds.get(L[i]["kind"], 0) + 1
print("seed", SEED, "sessions", N, json.dumps(kinds))
