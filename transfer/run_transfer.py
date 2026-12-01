#!/usr/bin/env python3
"""Second-case driver (Joplin terminal client), four cells. See PROTOCOL.md.
Usage: python3 run_transfer.py [trials_per_case]"""
import subprocess, sqlite3, json, os, shutil, sys, time, datetime, glob, re

HERE = os.path.dirname(os.path.abspath(__file__))
JOPLIN = ["node", os.path.join(HERE, "node_modules", ".bin", "joplin")]
WORK = os.environ.get("TRANSFER_WORK", "/tmp/joplin-transfer")
N = int(sys.argv[1]) if len(sys.argv) > 1 else 10

def j(profile, *args):
    r = subprocess.run(JOPLIN + ["--profile", os.path.join(WORK, profile), *args], capture_output=True, text=True, timeout=120)
    return (r.stdout + r.stderr).strip()

def db(profile, sql, params=()):
    c = sqlite3.connect(os.path.join(WORK, profile, "database.sqlite"))
    try: return c.execute(sql, params).fetchall()
    finally: c.close()

def shown(profile, note_id):
    """The text the client shows for the to-do: output of `joplin cat`, minus the title line."""
    out = j(profile, "cat", note_id[:8])
    lines = [l for l in out.splitlines() if l.strip()]
    return "\n".join(lines[1:]) if len(lines) > 1 else ""

def stored(note_id):
    """Body and completion state of the item in the synchronisation target."""
    txt = open(os.path.join(WORK, "sync", note_id + ".md"), encoding="utf8").read()
    head, _, meta = txt.partition("\n\nid: ")
    body = "\n".join(head.split("\n")[2:]).strip()
    m = re.search(r"^todo_completed: (\d+)", "id: " + meta, re.M)
    return {"body": body, "completed": bool(m and int(m.group(1)) > 0)}

def conflicts(profile, title):
    return [r[0] for r in db(profile, "select body from notes where is_conflict = 1 and title = ?", (title,))]

shutil.rmtree(WORK, ignore_errors=True)
os.makedirs(os.path.join(WORK, "sync"))
for p in ("A", "B"):
    j(p, "config", "sync.target", "2"); j(p, "config", "sync.2.path", os.path.join(WORK, "sync"))
j("A", "mkbook", "Board"); j("A", "sync"); j("B", "sync")
for p in ("A", "B"): j(p, "use", "Board")
version = j("A", "version").splitlines()[0]
libver = json.load(open(os.path.join(HERE, "node_modules", "@joplin", "lib", "package.json")))["version"]
automerge = j("A", "config", "sync.autoMergeConflicts")

BASE, A_EDIT, B_NEW = "Check stock", "Check stock and call supplier (A, offline)", "Stock ordered, awaiting delivery (B, online)"
# two factors: was the to-do completed and reopened, and did B rewrite the same line, while A was offline
CASES = ["control", "open_same_line", "transition_only", "transition_same_line"]
FACTORS = {"control": ("open", "none"), "open_same_line": ("open", "same"),
           "transition_only": ("reopened", "none"), "transition_same_line": ("reopened", "same")}
trials = []
for n in range(N):
    for case in CASES:
        title = f"todo-{case}-{n}"
        j("A", "mktodo", title)
        nid = db("A", "select id from notes where title = ? and is_conflict = 0", (title,))[0][0]
        j("A", "set", nid[:8], "body", BASE)
        j("A", "sync"); j("B", "sync")
        # A is offline from here: it changes the line and does not synchronise
        j("A", "set", nid[:8], "body", A_EDIT)
        lifecycle, other = FACTORS[case]
        if lifecycle == "reopened":
            j("B", "done", nid[:8]); j("B", "sync")          # complete, and synchronise before reopening
            j("B", "undone", nid[:8])                        # reopen
        if other == "same": j("B", "set", nid[:8], "body", B_NEW)
        if case != "control": j("B", "sync")
        # A reconnects
        j("A", "sync"); j("A", "sync"); j("B", "sync"); j("A", "sync")
        t = {"n": n, "case": case, "lifecycle": lifecycle, "other_edit": other, "stored": stored(nid), "shown_A": shown("A", nid), "shown_B": shown("B", nid),
             "conflict_copies_A": conflicts("A", title), "conflict_copies_B": conflicts("B", title)}
        t["queued_edit"] = ("applied" if t["stored"]["body"] == A_EDIT else
                            "conflict_copy" if A_EDIT in t["conflict_copies_A"] else "lost")
        trials.append(t)
        print(json.dumps(t), flush=True)

def tally(case, pred): return sum(1 for t in trials if t["case"] == case and pred(t))
summary = {}
for case in CASES:
    summary[case] = {
        "trials": tally(case, lambda t: True),
        "queued_edit_applied": tally(case, lambda t: t["queued_edit"] == "applied"),
        "queued_edit_kept_as_conflict_copy": tally(case, lambda t: t["queued_edit"] == "conflict_copy"),
        "queued_edit_lost": tally(case, lambda t: t["queued_edit"] == "lost"),
        "stored_is_A_edit": tally(case, lambda t: t["stored"]["body"] == A_EDIT),
        "stored_is_B_text": tally(case, lambda t: t["stored"]["body"] == B_NEW),
        "stored_is_base": tally(case, lambda t: t["stored"]["body"] == BASE),
        "stored_completed": tally(case, lambda t: t["stored"]["completed"]),
        "A_shows_A_edit": tally(case, lambda t: t["shown_A"] == A_EDIT),
        "A_shows_B_text": tally(case, lambda t: t["shown_A"] == B_NEW),
        "B_shows_A_edit": tally(case, lambda t: t["shown_B"] == A_EDIT),
        "B_shows_B_text": tally(case, lambda t: t["shown_B"] == B_NEW),
        "A_has_conflict_copy_of_its_edit": tally(case, lambda t: A_EDIT in t["conflict_copies_A"]),
        "B_has_any_conflict_copy": tally(case, lambda t: len(t["conflict_copies_B"]) > 0),
    }
out = {"finished": datetime.datetime.utcnow().isoformat() + "Z", "client": version, "shared_library": "@joplin/lib " + libver,
       "auto_merge_setting": automerge, "sync_target": "local directory (file system target)", "trials_per_case": N,
       "texts": {"base": BASE, "A_edit": A_EDIT, "B_new": B_NEW}, "summary": summary, "trials": trials}
json.dump(out, open(os.path.join(HERE, "transfer-results.json"), "w"), indent=1)
print("\nSUMMARY"); print(json.dumps(summary, indent=1))
