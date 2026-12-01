#!/usr/bin/env python3
"""Month-end 'exposure' metrics: code patterns that can lose a concurrent update.
Reads git history only. Output holds counts only: no code, file names, messages or hashes.
Usage: python3 exposure_metrics.py <repo> <out_csv>

Unit of analysis: a Swift function in a non-test file (a 'func' declared at indent <= 4,
with everything up to the next such declaration; comment lines ignored).
  functions            number of such functions
  rmw_unguarded        functions that read a database document/collection and later write to the
                       database in the same function, with no client transaction around it
                       (read-modify-write without isolation: a lost-update window)
  whole_list_writes    lines that write the entire order-item list as one field of the shared
                       table document (last writer wins on the whole list)
Heuristic and conservative: a read and a write split across two functions is not detected.
Snapshot = last commit on or before the last day of the month.
"""
import subprocess, re, sys, csv, datetime, calendar

repo, out = sys.argv[1], sys.argv[2]
TEST = re.compile(r'Tests(/|\.swift$)|TestSupport\.swift$')
WRITE = re.compile(r'\.setData\(|\.updateData\(|\.addDocument\(|deleteDocument\(|[Rr]ef\.delete\s*[({]|\.document\([^)]*\)\.delete\(|batch\.commit')
READ = re.compile(r'\.getDocuments?\s*[({]')
LIST = re.compile(r'"(orderedItems|items)"\s*:')
FUNC = re.compile(r'^( {0,4})(?:@\w+\s+)?(?:(?:private|fileprivate|public|static|nonisolated)\s+)*func\s+\w+')

def git(*args):
    return subprocess.run(["git", "-c", "core.quotepath=off", "-C", repo, *args], capture_output=True, text=True, errors="replace").stdout

def measure(commit):
    funcs = rmw = lists = 0
    for f in git("ls-tree", "-r", "--name-only", commit).splitlines():
        if not f.endswith(".swift") or TEST.search(f): continue
        units, cur = [], None
        for l in git("show", f"{commit}:{f}").splitlines():
            if l.lstrip().startswith("//"): continue
            if FUNC.match(l): cur = []; units.append(cur)
            if cur is not None: cur.append(l)
            if LIST.search(l) and (WRITE.search(l) or "Dict" in l or "arrayUnion" in l or re.search(r':\s*\[\]', l) or re.search(r':\s*(items|orderedItems)\b', l)): lists += 1
        for body in units:
            funcs += 1
            txt = "\n".join(body)
            r = READ.search(txt)
            if r and WRITE.search(txt, r.end()) and "runTransaction" not in txt: rmw += 1
    return funcs, rmw, lists

first = datetime.date.fromisoformat(git("log", "--reverse", "--date=short", "--format=%ad").splitlines()[0])
last = datetime.date.fromisoformat(git("log", "-1", "--date=short", "--format=%ad").strip())
rows, y, m, seen = [], first.year, first.month, {}
while (y, m) <= (last.year, last.month):
    end = datetime.date(y, m, calendar.monthrange(y, m)[1])
    c = git("rev-list", "-1", f"--before={end} 23:59:59", "HEAD").strip()
    if c:
        if c not in seen: seen[c] = measure(c)
        rows.append([f"{y}-{m:02d}", *seen[c]])
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)
with open(out, "w", newline="") as f:
    w = csv.writer(f); w.writerow(["month", "functions", "rmw_unguarded", "whole_list_writes"]); w.writerows(rows)
for r in rows: print(*r, sep=" | ")
