/**
 * GroundBible WebApp v4.0 — Multi-Thread Web Worker Pool
 * Detects smartphone CPU cores (navigator.hardwareConcurrency) and shards
 * all 66 books across up to 4 parallel OS worker threads with 0ms UI jank.
 */

export class BibleWorkerPool {
  constructor() {
    const cores = Math.max(2, Number(navigator.hardwareConcurrency || 4));
    this.workerCount = Math.min(4, cores);
    this.workers = [];
    this.shards = [];
    this.reqSeq = 1;
    this.pending = new Map();
    this.baseUrl = new URL('./', window.location.href).href;

    for (let i = 0; i < this.workerCount; i++) {
      this.shards.push([]);
    }
    for (let b = 0; b < 66; b++) {
      this.shards[b % this.workerCount].push(b);
    }

    for (let i = 0; i < this.workerCount; i++) {
      const w = new Worker('./search_worker.js');
      w.onmessage = (ev) => {
        const d = ev.data || {};
        const resolver = this.pending.get(d.id);
        if (resolver) {
          this.pending.delete(d.id);
          resolver(d);
        }
      };
      this.workers.push(w);
    }
  }

  async syncCustomVersion(verId, booksArray) {
    const tasks = this.workers.map((w, idx) => {
      const id = this.reqSeq++;
      const slice = this.shards[idx].map((bIdx) => [bIdx, booksArray[bIdx] || []]);
      return new Promise((resolve) => {
        this.pending.set(id, resolve);
        w.postMessage({ type: 'load_custom', id, verId, slice });
      });
    });
    await Promise.all(tasks);
  }

  async searchAll(verId, query, isCustom = false, maxTotalHits = 120) {
    const t0 = performance.now();
    const perWorker = Math.ceil(maxTotalHits / this.workerCount) + 10;
    const tasks = this.workers.map((w, idx) => {
      const id = this.reqSeq++;
      return new Promise((resolve) => {
        this.pending.set(id, resolve);
        w.postMessage({
          type: 'search',
          id,
          verId,
          bookIndices: this.shards[idx],
          query,
          maxHits: perWorker,
          baseUrl: this.baseUrl,
          isCustom,
        });
      });
    });
    const parts = await Promise.all(tasks);
    const hits = [];
    let scannedVerses = 0;
    for (const p of parts) {
      scannedVerses += p.scannedVerses || 0;
      for (const h of (p.hits || [])) hits.push(h);
    }
    hits.sort((a, b) => (a.b - b.b) || (a.c - b.c) || (a.v - b.v));
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    return {
      hits: hits.slice(0, maxTotalHits),
      totalFound: hits.length,
      scannedVerses,
      threads: this.workerCount,
      cores: navigator.hardwareConcurrency || this.workerCount,
      elapsedMs,
    };
  }
}
