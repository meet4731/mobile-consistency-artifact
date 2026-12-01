#!/usr/bin/env python3
"""Month-end structural metrics of the app source, for the experience report.
Reads git history only. Output holds counts only: no code, file names, messages or hashes.
Usage: python3 snapshot_metrics.py <repo> <out_csv>

Definitions (each is a count of non-comment source lines in non-test Swift files):
  db_write_sites     lines calling a client-side database write API
  listener_sites     lines attaching a realtime listener
  transaction_sites  lines opening a client-side database transaction
  http_request_sites lines constructing an HTTP request to a server
Snapshot = last commit on or before the last day of the month.
"""
import subprocess, re, sys, csv, datetime, calendar

repo, out = sys.argv[1], sys.argv[2]
TEST = re.compile(r'Tests(/|\.swift$)|TestSupport\.swift$')
PATTERNS = {
    "db_write_sites": r'\.setData\(|\.updateData\(|\.addDocument\(|deleteDocument\(|[Rr]ef\.delete\s*[({]|\.document\([^)]*\)\.delete\(',
    "listener_sites": r'addSnapshotListener',
    "transaction_sites": r'runTransaction',
    "http_request_sites": r'URLRequest\(url',
}

def git(*args):
    return subprocess.run(["git", "-c", "core.quotepath=off", "-C", repo, *args], capture_output=True, text=True, errors="replace").stdout

def count(commit, pattern):
    n = 0
    for line in git("grep", "-E", "-e", pattern, commit, "--", "*.swift").splitlines():
        # format: <commit>:<path>:<source line>; Swift paths here end in ".swift:"
        rest = line[len(commit) + 1:]
        cut = rest.find(".swift:")
        if cut < 0: continue
        path, src = rest[:cut + 6], rest[cut + 7:]
        if TEST.search(path) or src.lstrip().startswith("//"): continue
        n += 1
    return n

def lines(commit):
    app = test = 0
    for line in git("grep", "-c", "-e", "", commit, "--", "*.swift").splitlines():
        rest = line[len(commit) + 1:]
        path, _, c = rest.rpartition(":")
        if TEST.search(path): test += int(c)
        else: app += int(c)
    return app, test

first = datetime.date.fromisoformat(git("log", "--reverse", "--date=short", "--format=%ad").splitlines()[0])
last = datetime.date.fromisoformat(git("log", "-1", "--date=short", "--format=%ad").strip())
rows, y, m = [], first.year, first.month
while (y, m) <= (last.year, last.month):
    end = datetime.date(y, m, calendar.monthrange(y, m)[1])
    c = git("rev-list", "-1", f"--before={end} 23:59:59", "HEAD").strip()
    if c:
        app, test = lines(c)
        rows.append([f"{y}-{m:02d}", app, test] + [count(c, p) for p in PATTERNS.values()])
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)

with open(out, "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["month", "app_swift_lines", "test_swift_lines"] + list(PATTERNS))
    w.writerows(rows)
for r in rows: print(*r, sep=" | ")
