# Artifact for "Five Designs in Two Years"

Anonymous artifact for a short paper (industrial experience report) submitted to the
MOBILESoft 2027 research track. It holds every script and every number behind the code
measurements in the paper, and a small synthetic repository on which reviewers can run
the scripts themselves.

The studied product is commercial. Its source code, commit messages, file names and
production data are not included (see "What is not here, and why").

## Contents

    scripts/
      mine_commits.py        per-commit dataset (Section 3, repository mining)
      snapshot_metrics.py    month-end counts of write, listener and server-call sites (Figure 1, Section 5)
      exposure_metrics.py    month-end exposure measures (Figure 1, Section 5)
      audit_helper.py        lists used for the manual audit (Section 3, "Audit of the exposure measure")
    data/
      tablet_commits.csv           642 commits of the tablet client, scrubbed
      tablet_monthly_sites.csv     output of snapshot_metrics.py, tablet client
      tablet_monthly_exposure.csv  output of exposure_metrics.py, tablet client
      phone_monthly_sites.csv      output of snapshot_metrics.py, phone client
      phone_monthly_exposure.csv   output of exposure_metrics.py, phone client
      manual_audit.csv             counts from the manual audit
    experiment/
      exp.mjs                the emulator experiment (Section 3, "Controlled comparison")
      fenced.rules           the database rule under test
      open.rules             no check in the database (the earlier design)
      results.json           the run reported in the paper (Table 2)
      exp2x2.mjs             the two-factor late-edit test, final rule only (Table 3, POS column)
      results-2x2.json       the run reported in the paper, with every trial
      expected-summary.txt   the last lines the run prints
      README.txt             design of the experiment
    transfer/
      PROTOCOL.md            selection criteria, version, expected outcomes, and the two-factor addendum
      run_transfer.py        the two-factor late-edit test on the Joplin terminal client (Table 3, Joplin column)
      transfer-results.json  the run reported in the paper, with every trial
      transfer-results-run1.json  the earlier three-case run, kept unchanged
      transfer-results-run2-10-per-cell.json  the first four-cell run, 10 trials per cell, kept unchanged
      package.json           pins the client version
    demo/
      make_demo_repo.sh      builds a synthetic three-commit repository
      run_demo.sh            runs the three analysis scripts on it and checks the result
      expected/              the output the demo must produce

## Requirements

Python 3.8 or newer and git. No Python packages are needed.

## Check that the scripts work (about ten seconds)

From the artifact root:

    bash demo/run_demo.sh

Expected output:

    OK    commits.csv
    OK    sites.csv
    OK    exposure.csv
    All three outputs match demo/expected.

The synthetic repository has three commits. The first stores an order as a list inside
one document and changes it by read, modify, write back. The second stores one document
per item and uses an atomic increment. The third adds a lease inside a transaction and a
call to a server. Accordingly `demo/expected/exposure.csv` shows one unguarded
read-modify-write function and one whole-list write in the first two months and none
afterwards, and `demo/expected/sites.csv` shows the listener, transaction and server-call
sites appearing in the months where they were added. Nothing in the demo comes from the
studied product.

## Run the experiment (about ten minutes)

It runs on the official Cloud Firestore emulator on your own machine and touches no real
project. It needs Node.js 20 or newer and Java 21 or newer.

    cd experiment && npm install && npm run experiment

The run prints one line per setting and ends with a nine-line summary of the late-write
comparison, which should match `experiment/expected-summary.txt`. The lost-update counts
of the whole-list design vary from run to run because the timing is random; the counts
for the other two designs, and every count in the late-write comparison, should not vary.
`npm run quick` is a one-minute version.

In `results.json`, `lostUpdates` holds one entry per storage design, number of tablets
and mean gap. `lateWriteAfterReconnect` holds, for each design (`filter`, `stamp`, `rule`) and case
(`staleReset`, `staleKept`, `control`), what the database did with each queued write and
what was stored afterwards. The paper's stale case is `staleReset`; "in both variants"
refers to `staleReset` and `staleKept`. `stamp` is the in-between check: the table write
carries the sitting identifier and the database does not check it.

## Reproduce Table 3 (two factors, two apps)

Table 3 asks what happens to an edit that client A queued while offline, by two factors:
whether the object was closed and reopened meanwhile, and whether client B rewrote the
same text. `transfer/PROTOCOL.md` holds the cell definitions, the mapping of earlier
trials to cells, and the outcomes expected before the runs.

POS column (about two minutes; Node.js 20 or newer, Java 21 or newer):

    cd experiment && npm install && npm run matrix

It prints four lines, one per cell, and writes `results-2x2.json`.

Joplin column (about 75 minutes for 100 trials per cell; Node.js 18 or newer, Python 3).
It installs the Joplin terminal client from npm and synchronises two local profiles
through a local directory. It touches no account and no outside service.

    cd transfer && npm install && npm run transfer

