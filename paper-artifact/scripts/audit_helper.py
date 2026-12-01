#!/usr/bin/env python3
"""Helper for the manual audit of the exposure measure (Section 3 of the paper).
It does not decide anything: it prints lists for a person to read against the code.
Its output contains function names from the analysed code, so the output for the
commercial product is not part of this artifact; only the resulting counts are
(data/manual_audit.csv).

Usage: python3 audit_helper.py <repo> <commit>

Prints, for one commit:
  1. every function that both reads and writes the database, marked
       FLAGGED            read followed by write, no client transaction (the measure)
       in-transaction     read and write inside a client transaction
       write-before-read  the write precedes the read
  2. every function that reads without writing ("fetch-only") and every function that
     calls it, marked when the caller also writes directly or calls a function that writes.
     These callers are the candidates for a read and a write split across functions.
  3. every client write site with its enclosing function, for reading the written value
     and deciding whether it is computed from a listener-held copy of the document.
"""
import subprocess, re, sys
repo, commit = sys.argv[1], sys.argv[2]
TEST = re.compile(r'Tests(/|\.swift$)|TestSupport\.swift$')
WRITE = re.compile(r'\.setData\(|\.updateData\(|\.addDocument\(|deleteDocument\(|[Rr]ef\.delete\s*[({]|\.document\([^)]*\)\.delete\(|batch\.commit')
SITE = re.compile(r'\.setData\(|\.updateData\(|\.addDocument\(|deleteDocument\(|[Rr]ef\.delete\s*[({]|\.document\([^)]*\)\.delete\(')
READ = re.compile(r'\.getDocuments?\s*[({]')
FUNC = re.compile(r'^( {0,4})(?:@\w+\s+)?(?:(?:private|fileprivate|public|static|nonisolated)\s+)*func\s+(\w+)')

def git(*a):
    return subprocess.run(["git", "-c", "core.quotepath=off", "-C", repo, *a], capture_output=True, text=True, errors="replace").stdout

F, sites = {}, []
for f in git("ls-tree", "-r", "--name-only", commit).splitlines():
    if not f.endswith(".swift") or TEST.search(f): continue
    cur, n, short = None, 0, f.split("/")[-1]
    for l in git("show", f"{commit}:{f}").splitlines():
        if l.lstrip().startswith("//"): continue
        m = FUNC.match(l)
        if m: n += 1; cur = (short, m.group(2), n); F[cur] = []
        if cur: F[cur].append(l)
        if SITE.search(l): sites.append((short, cur[1] if cur else "?", l.strip()))
F = {k: "\n".join(v) for k, v in F.items()}
readers = {k for k, t in F.items() if READ.search(t)}
writers = {k for k, t in F.items() if WRITE.search(t)}
print(f"functions {len(F)}  reading {len(readers)}  writing {len(writers)}  write sites {len(sites)}")

print("\n== 1. functions that read and write ==")
for k in sorted(readers & writers):
    t = F[k]; r = READ.search(t)
    if "runTransaction" in t: tag = "in-transaction"
    elif r and WRITE.search(t, r.end()): tag = "FLAGGED"
    else: tag = "write-before-read"
    print(" ", k[0], k[1], tag)

print("\n== 2. fetch-only functions and their callers ==")
fetch = {}
for k in readers - writers: fetch.setdefault(k[1], k)
wnames = {k[1] for k in writers}
for name in sorted(fetch):
    out = []
    for c, t in F.items():
        if c[1] == name or not re.search(r'\b' + re.escape(name) + r'\s*[({]', t): continue
        via = sorted(w for w in wnames if w != c[1] and re.search(r'\b' + re.escape(w) + r'\s*[({]', t))
        tag = ("WRITES " if c in writers else "") + ("calls-writers:" + ",".join(via) if via else "")
        out.append(f"{c[0]}:{c[1]}[{tag.strip()}]")
    print(" ", fetch[name][0], name, "<-", "; ".join(out) if out else "(no callers found)")

print("\n== 3. write sites ==")
for s in sites: print(" ", s[0], "::", s[1], "::", s[2][:160])
