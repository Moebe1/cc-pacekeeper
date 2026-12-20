import re,sys,json,glob,subprocess,os
run,cyc=sys.argv[1],int(sys.argv[2])
ev=open(f"{run}/key/events{cyc:02d}.txt").read().splitlines()
toks=[]
for l in ev:
    for t in re.findall(r"(?:ATL-\d+|os2-[a-z0-9-]+|\b[0-9a-f]{7,}\b|\b\d+(?:\.\d+)?(?:ms|MB|GB|s|%| docs/s)|\$\d+)",l):
        if t not in toks: toks.append(t)
def text(a):
    p=f"{run}/proj/{a}"
    if a=="B":
        return subprocess.run(["bun","/home/claude/rerun/harness/gckpt.ts","peek","--cwd",p],capture_output=True,text=True).stdout
    fs=sorted(glob.glob(p+"/.claude-checkpoints/*.md"),key=os.path.getmtime)
    return open(fs[-1]).read()
for a in "ABCH":
    t=text(a); miss=[x for x in toks if x not in t]
    print(a,len(t),"chars",f"{len(toks)-len(miss)}/{len(toks)}","missing:",miss[:12])
