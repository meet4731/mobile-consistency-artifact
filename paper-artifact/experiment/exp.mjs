// Reproduction experiment for the paper.
// Runs against the official Cloud Firestore emulator (no production system involved).
//
//   Part 1: lost updates. K simulated tablets each add M items to the same table.
//           A  whole-list rewrite  (read the list, append, write the whole list back)
//           B  atomic append       (arrayUnion on the list field)
//           C  one document per item
//           We count items that are missing at the end.
//
//   Part 2: a late write after reconnecting. Tablet A reads a table in sitting s1 and goes
//           offline. While offline it queues four writes composed for s1:
//             tableField  set a note on the table
//             itemCreate  add a new item
//             itemUpdate  increase the quantity of an existing item
//             itemDelete  delete an existing item
//           staleReset:   before A reconnects, the sitting is closed: the old sitting's
//                         items are deleted and the table is reopened as sitting s2 (the
//                         order of steps the production reset uses), and tablet B adds an
//                         item for s2
//           staleKept:    the same, but the old sitting's items are left in place, so that
//                         a queued change to one of them reaches an existing document
//           control case: the sitting stays open, and tablet B adds an item to it
//           Then A reconnects. We record what the database did with each queued write and
//           what is stored afterwards. Three designs are compared:
//             filter  no check in the database. Items carry the sitting id and clients
//                     ignore items whose id differs from the table's. Table writes do not
//                     carry the id. (A reconstruction of the earlier design's check.)
//             stamp   as filter, but every table write also carries the sitting id.
//                     The database still checks nothing. (A constructed in-between case:
//                     is attaching the id enough without enforcing it?)
//             rule    every table write carries the sitting id and a database rule
//                     (fenced.rules) rejects writes whose id differs from the table's.
//
// Usage:  npm run experiment          (official emulator)
//         node exp.mjs --mock         (in-memory stand-in, only to test this script)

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

// ---------------------------------------------------------------- part 1
async function lostUpdateTrial(env, strategy, K, M, meanGapMs, id) {
  const path = `tables/${strategy}-${K}-${meanGapMs}-${id}`;
  await env.asServer((db) => db.doc(path).set({ sitting: 's1', items: [] }));
  const tablet = async (k) => {
    const ref = env.clients[k].doc(path);
    for (let m = 0; m < M; m++) {
      await sleep(uniform(0, 2 * meanGapMs));
      const item = { id: `t${k}-i${m}`, sitting: 's1' };
      if (strategy === 'A') {
        const list = (await ref.get()).data().items;      // read
        await sleep(uniform(20, 80));                     // app and network time
        await ref.update({ sitting: 's1', items: [...list, item] }); // write whole list
      } else if (strategy === 'B') {
        await ref.update({ sitting: 's1', items: arrayUnion(item) });
      } else {
        await ref.collection('items').doc(item.id).set(item);
      }
    }
  };
  await Promise.all(Array.from({ length: K }, (_, k) => tablet(k)));
  const present = strategy === 'C'
    ? (await env.clients[0].doc(path).collection('items').get()).size
    : (await env.clients[0].doc(path).get()).data().items.length;
  return K * M - present; // items lost
}

