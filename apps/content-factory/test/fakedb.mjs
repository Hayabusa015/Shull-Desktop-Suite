/* A stand-in for the artifact database that enforces its rules: path parity (even = document, odd =
 * collection), the segment alphabet, whole-document set, 256 KiB bodies, and where on top-level fields. */
export function fakeDb() {
  const docs = new Map();
  const writes = [];
  const seg = (path) => {
    const s = path.split('/');
    if (s.some((x) => !/^[A-Za-z0-9_\-.~:@+]+$/.test(x) || x === '.' || x === '..')) throw new TypeError(`bad path ${path}`);
    return s;
  };
  const snap = (path) => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined), metadata: { fromCache: false, hasPendingWrites: false } });
  const doc = (path) => {
    if (seg(path).length % 2) throw new TypeError(`${path} is a collection path`);
    return {
      id: path.split('/').pop(), path,
      get: async () => snap(path),
      set: async (d) => {
        if (!d || typeof d !== 'object' || Array.isArray(d)) throw { code: 'invalid_argument', message: 'body' };
        if (new TextEncoder().encode(JSON.stringify(d)).length > 256 * 1024) throw { code: 'invalid_argument', message: 'too big' };
        writes.push(path); docs.set(path, structuredClone(d));
      },
      delete: async () => { throw new Error('the planner store never deletes'); },
      collection: (c) => collection(`${path}/${c}`),
    };
  };
  const query = (path, filters = []) => ({
    where: (f, op, v) => query(path, [...filters, [f, op, v]]),
    get: async () => {
      const depth = seg(path).length + 1;
      const hits = [...docs.keys()].filter((k) => k.startsWith(`${path}/`) && k.split('/').length === depth)
        .filter((k) => filters.every(([f, op, v]) => { const x = docs.get(k)[f]; return op === '>=' ? x != null && x >= v : op === '<=' ? x != null && x <= v : op === '==' ? x === v : false; }))
        .sort();
      const d = hits.map(snap);
      return { docs: d, size: d.length, empty: !d.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } };
    },
  });
  const collection = (path) => {
    if (!(seg(path).length % 2)) throw new TypeError(`${path} is a document path`);
    return { ...query(path), path, doc: (id) => doc(`${path}/${id}`) };
  };
  return { db: { doc, collection }, docs, writes };
}
