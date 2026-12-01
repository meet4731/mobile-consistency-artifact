#!/usr/bin/env python3
"""Mine commit metadata for the experience report.
Writes a scrubbed CSV (no hashes, no messages, no file names, no code) and prints per-era summaries.
Usage: python3 mine_commits.py <repo> <out_csv>
"""
import subprocess, re, sys, csv, datetime

repo, out = sys.argv[1], sys.argv[2]

# Lines that touch data-sync or consistency APIs (client database writes, listeners, locks, server calls).
SYNC = re.compile(r'addSnapshotListener|\.setData\(|\.updateData\(|runTransaction|batch\.commit|db\.batch\(|deleteDocument\(|\.addDocument\(|getDocuments?\(|transactionId|isUploading|[Oo]verwrite|managedBy|isManaged|collection\("Locks"\)|collectionGroup|waitForPendingWrites|URLSession|httpBody|FieldValue\.')
# Commit message keywords that mark a defect fix (crude, stated as a limitation).
FIX = re.compile(r'bug|fix|glitch|crash|issue|solved|resolved', re.I)

ERAS = [  # (label, first day)
    ("E0 pre-pilot",                 "2024-03-27"),
    ("E1 whole-table overwrite",     "2024-12-01"),
    ("E2 overwrite + upload flag",   "2025-02-21"),
    ("E3 per-item docs, live sync",  "2025-05-07"),
    ("E4 + payment lease",           "2025-10-13"),
    ("E5 global listeners, forced sync", "2026-08-11"),
]
END = "2026-11-30"
def era_of(d):
    lab = ERAS[0][0]
    for l, s in ERAS:
        if d >= s: lab = l
    return lab

def git(*args):
    return subprocess.run(["git", "-c", "core.quotepath=off", "-C", repo, *args], capture_output=True, text=True, errors="replace").stdout

commits, order = {}, []
for line in git("log", "--reverse", "--no-merges", "--date=short", "--format=@@@C|%H|%ad|%s", "--numstat").splitlines():
    if line.startswith("@@@C|"):
        _, h, d, s = line.split("|", 3)
        commits[h] = dict(date=d, fix=1 if FIX.search(s) else 0, files=0, ins=0, dele=0, sa=0, sr=0, move=0)
        order.append(h); cur = h
    elif line.strip():
        p = line.split("\t")
        if len(p) == 3 and p[0].isdigit() and p[1].isdigit():
            c = commits[cur]; c["files"] += 1; c["ins"] += int(p[0]); c["dele"] += int(p[1])

cur, skip = None, False
for line in git("log", "--reverse", "--no-merges", "-M", "--format=@@@C|%H", "-p", "--unified=0", "--", "*.swift").splitlines():
    if line.startswith("@@@C|"):
        cur = line.split("|")[1]; skip = False
    elif line.startswith("+++ ") or line.startswith("--- "):
        if "Test" in line: skip = True
        elif line.startswith("+++ "): skip = False
    elif cur and not skip and line[:1] in "+-" and SYNC.search(line):
        commits[cur]["sa" if line[0] == "+" else "sr"] += 1

# Flag delete-then-re-add file moves split over two consecutive commits (pure noise for churn).
for a, b in zip(order, order[1:]):
    A, B = commits[a], commits[b]
    if A["ins"] == 0 and A["dele"] > 500 and B["dele"] == 0 and abs(B["ins"] - A["dele"]) < 0.15 * A["dele"]:
        A["move"] = B["move"] = 1

with open(out, "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["seq", "date", "era", "files_changed", "insertions", "deletions", "sync_lines_added", "sync_lines_removed", "fix_keyword", "file_move"])
    for i, h in enumerate(order, 1):
        c = commits[h]
        w.writerow([i, c["date"], era_of(c["date"]), c["files"], c["ins"], c["dele"], c["sa"], c["sr"], c["fix"], c["move"]])

def days(a, b): return (datetime.date.fromisoformat(b) - datetime.date.fromisoformat(a)).days
print(f"commits: {len(order)}  first {commits[order[0]]['date']}  last {commits[order[-1]]['date']}")
print("era | months | commits | commits/mo | fix% | sync-touching | sync-touching/mo | sync fix commits | sync fix/mo | sync churn lines | churn/mo")
for i, (lab, s) in enumerate(ERAS):
    e = ERAS[i + 1][1] if i + 1 < len(ERAS) else END
    m = days(s, e) / 30.44
    cs = [c for c in commits.values() if era_of(c["date"]) == lab and not c["move"]]
    st = [c for c in cs if c["sa"] + c["sr"] > 0]
    sf = [c for c in st if c["fix"]]
    churn = sum(c["sa"] + c["sr"] for c in cs)
    fixp = 100 * sum(c["fix"] for c in cs) / max(1, len(cs))
    print(f"{lab} | {m:.1f} | {len(cs)} | {len(cs)/m:.1f} | {fixp:.0f}% | {len(st)} | {len(st)/m:.1f} | {len(sf)} | {len(sf)/m:.1f} | {churn} | {churn/m:.0f}")
print("file-move commits excluded:", sum(c["move"] for c in commits.values()))