async function part1() {
  const M = 4, trials = QUICK ? 6 : 60, parallel = 30;
  const env = await makeEnv('demo-open', 'open.rules', 4);
  const rows = [];
  for (const strategy of ['A', 'B', 'C']) {
    for (const K of [2, 4]) {
      for (const gap of QUICK ? [50] : [100, 1000, 5000]) {
        let lost = 0, hit = 0;
        for (let start = 0; start < trials; start += parallel) {
          const batch = Array.from({ length: Math.min(parallel, trials - start) }, (_, i) =>
            lostUpdateTrial(env, strategy, K, M, gap, start + i));
          for (const l of await Promise.all(batch)) { lost += l; if (l > 0) hit++; }
        }
        const row = { strategy, tablets: K, meanGapMs: gap, trials, itemsWritten: trials * K * M, itemsLost: lost, trialsWithLoss: hit };
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
  }
  await env.cleanup();
  return rows;
}

// ---------------------------------------------------------------- part 2
const settle = (promise) => Promise.race([
  promise.then(() => 'accepted', (e) => (e.code === 'permission-denied' ? 'rejected' : e.code === 'not-found' ? 'notFound' : `error:${e.code || e.message}`)),
  sleep(30000).then(() => 'timeout'),
]);

async function reconnectRun(design, rulesFile) {
  const perCase = QUICK ? 5 : 100;
  const env = await makeEnv(`demo-${design}`, rulesFile, 2);
  const [A, B] = env.clients;
  const KINDS = ['tableField', 'itemCreate', 'itemUpdate', 'itemDelete'];
  const blank = () => ({
    trials: 0,
    lateWrites: Object.fromEntries(KINDS.map((k) => [k, { accepted: 0, rejected: 0, notFound: 0, other: 0 }])),
    after: { tableNoteChanged: 0, tableBackOnOldSitting: 0, lateItemStored: 0, oldItemChanged: 0, oldItemPresent: 0,
             otherTabletItemMissing: 0, otherTabletItemHiddenByFilter: 0, lateItemShownByFilteringClient: 0, newSittingStoredStateIntact: 0 },
  });
  const CASES = ['staleReset', 'staleKept', 'control'];
  const out = { design, rules: rulesFile, staleReset: blank(), staleKept: blank(), control: blank() };

  for (let i = 0; i < CASES.length * perCase; i++) {
    const which = CASES[i % CASES.length];
    const stale = which !== 'control';
    const o = out[which];
    const path = `tables/r-${design}-${i}`;
    await env.asServer(async (db) => {
      await db.doc(path).set({ sitting: 's1', note: '' });
      await db.doc(path).collection('items').doc('old1').set({ id: 'old1', sitting: 's1', quantity: 1 });
      await db.doc(path).collection('items').doc('old2').set({ id: 'old2', sitting: 's1', quantity: 1 });
    });

    // tablet A opens the table while online, then loses its connection
    const composedFor = (await A.doc(path).get()).data().sitting;
    await A.doc(path).collection('items').get();
    await A.disableNetwork();

    // A queues four writes composed for the sitting it saw
    const tableWrite = design === 'filter' ? { note: 'from A' } : { note: 'from A', sitting: composedFor };
    const queued = {
      tableField: settle(A.doc(path).update(tableWrite)),
      itemCreate: settle(A.doc(path).collection('items').doc('late').set({ id: 'late', sitting: composedFor, quantity: 1 })),
      itemUpdate: settle(A.doc(path).collection('items').doc('old1').update({ quantity: increment(1) })),
      itemDelete: settle(A.doc(path).collection('items').doc('old2').delete()),
    };

    // meanwhile, online: in the stale case the sitting is closed and the table reopened
    const current = stale ? 's2' : 's1';
    if (stale) await env.asServer(async (db) => {
      if (which === 'staleReset') {
        await db.doc(path).collection('items').doc('old1').delete();
        await db.doc(path).collection('items').doc('old2').delete();
      }
      await db.doc(path).update({ sitting: 's2', note: '' });
    });
    await B.doc(path).collection('items').doc('fromB').set({ id: 'fromB', sitting: current, quantity: 1 });

    // A reconnects and its queue is sent
    await A.enableNetwork();
    for (const k of KINDS) {
      const r = await queued[k];
      if (r === 'accepted' || r === 'rejected' || r === 'notFound') o.lateWrites[k][r]++; else { o.lateWrites[k].other++; console.error(`unexpected outcome ${r} for ${k} in ${path}`); }
    }

    // what is stored now (read with rules disabled), and what a filtering client would show
    const s = await env.asServer(async (db) => {
      const t = (await db.doc(path).get()).data();
      const items = {};
      for (const d of (await db.doc(path).collection('items').get()).docs) items[d.data().id] = d.data();
      return { t, items };
    });
    const shownByB = (await B.doc(path).collection('items').get()).docs.map((d) => d.data()).filter((x) => x.sitting === s.t.sitting);
    const noteChanged = s.t.note === 'from A';
    const backOnOld = s.t.sitting !== current;
    const lateStored = !!s.items.late;
    const oldChanged = !!s.items.old1 && s.items.old1.quantity !== 1;
    const oldPresent = !!s.items.old1 || !!s.items.old2;
    const bMissing = !s.items.fromB || s.items.fromB.quantity !== 1 || s.items.fromB.sitting !== current;
    o.trials++;
    if (noteChanged) o.after.tableNoteChanged++;
    if (backOnOld) o.after.tableBackOnOldSitting++;
    if (lateStored) o.after.lateItemStored++;
    if (oldChanged) o.after.oldItemChanged++;
    if (oldPresent) o.after.oldItemPresent++;
    if (bMissing) o.after.otherTabletItemMissing++;
    if (shownByB.some((x) => x.id === 'late')) o.after.lateItemShownByFilteringClient++;
    // the other tablet's own item is stored but no longer shown, because the table's id changed under it
    if (!bMissing && !shownByB.some((x) => x.id === 'fromB')) o.after.otherTabletItemHiddenByFilter++;
    // intact: the new sitting holds only what belongs to it
    // (in staleKept the old items are meant to be there; the unchecked delete is the only allowed effect)
    const oldOk = which === 'staleReset' ? !oldPresent : !oldChanged;
    if (stale && !noteChanged && !backOnOld && !lateStored && oldOk && !bMissing) o.after.newSittingStoredStateIntact++;
  }
  await env.cleanup();
  console.log(JSON.stringify(out));
  return out;
}

// ---------------------------------------------------------------- main
const started = new Date().toISOString();
const lostUpdates = await part1();
const lateWriteAfterReconnect = [await reconnectRun('filter', 'open.rules'), await reconnectRun('stamp', 'open.rules'), await reconnectRun('rule', 'fenced.rules')];
const file = MOCK ? 'results-mock.json' : 'results.json';
fs.writeFileSync(file, JSON.stringify({ started, finished: new Date().toISOString(), backend: MOCK ? 'in-memory stand-in (not evidence)' : 'Cloud Firestore emulator', node: process.version, lostUpdates, lateWriteAfterReconnect }, null, 1));

// short summary for the terminal
const line = (r, c) => {
  const w = r[c].lateWrites, a = r[c].after, n = r[c].trials;
  const acc = (k) => `${w[k].accepted}/${n}` + (w[k].notFound ? ` (${w[k].notFound} not found)` : '');
  return `  ${r.design.padEnd(6)} ${c.padEnd(10)} accepted: tableField ${acc('tableField')}, itemCreate ${acc('itemCreate')}, itemUpdate ${acc('itemUpdate')}, itemDelete ${acc('itemDelete')} | stored late item ${a.lateItemStored}/${n}, shown by filtering client ${a.lateItemShownByFilteringClient}/${n}, note changed ${a.tableNoteChanged}/${n}, table back on old sitting ${a.tableBackOnOldSitting}/${n}, other tablet's item hidden ${a.otherTabletItemHiddenByFilter}/${n}, new sitting intact ${c === 'control' ? 'n/a' : a.newSittingStoredStateIntact + '/' + n}`;
};
console.log('\nLate write after reconnecting (accepted writes out of trials):');
for (const r of lateWriteAfterReconnect) for (const c of ['staleReset', 'staleKept', 'control']) console.log(line(r, c));
console.log(`\nWrote ${file}`);
process.exit(0);
