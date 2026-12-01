// Two-factor test of a late edit, final design only (fenced.rules).
// Runs against the official Cloud Firestore emulator (no production system involved).
//
// Tablet A opens a table in sitting s1, goes offline and queues one edit to a text field
// of the table (the note), carrying the sitting identifier it saw. While A is offline:
//
//   lifecycle   open      the sitting stays open
//               reopened  the sitting is closed and the table reopened as sitting s2
//                         (the reset clears the note, as in exp.mjs)
//   other edit  none      tablet B does not touch the note
//               same      tablet B, online, rewrites the same note for the current sitting
//
// Then A reconnects. For every trial we record whether the database accepted or rejected
// A's queued edit, the note and sitting stored afterwards, and the note each tablet shows.
// The database has no notion of a conflict copy: a rejected or overwritten text is gone.
//
// Usage:  npm run matrix              (official emulator, 100 trials per cell)
//         node exp2x2.mjs --mock      (in-memory stand-in, only to test this script)

import fs from 'fs';

const MOCK = process.argv.includes('--mock');
const QUICK = process.argv.includes('--quick');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uniform = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- backends
let arrayUnion, increment, makeEnv;
if (!MOCK) {
  const { initializeTestEnvironment } = await import('@firebase/rules-unit-testing');
  const firebase = (await import('firebase/compat/app')).default;
  await import('firebase/compat/firestore');
  arrayUnion = (x) => firebase.firestore.FieldValue.arrayUnion(x);
  increment = (n) => firebase.firestore.FieldValue.increment(n);
  makeEnv = async (projectId, rulesFile, tablets) => {
    const env = await initializeTestEnvironment({
      projectId,
      firestore: { rules: fs.readFileSync(rulesFile, 'utf8'), host: '127.0.0.1', port: 8085 },
    });
    // each context is a separate client with its own connection and its own write queue
    const clients = Array.from({ length: tablets }, () => env.unauthenticatedContext().firestore());
    // withSecurityRulesDisabled does not pass the callback's result on, so we capture it
    const asServer = async (fn) => {
      let result;
      await env.withSecurityRulesDisabled(async (ctx) => { result = await fn(ctx.firestore()); });
      return result;
    };
    return { clients, asServer, cleanup: () => env.cleanup() };
  };
} else {
  // Minimal in-memory stand-in with the same calls, used only to test the harness logic.
  const UNION = Symbol('union'), INC = Symbol('inc');
  arrayUnion = (x) => ({ [UNION]: x });
  increment = (n) => ({ [INC]: n });
  makeEnv = async (projectId, rulesFile, tablets) => {
    const fenced = rulesFile.startsWith('fenced');
    const store = new Map();
    const lag = () => sleep(uniform(1, 4));
    const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
    const tableOf = (parts) => store.get(parts.slice(0, 2).join('/'));
    const merge = (cur, data) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(data)) {
        if (v && v[UNION] !== undefined) next[k] = [...(next[k] || []), v[UNION]];
        else if (v && v[INC] !== undefined) next[k] = (next[k] || 0) + v[INC];
        else next[k] = v;
      }
      return next;
    };
    const mk = (server) => {
      const net = { online: true, queue: [] };
      // a write made offline waits in the queue and is applied, in order, on reconnecting
      const send = (apply) => new Promise((resolve, reject) => {
        const run = async () => { try { await lag(); apply(); resolve(); } catch (e) { reject(e); } };
        if (net.online) run(); else net.queue.push(run);
      });
      const doc = (path) => {
        const parts = path.split('/');
        const isItem = parts.length === 4;
        const check = (after) => {
          if (!fenced || server) return;
          const t = isItem ? tableOf(parts) : store.get(path);
          if (!t || t.sitting !== after.sitting) throw denied();
        };
        return {
          async get() { await lag(); const d = store.get(path); return { exists: !!d, data: () => (d ? structuredClone(d) : undefined) }; },
          set: (data) => send(() => { if (isItem) check(data); store.set(path, structuredClone(data)); }),
          update: (data) => send(() => {
            const cur = store.get(path);
            if (!cur) throw Object.assign(new Error('not-found'), { code: 'not-found' });
            const next = merge(cur, data);
            check(next);
            store.set(path, next);
          }),
          delete: () => send(() => { store.delete(path); }),
          collection(name) {
            const pre = `${path}/${name}/`;
            return {
              doc: (id) => doc(`${pre}${id}`),
              async get() {
                await lag();
                const docs = [...store.entries()].filter(([k]) => k.startsWith(pre)).map(([, v]) => ({ data: () => structuredClone(v) }));
                return { size: docs.length, docs };
              },
            };
          },
        };
      };
      return {
        doc,
        async disableNetwork() { net.online = false; },
        async enableNetwork() { net.online = true; const q = net.queue.splice(0); for (const run of q) await run(); },
      };
    };
    return { clients: Array.from({ length: tablets }, () => mk(false)), asServer: (fn) => fn(mk(true)), cleanup: async () => {} };
  };
}