A shorter check with 10 trials per cell takes about eight minutes: `npm run quick`.

It prints one line per trial and a summary, and writes `transfer-results.json`.

How the cells of Table 3 map to the two result files (`summary`, then the key):

| Table 3 row | POS, `experiment/results-2x2.json` | Joplin, `transfer/transfer-results.json` |
|---|---|---|
| Open, text untouched | `open_none` | `control` |
| Open, B rewrote it | `open_same` | `open_same_line` |
| Reopened, text untouched | `reopened_none` | `transition_only` |
| Reopened, B rewrote it | `reopened_same` | `transition_same_line` |

In the POS file, `queued_edit_accepted` and `queued_edit_rejected` say what the database
did with A's edit; `stored_is_A_edit`, `stored_is_B_text` and `stored_is_empty` say what
is stored; `A_shows_...` and `B_shows_...` say what each tablet reads afterwards. In the
Joplin file, `queued_edit_applied` and `queued_edit_kept_as_conflict_copy` say what the
synchroniser did with A's edit; the `stored_...` and `..._shows_...` keys have the same
meaning. Both files list every trial under `trials`. No count should vary between runs.

## From claim to evidence

| Claim in the paper | Where to look |
|---|---|
| 642 commits, 27 Mar 2024 to 30 Nov 2026 | `data/tablet_commits.csv`, 642 rows |
| Unguarded read-modify-write functions peaked at 13 during venue use | `data/tablet_monthly_exposure.csv`, row `2025-05`, column `rmw_unguarded` |
| The count had reached 20 before the pilot | same file, rows `2024-06` and `2024-07` |
| The count fell to zero in February 2026 | same file, row `2026-02` onwards |
| Whole-list writes disappeared in June 2025 | same file, column `whole_list_writes`, row `2025-06` onwards |
| Code grew 2.6 times (10,616 to 27,154 lines) | `data/tablet_monthly_sites.csv`, column `app_swift_lines`, rows `2024-12` and `2026-11` |
| Write sites 24, peak 44, then 34 | same file, column `db_write_sites`, rows `2024-12`, `2025-04`, `2026-11` |
| Server request sites 0 to 28 | same file, column `http_request_sites` |
| Six writes from cached state at the peak, seven at the end | `data/manual_audit.csv` |
| Late-write outcomes of the three checks (Table 2) | `experiment/results.json`, `lateWriteAfterReconnect`, case `staleReset` |
| POS rule: late edit accepted in both open cells (replacing B's text when B rewrote it), rejected in both reopened cells (Table 3) | `experiment/results-2x2.json`, `summary` |
| Joplin: late edit applied when the text was untouched, also after completion and reopening; kept as a conflict copy when B rewrote the line (Table 3) | `transfer/transfer-results.json`, `summary` |
| (not reported in the paper) the phone client never matched the read-then-write pattern | `data/phone_monthly_exposure.csv`, column `rmw_unguarded` |
| (not reported in the paper) monthly rates 1.6 to 3.4 of defect-keyword commits, with no trend | `data/tablet_commits.csv`, see "Periods in the data" |
| Whole-list rewrites lost 132 of 480 and 474 of 960 items at 0.1 s, 3 of 480 and 31 of 960 at 5 s | `experiment/results.json`, `lostUpdates`, strategy A, 2 and 4 tablets at 100 ms and at 5000 ms |
| Atomic appends and item documents lost none | same, strategies B and C |
| Client-side check: stale writes accepted, late item stored and hidden, note overwritten | `experiment/results.json`, `lateWriteAfterReconnect`, design `filter`, case `staleReset` |
| Identifier sent but not enforced: table returned to the old sitting, late item shown, new item hidden | same, design `stamp`, case `staleReset` (`tableBackOnOldSitting`, `lateItemShownByFilteringClient`, `otherTabletItemHiddenByFilter`) |
| Rule: stale writes rejected, new sitting intact, control accepted | same, design `rule`, cases `staleReset`, `staleKept`, `control` |

What a reviewer can reproduce: the three experiments, and the behaviour of the scripts on the
synthetic repository in `demo/`. What a reviewer cannot reproduce: the files in `data/`, which were computed
from private code, and the manual audit, which was read against that code.

## Run the scripts on another repository

    python3 scripts/mine_commits.py     <repo> commits.csv
    python3 scripts/snapshot_metrics.py <repo> sites.csv
    python3 scripts/exposure_metrics.py <repo> exposure.csv
    python3 scripts/audit_helper.py     <repo> <commit>

The scripts read git history only and assume Swift code that uses the Cloud Firestore
client library. The patterns are regular expressions at the top of each script.

## Measurement definitions

All counts are over non-test Swift files, ignoring comment lines. A monthly snapshot is the
last commit on or before the last day of the month.

| Paper | Column | Definition |
|---|---|---|
| Lines | `app_swift_lines` | lines in non-test Swift files |
| Writes (a) | `db_write_sites` | lines that call a client-side database write (set, update, add, delete) |
| Listen (b) | `listener_sites` | lines that attach a realtime listener |
| HTTP (c) | `http_request_sites` | lines that construct an HTTP request to the server |
| RMW (d) | `rmw_unguarded` | functions that read the database and later write to it in the same function, with no client transaction |
| List (e) | `whole_list_writes` | lines that write the whole item list of an order as one field of the shared table document |
| | `transaction_sites` | lines that open a client-side transaction |
| | `functions` | functions analysed (a `func` declared at an indent of at most four spaces, up to the next such declaration) |

Measure (d) is a pattern match over function bodies. It does not see a read and a write
that are split across functions, and it does not see a write that is computed from the
copy of a document that a realtime listener keeps on the device. The manual audit below
was done to bound both.

## Data dictionary

`tablet_commits.csv`, one row per commit, oldest first:

| Column | Meaning |
|---|---|
| `seq` | sequence number (replaces the commit hash) |
| `date` | commit date |
| `era` | period label, see the next section |
| `files_changed`, `insertions`, `deletions` | from `git log --numstat` |
| `sync_lines_added`, `sync_lines_removed` | changed lines in non-test Swift files that match the synchronisation pattern in `mine_commits.py` |
| `fix_keyword` | 1 if the commit message matches bug, fix, glitch, crash, issue, solved or resolved |
| `file_move` | 1 for a delete and re-add of the same file split over two commits; excluded from rates |

The monthly files have one row per month. Their columns are defined in the table above.
The phone client's first month (2026-02) is an empty project template.

## Periods in the data and designs in the paper

The `era` labels were fixed when the commit data was mined, before the paper's
terminology settled. They map to the paper as follows.

| `era` label | Starts | Paper |
|---|---|---|
| E0 pre-pilot | 27 Mar 2024 | before production use; not analysed |
| E1 whole-table overwrite | 1 Dec 2024 | D1, owner flag |
| E2 overwrite + upload flag | 21 Feb 2025 | D2, guarded rewrite and handshake |
| E3 per-item docs, live sync | 7 May 2025 | D3, and D4 from 6 Jun 2025 |
| E4 + payment lease | 13 Oct 2025 | D5 |
| E5 global listeners, forced sync | 11 Aug 2026 | D5 after the listener consolidation |

The monthly rates of defect-keyword commits (not reported in the paper; they showed no trend: 1.6 to 3.4 per
month; by period 1.9, 2.8, 3.4, 2.4, 1.6) are,
for E1 to E5, the number of commits with `fix_keyword` = 1 and at least one changed
synchronisation line, excluding `file_move` rows, divided by the length of the period in
months. `mine_commits.py` prints them. The end date of the last period is 30 Nov 2026.

Stage boundaries used in the paper (commit dates):

| Event | Date |
|---|---|
| Whole-list rewrite through one function, upload flag | 21 Feb 2025 |
| Takeover handshake removed, tables shared | 7 May 2025 |
| Sale creation moved to a server function | 6 Jun 2025 |
| One document per item, sitting identifier stamped | 14 Jun 2025 |
| Table transfer and table reset moved to the server | 25 and 27 Jun 2025 |
| Item transfer moved to the server; client ignores stale sitting identifiers | 1 and 2 Sep 2025 |
| Payment lease | 13 Oct 2025 |
| Lease created and deleted in client transactions | 4 Nov 2025 |
| Four listeners per venue in place of four per table | 11 Aug 2026 |

## The manual audit

`data/manual_audit.csv` holds the counts reported in the paper for two snapshots: the
peak of measure (d), May 2025, and the final code, November 2026.

What was done, using the lists printed by `audit_helper.py`:

1. Every function flagged by measure (d) at the peak was read and classified.
2. Every function that reads the database without writing was listed with all of its
   callers, and each caller that also writes was read to see whether it writes anything
   it had fetched.
3. Every client write site was read to see whether the written value is computed from a
   listener-held copy of the same document.

What the audit does not establish: recall was not computed, the audit was not repeated
by a second person, and only two of the monthly snapshots were audited. The output of
`audit_helper.py` for the product contains function names and is not included.

## What is not here, and why

| Not included | Reason |
|---|---|
| Source code of either client or of the server | commercial product |
| Commit hashes, commit messages, file names, author identities | they identify the product and its customers; the review is double-anonymous |
| The production database rules | commercial product; `experiment/fenced.rules` has the same form with names changed and authentication left out |
| Production data and console exports | customer data; the paper reports aggregates only |
| The interview answers behind the design rationale | they are reported in the paper as recollection |

Because the source is not included, the CSV files in `data/` cannot be regenerated by a
reviewer. The demo exists so that the scripts themselves can be run and inspected.
