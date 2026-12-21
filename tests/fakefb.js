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
      set: (p) => window.fakeSet(id, JSON.parse(JSON.stringify({ ...p, t: 1 }))),
      delete: () => window.fakeDel(id),
    };
  }
  const col = {
    get: async () => {
      if (window.__hangGet) return new Promise(() => {}); // server never answers
      const all = await window.fakeGetAll();
      const ids = Object.keys(all);
      return { empty: !ids.length, forEach: fn => ids.forEach(id => fn({ id, data: () => all[id] })) };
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