// ---------------------------------------------------------------- the four cells
const settle = (promise) => Promise.race([
  promise.then(() => 'accepted', (e) => (e.code === 'permission-denied' ? 'rejected' : `error:${e.code || e.message}`)),
  sleep(30000).then(() => 'timeout'),
]);

const PER_CELL = QUICK ? 5 : 100;
const CELLS = [
  { cell: 'open_none', lifecycle: 'open', other: 'none' },
  { cell: 'open_same', lifecycle: 'open', other: 'same' },
  { cell: 'reopened_none', lifecycle: 'reopened', other: 'none' },
  { cell: 'reopened_same', lifecycle: 'reopened', other: 'same' },
];
const BASE = 'base note', A_EDIT = 'from A (offline)', B_NEW = 'from B (online)';

const started = new Date().toISOString();
const env = await makeEnv('demo-matrix', 'fenced.rules', 2);
const [A, B] = env.clients;
const trials = [];
for (let n = 0; n < PER_CELL; n++) {
  for (const c of CELLS) {
    const path = `tables/m-${c.cell}-${n}`;
    await env.asServer((db) => db.doc(path).set({ sitting: 's1', note: BASE }));

    // tablet A opens the table while online, then loses its connection and queues its edit
    const composedFor = (await A.doc(path).get()).data().sitting;
    await A.disableNetwork();
    const queued = settle(A.doc(path).update({ note: A_EDIT, sitting: composedFor }));

    // meanwhile, online
    if (c.lifecycle === 'reopened') await env.asServer((db) => db.doc(path).update({ sitting: 's2', note: '' }));
    if (c.other === 'same') {
      const current = (await B.doc(path).get()).data().sitting;
      await B.doc(path).update({ note: B_NEW, sitting: current });
    }

    // A reconnects and its queued edit is sent
    await A.enableNetwork();
    const outcome = await queued;
    const stored = await env.asServer(async (db) => (await db.doc(path).get()).data());
    const shownA = (await A.doc(path).get()).data().note;
    const shownB = (await B.doc(path).get()).data().note;
    const t = { n, cell: c.cell, lifecycle: c.lifecycle, other_edit: c.other, queued_edit: outcome,
                stored_note: stored.note, stored_sitting: stored.sitting, shown_A: shownA, shown_B: shownB };
    trials.push(t);
    if (!['accepted', 'rejected'].includes(outcome)) console.error(`unexpected outcome ${outcome} in ${path}`);
  }
}
await env.cleanup();

const count = (cell, pred) => trials.filter((t) => t.cell === cell && pred(t)).length;
const summary = {};
for (const c of CELLS) {
  summary[c.cell] = {
    trials: count(c.cell, () => true),
    queued_edit_accepted: count(c.cell, (t) => t.queued_edit === 'accepted'),
    queued_edit_rejected: count(c.cell, (t) => t.queued_edit === 'rejected'),
    stored_is_A_edit: count(c.cell, (t) => t.stored_note === A_EDIT),
    stored_is_B_text: count(c.cell, (t) => t.stored_note === B_NEW),
    stored_is_base: count(c.cell, (t) => t.stored_note === BASE),
    stored_is_empty: count(c.cell, (t) => t.stored_note === ''),
    stored_sitting_is_s2: count(c.cell, (t) => t.stored_sitting === 's2'),
    A_shows_A_edit: count(c.cell, (t) => t.shown_A === A_EDIT),
    A_shows_B_text: count(c.cell, (t) => t.shown_A === B_NEW),
    B_shows_A_edit: count(c.cell, (t) => t.shown_B === A_EDIT),
    B_shows_B_text: count(c.cell, (t) => t.shown_B === B_NEW),
  };
}
const file = MOCK ? 'results-2x2-mock.json' : 'results-2x2.json';
fs.writeFileSync(file, JSON.stringify({ started, finished: new Date().toISOString(),
  backend: MOCK ? 'in-memory stand-in (not evidence)' : 'Cloud Firestore emulator', node: process.version, rules: 'fenced.rules',
  trials_per_cell: PER_CELL, texts: { base: BASE, A_edit: A_EDIT, B_new: B_NEW }, summary, trials }, null, 1));
console.log('\nLate edit, two factors (final design):');
for (const c of CELLS) {
  const s = summary[c.cell];
  console.log(`  ${c.cell.padEnd(14)} accepted ${s.queued_edit_accepted}/${s.trials}, rejected ${s.queued_edit_rejected}/${s.trials} | stored: A's ${s.stored_is_A_edit}, B's ${s.stored_is_B_text}, base ${s.stored_is_base}, empty ${s.stored_is_empty} | A shows A's ${s.A_shows_A_edit}, B's ${s.A_shows_B_text} | B shows A's ${s.B_shows_A_edit}, B's ${s.B_shows_B_text}`);
}
console.log(`\nWrote ${file}`);
process.exit(0);
