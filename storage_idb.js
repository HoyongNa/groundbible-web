/**
 * GroundBible WebApp v4.0 — Local IndexedDB Vault for User-Imported Translations
 * Stores user's personal licensed Bible files (e.g. NKRV 개역개정 / 새번역 / NIV JSON or TXT)
 * strictly on-device in IndexedDB — NEVER uploaded to any server.
 */

const DB_NAME = 'GroundBibleVaultV4';
const STORE_VER = 'custom_versions';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_VER)) {
        db.createObjectStore(STORE_VER, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listCustomVersions() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VER, 'readonly');
    const req = tx.objectStore(STORE_VER).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomVersion(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VER, 'readwrite');
    tx.objectStore(STORE_VER).put(record);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCustomVersion(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VER, 'readwrite');
    tx.objectStore(STORE_VER).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Parses personal Bible JSON or TXT files into canonical 66-book array: books[bookIdx][chIdx][vIdx]
 * Supports:
 *  1) 66-book JSON array ([{ chapters: [[...]] }] or [[[...]]])
 *  2) Flat verse JSON ({ verses: [{ book, chapter, verse, text }] })
 *  3) Plain Korean/English TXT (e.g. "창1:1 태초에 하나님이...", "Gen 1:1 In the beginning...")
 */
export function parsePersonalBibleJson(rawText, booksMeta = []) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '').trim();

  // Try JSON first
  if (clean.startsWith('[') || clean.startsWith('{')) {
    const data = JSON.parse(clean);
    if (Array.isArray(data) && data.length === 66) {
      const books = [];
      let verses = 0;
      for (let i = 0; i < 66; i++) {
        const item = data[i];
        const chs = Array.isArray(item) ? item : (item && Array.isArray(item.chapters) ? item.chapters : []);
        const cleaned = chs.map((ch) => {
          const arr = Array.isArray(ch) ? ch.map((v) => String(v || '').trim()) : [];
          verses += arr.length;
          return arr;
        });
        books.push(cleaned);
      }
      if (verses > 1000) return { books, verses };
    }

    const list = Array.isArray(data) ? data : (data && Array.isArray(data.verses) ? data.verses : null);
    if (list && list.length > 1000 && list[0] && (list[0].text !== undefined)) {
      const books = Array.from({ length: 66 }, () => []);
      let verses = 0;
      for (const row of list) {
        const b = Number(row.book ?? row.book_id ?? row.b) - 1;
        const c = Number(row.chapter ?? row.c) - 1;
        const v = Number(row.verse ?? row.v) - 1;
        if (b >= 0 && b < 66 && c >= 0 && v >= 0) {
          while (books[b].length <= c) books[b].push([]);
          while (books[b][c].length <= v) books[b][c].push('');
          books[b][c][v] = String(row.text || '').trim();
          verses++;
        }
      }
      if (verses > 1000) return { books, verses };
    }
  }

  // Try plain TXT format: "창1:1 태초에...", "창세기 1:1 ...", "Gen 1:1 ..."
  const alias = new Map();
  (booksMeta || []).forEach((m) => {
    alias.set(m.ko, m.i);
    alias.set(m.ks, m.i);
    alias.set(m.en.toLowerCase(), m.i);
    alias.set(m.es.toLowerCase(), m.i);
  });
  const books = Array.from({ length: 66 }, () => []);
  let verses = 0;
  for (const line of clean.split(/\r?\n/)) {
    const m = line.trim().match(/^([가-힣a-zA-Z0-9]+)\s*(\d+):(\d+)\s+(.+)$/);
    if (!m) continue;
    const bIdx = alias.get(m[1]) ?? alias.get(m[1].toLowerCase());
    if (bIdx === undefined) continue;
    const c = parseInt(m[2], 10) - 1;
    const v = parseInt(m[3], 10) - 1;
    if (c < 0 || v < 0) continue;
    while (books[bIdx].length <= c) books[bIdx].push([]);
    while (books[bIdx][c].length <= v) books[bIdx][c].push('');
    books[bIdx][c][v] = m[4].trim();
    verses++;
  }
  if (verses > 1000) return { books, verses };

  throw new Error('지원하지 않는 파일 형식입니다. (66권 표준 JSON 또는 "창1:1 ..." 형식의 TXT 지원)');
}
