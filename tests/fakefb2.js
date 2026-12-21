// Minimal fake of the Firebase compat SDK, backed by a store in the Node test runner.
(function () {
  const listeners = [];
  window.__fakeDeliver = function (changes) {
    const snap = {
      docChanges: () => changes.map(c => ({ type: c.type, doc: { id: c.id, data: () => c.data } })),
    };
    listeners.forEach(cb => cb(snap));
  };
  function docRef(id) {
    return {
      // Like the real SDK: a write only resolves once the server has it.
      set: (p) => window.__serverDown ? new Promise(() => {}) : window.fakeSet(id, JSON.parse(JSON.stringify({ ...p, t: 1 }))),
      delete: () => window.fakeDel(id),
    };
  }
  function mk(all) { const ids = Object.keys(all); return { empty: !ids.length, forEach: fn => ids.forEach(id => fn({ id, data: () => all[id] })) }; }
  const col = {
    get: async (opts) => {
      const src = opts && opts.source;
      if (window.__serverDown && src !== "cache") { if (src === "server") return new Promise(() => {}); await new Promise(r => setTimeout(r, 1000)); return mk(await window.fakeGetCache()); }
      if (src === "cache") return mk(await window.fakeGetCache());
      return mk(await window.fakeGetAll());
    },
    doc: docRef,
    onSnapshot: (cb) => { listeners.push(cb); return () => {}; },
  };
  const db = {
    enablePersistence: () => Promise.resolve(),
    collection: () => ({ doc: () => ({ collection: () => col }) }),
    batch: () => { const ops = []; return { set: (ref, p) => ops.push([ref, p]), commit: async () => { for (const [r, p] of ops) await r.set(p); } }; },
  };
  const firestore = () => db;
  firestore.FieldValue = { serverTimestamp: () => 1 };
  const auth = () => ({ onAuthStateChanged: cb => setTimeout(() => cb({ uid: 'u1', email: 'test@example.com' }), 0), signOut: () => Promise.resolve() });
  auth.GoogleAuthProvider = function () {};
  window.firebase = { initializeApp: () => {}, firestore, auth };
})();
