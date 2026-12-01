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
