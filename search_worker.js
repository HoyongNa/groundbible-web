/**
 * GroundBible WebApp v4.0 — Dedicated OS-Thread Search Worker
 * Runs off the main 120Hz UI thread; each worker owns a slice of the 66 books
 * and caches fetched/imported books in worker memory for sub-15ms parallel full-text search.
 */

const cache = new Map(); // key: `${verId}:${bookIdx}` -> string[][]

async function loadBook(verId, bookIdx, baseUrl) {
  const key = `${verId}:${bookIdx}`;
  if (cache.has(key)) return cache.get(key);
  const pad = String(bookIdx).padStart(2, '0');
  const res = await fetch(`${baseUrl}data/versions/${verId}/b${pad}.json`);
  if (!res.ok) return [];
  const data = await res.json();
  cache.set(key, data);
  return data;
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'load_custom') {
    // Store user-imported translation slice (e.g. personal NKRV / NIV) directly in worker memory
    const { verId, slice } = msg;
    for (const [bIdx, chapters] of slice) {
      cache.set(`${verId}:${bIdx}`, chapters);
    }
    self.postMessage({ type: 'custom_loaded', id: msg.id });
    return;
  }

  if (msg.type === 'search') {
    const { id, verId, bookIndices, query, maxHits, baseUrl, isCustom } = msg;
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) {
      self.postMessage({ type: 'result', id, hits: [], scannedVerses: 0 });
      return;
    }
    const hits = [];
    let scannedVerses = 0;

    for (const bIdx of bookIndices) {
      let chapters = cache.get(`${verId}:${bIdx}`);
      if (!chapters && !isCustom) {
        chapters = await loadBook(verId, bIdx, baseUrl);
      }
      if (!chapters) continue;
      for (let c = 0; c < chapters.length; c++) {
        const verses = chapters[c];
        if (!verses) continue;
        for (let v = 0; v < verses.length; v++) {
          scannedVerses++;
          const text = verses[v];
          if (text && text.toLowerCase().includes(needle)) {
            if (hits.length < maxHits) {
              hits.push({ b: bIdx, c: c + 1, v: v + 1, text });
            }
          }
        }
      }
    }
    self.postMessage({ type: 'result', id, hits, scannedVerses });
  }
};
