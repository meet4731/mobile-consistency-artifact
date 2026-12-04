# Transfer study: protocol

Written 1 Dec 2026, before the recorded trials were run. One exploratory run preceded this
protocol: in it we saw two non-overlapping changes merged with no conflict copy, which led
us to the settings text quoted below. The expectations in this file are taken from the
project's documentation and settings text, not from that run.

## Question

In the studied point-of-sale app, an edit queued offline for one sitting of a table could
land on the next sitting of the same table. Does a late edit cross a lifecycle transition
in an independently developed offline-first app, and which design decision explains what
happens?

## Selection criteria

1. Open source, developed by an unrelated team, with a mobile client in general use.
2. Documented offline editing with later synchronisation.
3. An object shared between clients that can be closed and reopened.
4. Documentation of the intended behaviour when the same object is changed in two places.
5. The client's synchronisation code can be run from a released version, without a mobile
   device, against a local synchronisation target with synthetic data and no outside service.

## Case selected

Joplin, an open-source note and to-do application with Android, iOS, desktop and terminal
clients. Its documentation states that the applications are offline first, that the
desktop, mobile and terminal applications share the same back end, including the
synchroniser, and describes what happens when one note is modified in two places.
A to-do can be marked completed and then not completed again (closed and reopened).

Version under test: terminal client `joplin` 3.7.1 from npm, which installs the shared
library `@joplin/lib` 3.7.4. Synchronisation target: a local directory (file system target).
Two profiles on one machine stand for two devices. All data is synthetic.

What this case is not: the test drives the terminal client, not a phone. The claim that it
exercises the same synchroniser as the mobile app rests on the project's own architecture
documentation. A Joplin to-do has no notion of a new session: reopening it does not create
a new identity. That difference is part of what the study examines.

## Expected behaviour (from the project's documentation and settings text)

- Conflict documentation: when a note is modified in two places and then synchronised,
  the local note is copied to a Conflicts notebook and the remote note replaces the local one.
- Setting "Automatically merge non-conflicting note changes" (on by default): changes made
  to different lines are usually merged automatically.

Expected per case:

| Case | Expected |
|---|---|
| control: A edits the body offline; nothing else changes; A reconnects | A's edit is stored and shown on both clients |
| transition, same line: A edits the body offline; B completes the to-do, reopens it and rewrites the same line; A reconnects | conflict: B's text stays in the to-do on both clients; A's text is kept only as a copy in A's Conflicts notebook |
| transition only: A edits the body offline; B completes and reopens the to-do without touching the text; A reconnects | not specified by the documentation; we report what happens without calling it a defect |

## Procedure

Per trial: A creates a to-do with one line of text and synchronises; B synchronises.
A, without synchronising, changes the line. B performs the case's steps and synchronises.
A synchronises twice, B synchronises. We then record the text and completion state stored
in the synchronisation target, the text each client shows for the to-do (`joplin cat`),
and the notes each client holds in its Conflicts notebook. Ten trials per case.


## Addendum: two-factor design (written 1 Dec 2026, 23:12 UTC, before the runs below)

The first run had three Joplin cases. A reader asked which factor matters: the close and
reopen, or a competing edit to the same text. This addendum separates the two factors and
applies the same four cells to both apps.

While client A is offline with one queued edit to a text field:

| | B leaves the text unchanged | B rewrites the same text field |
|---|---|---|
| Object stays open | `open / none` | `open / same` |
| Object is closed and reopened | `reopened / none` | `reopened / same` |

### What earlier trials already covered (checked against the runner code)

Joplin, run 1 (`transfer-results-run1.json`):
- `control` is `open / none`: B does nothing.
- `transition_only` is `reopened / none`: B completes, synchronises, reopens, synchronises.
- `transition_same_line` is `reopened / same`: as above, and B rewrites the line before its
  second synchronisation.
- `open / same` was not run.

POS (`experiment/exp.mjs`): none of the four cells was run with matching operations. In
every earlier trial tablet B added an item, a different document, and never rewrote the
table field that A's queued write changes. The earlier trials therefore stand as reported
in the paper's late-write table, and all four cells are run fresh here.

### What is run now

- Joplin: all four cells, 10 trials each, in one run of `run_transfer.py`, so that one
  file (`transfer-results.json`) holds per-trial output for the whole table. Three of the
  four cells repeat run 1 and are therefore not blind. Run 1 is kept unchanged.
- POS: all four cells, 100 trials each, final design only (`fenced.rules`), with
  `experiment/exp2x2.mjs`. The queued edit is an update of the table's note that carries
  the sitting identifier A saw. A close and reopen is the reset used in `exp.mjs`: the
  server clears the note and issues a new identifier. B's rewrite carries the identifier
  current at that moment. Output: `experiment/results-2x2.json`.

For every trial both runners record the text stored, the text each client shows, and what
happened to the queued edit (POS: accepted or rejected; Joplin: applied, kept as a
conflict copy, or lost).

### Expected outcomes, stated before running

| Cell | POS, final design | Joplin |
|---|---|---|
| open / none | accepted; A's text stored | applied (seen in run 1) |
| open / same | accepted, because the identifier still matches; A's text replaces B's and no copy of B's text is kept | B's text stays; A's edit kept as a conflict copy (not yet observed; from the documentation) |
| reopened / none | rejected; note stays empty | applied (seen in run 1) |
| reopened / same | rejected; B's text stays | B's text stays; A's edit kept as a conflict copy (seen in run 1) |

The POS expectations follow from reading the rule: it compares identifiers and nothing
else. They had not been run when this was written. Whatever is observed is reported.


## Addendum 2: more trials (written 2 Dec 2026, 12:57 UTC, before the run below)

The four-cell Joplin run above had 10 trials per cell. To match the 100 trials per cell
of the POS column, the same runner is run again, unchanged, with 100 trials per cell:

    python3 run_transfer.py 100

Nothing else changes: same client version, same cells, same texts, same order of
operations. The 10-per-cell run is kept as `transfer-results-run2-10-per-cell.json`, and
`transfer-results.json` is replaced by the new run.

Expected: the same outcome in every trial of a cell as in the 10-per-cell run. Any trial
that differs is reported in the paper as it occurred.
