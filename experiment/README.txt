Reproduction experiment
=======================

It runs on the official Cloud Firestore emulator on your own machine. It does not touch
any real project or any production data.

Part 1: lost updates
--------------------
2 or 4 simulated tablets each add 4 items to the same table, with short, medium and long
gaps between actions. Three ways of storing the items are compared:
  A  rewrite the whole item list (read, append, write back)
  B  atomic append to the list (arrayUnion)
  C  one document per item
The script counts items that are missing at the end.

Part 2: a late write after reconnecting
---------------------------------------
Tablet A opens a table in sitting s1 and goes offline. While offline it queues four writes
composed for s1: a table field, a new item, a change to an existing item, and the deletion
of an existing item.
  staleReset:   before A reconnects, the sitting is closed: its items are deleted and the
                same table is reopened as sitting s2 (the order of steps the production
                reset uses), and tablet B adds an item for s2. A queued change to an item
                that no longer exists can only fail as "not found"; this is counted
                separately from a rejection by the rule.
  staleKept:    the same, but the old sitting's items are left in place, so that a queued
                change to one of them reaches an existing document.
  control case: the sitting stays open, and tablet B adds an item to it
Then A reconnects. The script records what the database did with each queued write and
what is stored afterwards. Three designs are compared:
  filter  no check in the database (open.rules). Items carry the sitting id and clients
          ignore items whose id differs from the table's. Table writes do not carry the
          id. This is a reconstruction of the earlier design's check, not of the rules
          deployed at the time.
  stamp   as filter, but every table write also carries the sitting id. The database
          still checks nothing. This in-between case is constructed to answer one
          question: is attaching the id enough without enforcing it?
  rule    every table write carries the sitting id and a database rule (fenced.rules)
          rejects writes whose id differs from the table's. The rule has the same form as
          the one used in production, with names changed and authentication left out.
100 trials of each of the three cases per design.

Requirements
------------
Node.js 20 or newer, and Java 21 or newer (the emulator needs it).

Run
---
  npm install
  npm run experiment      (about 5 to 10 minutes)

Results are printed and saved to results.json. The last lines of the output are a
nine-line summary of Part 2.
`npm run quick` is a one-minute version to check that everything works.
`npm run selftest` checks the script itself without the emulator; its output is not evidence.


Two-factor late-edit test (exp2x2.mjs)
--------------------------------------
Final design only (fenced.rules). Tablet A queues one edit to the table's note while
offline. Meanwhile the sitting stays open or the table is reset and reopened, and tablet B
leaves the note alone or rewrites it. Four cells, 100 trials each. For every trial the
script records whether the database accepted or rejected A's edit, what is stored, and
what each tablet shows.

  npm run matrix          (about two minutes)

Results are printed and saved to results-2x2.json.
