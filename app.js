/**
 * GroundBible WebApp v4.5 — Full-Featured Cognitive Multi-Version Bible PWA
 * Preserves ALL signature GroundBible features (minus BGM & TTS):
 *  - Center-focus white verse highlight (0ms scroll sync + dim inactive verses + Jesus red-letter)
 *  - Multi-chapter / multi-book custom stream + top quick-jump chips
 *  - Camera / gallery interactive Crop OCR search (Tesseract.js Web Worker)
 *  - Real-time Voice search (Web Speech API, Korean + English)
 *  - 6 built-in 66-book Public Domain translations (개역한글, KJV, BSB modern NIV-style, WEB, ASV, BBE)
 *    + side-by-side parallel compare + on-device IndexedDB import for licensed NKRV / NIV JSON
 *  - 4-thread Web Worker pool for zero-jank parallel 66-book search
 *  - Pinch-to-zoom (18..64px), scroll/slide modes, fullscreen, pull-up split notes & bookmarks, AI glossary
 */

import { BibleWorkerPool } from './worker_pool.js';
import {
  listCustomVersions,
  saveCustomVersion,
  parsePersonalBibleJson,
} from './storage_idb.js';
import {
  OcrCropController,
  startVoiceSearch,
} from './ocr_voice.js';

const THEMES = [
  { id: 'paper', cls: 'theme-paper', name: '종이', color: '#FAF7F0' },
  { id: 'sepia', cls: 'theme-sepia', name: '세피아', color: '#F3EAD8' },
  { id: 'white', cls: 'theme-white', name: '화이트', color: '#F1F5F9' },
  { id: 'night', cls: 'theme-night', name: '나이트', color: '#0D1117' },
];

const LINE_MODES = [
  { id: 'optimal', label: '줄·최적', lh: 1.56 },
  { id: 'wide', label: '줄·넓게', lh: 1.78 },
  { id: 'tight', label: '줄·좁게', lh: 1.38 },
];

const BIBLE_GLOSSARY = {
  '유월절': '유월절(Passover)은 이스라엘 백성이 애굽의 종살이에서 해방되던 밤, 어린 양의 피를 문설주에 바른 집을 죽음의 재앙이 넘어간 구원을 기념하는 절기입니다. 신약에서는 예수 그리스도의 십자가 대속을 예표합니다. (출 12장, 고전 5:7)',
  '안식일': '안식일(Sabbath)은 하나님께서 천지를 엿새 동안 창조하시고 일곱째 날에 쉬신 것을 기념하여 거룩히 지키는 날입니다. 예수님께서는 안식일이 사람을 위하여 있는 것임을 선포하셨습니다. (창 2:2-3, 막 2:27-28)',
  '바리새인': '바리새인(Pharisees)은 구약 율법과 장로들의 전통을 엄격히 지키던 유대교 경건파입니다. 형식주의로 책망받기도 했으나 니고데모나 바울처럼 복음을 받아들인 이들도 있었습니다.',
  '세례': '세례(침례)는 죄 씻음과 옛 자아의 죽음, 그리고 그리스도와 연합하여 새 생명으로 다시 태어남을 고백하는 거룩한 예식입니다. (롬 6:3-4)',
  '복음': '복음(Gospel)은 "기쁜 소식"이라는 뜻으로, 예수 그리스도의 십자가 죽으심과 부활을 통해 죄 사함과 영생을 얻는 하나님의 구원 소식을 의미합니다. (롬 1:16)',
  '은혜': '은혜(Grace)는 자격 없는 인간에게 하나님께서 값없이 베푸시는 사랑과 구원의 선물입니다. (엡 2:8)',
  '십자가': '십자가는 로마 제국의 사형 도구였으나, 예수 그리스도께서 인류의 죄를 대신 지고 죽으심으로 하나님 사랑과 구원의 상징이 되었습니다. (고전 1:18)',
  '성령': '성령(Holy Spirit)은 성부·성자와 한 본체이신 삼위일체 하나님으로, 믿는 이 안에 거하시며 진리로 인도하고 위로·능력을 주시는 보혜사입니다. (요 14:26)',
  '할례': '할례는 하나님께서 아브라함과 세우신 언약의 표징(창 17장)이며, 신약에서는 육체의 의식을 넘어 성령으로 행하는 마음의 할례를 강조합니다. (롬 2:29)',
  '갈릴리': '갈릴리(Galilee)는 이스라엘 북부의 비옥한 호수 지역으로, 예수님께서 나사렛에서 자라시고 제자들을 부르며 대부분의 공생애 사역을 펼치신 곳입니다.',
  '아멘': '아멘(Amen)은 히브리어로 "진실로 그러합니다", "그렇게 이루어지기를 원합니다"라는 믿음과 동의의 고백입니다.',
};

const PREFS_KEY = 'groundbible_web_prefs_v46';
const NOTES_KEY = 'groundbible_web_notes_v45';
const BM_KEY = 'groundbible_web_bookmarks_v45';

const prefs = Object.assign({
  fontSize: 36,
  themeIdx: 0,      // 0 = 종이 (기존 안드로이드 앱 기본값 · 정중앙 구절 순백 하이라이트!)
  fontSerif: false, // 고딕
  lineIdx: 0,       // 줄·최적
  bookIdx: 0,
  chapter: 1,
  verse: 1,
  primaryVer: 'ko_krv',
  compareVer: '',   // 기본값: 한글 단독 표시! (사용자가 번역본에서 원할 때만 영어 대조 활성화)
}, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));

let catalog = null;
let booksMeta = [];
let redLetters = {};
const customVersions = new Map();
const bookCache = new Map(); // `${verId}:${bookIdx}` -> string[][]

let activeStream = { mode: 'book', title: '', sub: '', items: [], anchors: [] };
let focusedIdx = 0;
let drawerTestament = 'OT';
let drawerActiveBook = -1;
let chapterDragSelectMode = true;
const pickedChapters = new Set();
let bookmarks = JSON.parse(localStorage.getItem(BM_KEY) || '[]');
let activeVoiceRec = null;

const workerPool = new BibleWorkerPool();

const $ = (id) => document.getElementById(id);
const viewport = $('streamViewport');
const topChipStrip = $('topChipStrip');
const locTitle = $('locTitle');
const locSub = $('locSub');
const progressFill = $('progressFill');
const zoomBadge = $('zoomBadge');
const toastEl = $('toast');
let deferredInstallPrompt = null;

const ocrCrop = new OcrCropController($('ocrCanvas'));

function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2100);
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function getAllVersions() {
  const builtins = catalog ? catalog.versions : [];
  const customs = Array.from(customVersions.values()).map((v) => ({
    id: v.id,
    short: v.short,
    name: v.name,
    desc: v.desc || '내 기기 로컬 저장본',
    license: 'Local',
    verses: v.verses,
    builtin: false,
  }));
  return [...builtins, ...customs];
}

function findVersion(id) {
  return getAllVersions().find((v) => v.id === id) || null;
}

async function loadBookVersion(verId, bookIdx) {
  if (!verId) return null;
  const custom = customVersions.get(verId);
  if (custom) return custom.books[bookIdx] || [];
  const key = `${verId}:${bookIdx}`;
  if (bookCache.has(key)) return bookCache.get(key);
  const pad = String(bookIdx).padStart(2, '0');
  const resp = await fetch(`./data/versions/${verId}/b${pad}.json`);
  if (!resp.ok) return [];
  const data = await resp.json();
  bookCache.set(key, data);
  return data;
}

function isRedLetter(b, c, v) {
  return Boolean(redLetters[`${b}:${c}:${v}`]);
}

function updateVersionPills() {
  const p = findVersion(prefs.primaryVer);
  const c = prefs.compareVer ? findVersion(prefs.compareVer) : null;
  const label = c ? `${p ? p.short : prefs.primaryVer}·${c.short}` : (p ? p.short : prefs.primaryVer);
  $('btnDockVersion').textContent = label;
}

function applyVisualPrefs() {
  const th = THEMES[prefs.themeIdx % THEMES.length];
  document.body.classList.remove('theme-sepia', 'theme-paper', 'theme-white', 'theme-night', 'font-serif');
  document.body.classList.add(th.cls);
  if (prefs.fontSerif) document.body.classList.add('font-serif');

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', th.color);

  const lineSpec = LINE_MODES[prefs.lineIdx % LINE_MODES.length];
  document.documentElement.style.setProperty('--body-size', `${prefs.fontSize}px`);
  document.documentElement.style.setProperty('--body-lh', String(lineSpec.lh));

  $('dockFontVal').textContent = String(Math.round(prefs.fontSize));
  $('btnNextVerse').textContent = '다음 절 ↓';
  $('btnTheme').textContent = th.name;
  $('btnFontFam').textContent = prefs.fontSerif ? '명조' : '고딕';
  $('btnLine').textContent = lineSpec.label;
  $('btnNotes').classList.toggle('active', $('studySplitPane').classList.contains('open'));
  $('btnFullscreen').classList.toggle('active', document.body.classList.contains('fullscreen'));
  updateVersionPills();
}

// --- Stream Builders ---
async function openBookChapter(bookIdx, chNum, targetVerse = 1) {
  const meta = booksMeta[bookIdx];
  const ch = Math.max(1, Math.min(meta.ch, chNum));
  const pVer = findVersion(prefs.primaryVer) || catalog.versions[0];
  const cVer = prefs.compareVer ? findVersion(prefs.compareVer) : null;
  prefs.primaryVer = pVer.id;

  const [pChapters, cChapters] = await Promise.all([
    loadBookVersion(pVer.id, bookIdx),
    cVer ? loadBookVersion(cVer.id, bookIdx) : Promise.resolve(null),
  ]);

  const pVerses = (pChapters && pChapters[ch - 1]) || [];
  const cVerses = (cChapters && cChapters[ch - 1]) || [];
  const totalV = Math.max(pVerses.length, cVerses.length);

  const items = [];
  items.push({
    type: 'banner',
    badge: `${meta.nt ? '신약 27권' : '구약 39권'} · ${pVer.short}${cVer ? ' / ' + cVer.short : ''}`,
    title: `${meta.ko} (${meta.en})`,
    sub: `총 ${meta.ch}장 · ${meta.vs}절`,
  });
  items.push({
    type: 'chapter',
    bookIdx,
    chapter: ch,
    title: `${meta.ko} ${ch}장`,
    count: `${totalV}절`,
  });

  let targetIdx = 2;
  for (let i = 0; i < totalV; i++) {
    const vNum = i + 1;
    if (vNum === targetVerse) targetIdx = items.length;
    items.push({
      type: 'verse',
      bookIdx,
      chapter: ch,
      verse: vNum,
      red: isRedLetter(bookIdx, ch, vNum),
      primaryText: pVerses[i] || '',
      compareText: cVer ? (cVerses[i] || '') : '',
      compareShort: cVer ? cVer.short : '',
    });
  }

  activeStream = {
    mode: 'book',
    bookIdx,
    chapter: ch,
    title: `${meta.ko} ${ch}장`,
    sub: `${pVer.short}${cVer ? ' · ' + cVer.short : ''} · ${meta.ko} (${ch}/${meta.ch}장)`,
    items,
    anchors: [],
  };
  prefs.bookIdx = bookIdx;
  prefs.chapter = ch;
  prefs.verse = targetVerse;
  savePrefs();
  renderStream(targetIdx);
}

function formatRangeLabel(r) {
  const m = booksMeta[r.bookIdx];
  if (!m) return '';
  if (r.startCh === r.endCh) {
    if (r.startVs > 1 || r.endVs > 0) {
      return r.endVs > r.startVs ? `${m.ks} ${r.startCh}:${r.startVs}-${r.endVs}` : `${m.ks} ${r.startCh}:${r.startVs}`;
    }
    return `${m.ks} ${r.startCh}장`;
  }
  return `${m.ks} ${r.startCh}-${r.endCh}장`;
}

async function openCustomRanges(ranges, prefixLabel = '맞춤') {
  const pVer = findVersion(prefs.primaryVer) || catalog.versions[0];
  const cVer = prefs.compareVer ? findVersion(prefs.compareVer) : null;
  const uniqueBooks = [...new Set(ranges.map((r) => r.bookIdx))];

  await Promise.all([
    ...uniqueBooks.map((b) => loadBookVersion(pVer.id, b)),
    ...(cVer ? uniqueBooks.map((b) => loadBookVersion(cVer.id, b)) : []),
  ]);

  const items = [];
  const anchors = [];
  const totalCh = ranges.reduce((acc, r) => acc + (r.endCh - r.startCh + 1), 0);
  items.push({
    type: 'banner',
    badge: `다중 구절 스트림 · ${pVer.short}${cVer ? ' / ' + cVer.short : ''}`,
    title: `${prefixLabel}: ${ranges.map(formatRangeLabel).join(' · ')}`,
    sub: `총 ${totalCh}개 장 · 위 구절 칩을 누르면 바로 이동합니다`,
    isCustom: true,
  });

  for (const r of ranges) {
    const m = booksMeta[r.bookIdx];
    const pData = await loadBookVersion(pVer.id, r.bookIdx);
    const cData = cVer ? await loadBookVersion(cVer.id, r.bookIdx) : null;
    const sCh = Math.max(1, Math.min(m.ch, r.startCh));
    const eCh = Math.max(sCh, Math.min(m.ch, r.endCh));
    const rangeStart = items.length;
    let firstVerseIdx = -1;

    for (let ch = sCh; ch <= eCh; ch++) {
      const pVs = (pData && pData[ch - 1]) || [];
      const cVs = (cData && cData[ch - 1]) || [];
      const sVs = ch === sCh ? Math.max(1, Math.min(pVs.length, r.startVs || 1)) : 1;
      const eVs = (ch === eCh && r.endVs > 0) ? Math.max(sVs, Math.min(pVs.length, r.endVs)) : pVs.length;
      const hdr = (sVs === 1 && eVs === pVs.length) ? `${m.ko} ${ch}장` : `${m.ko} ${ch}:${sVs}-${eVs}`;
      items.push({ type: 'chapter', bookIdx: r.bookIdx, chapter: ch, title: hdr, count: `${eVs - sVs + 1}절` });

      for (let vi = sVs - 1; vi < eVs; vi++) {
        if (firstVerseIdx < 0) firstVerseIdx = items.length;
        items.push({
          type: 'verse',
          bookIdx: r.bookIdx,
          chapter: ch,
          verse: vi + 1,
          red: isRedLetter(r.bookIdx, ch, vi + 1),
          primaryText: pVs[vi] || '',
          compareText: cVer ? (cVs[vi] || '') : '',
          compareShort: cVer ? cVer.short : '',
        });
      }
    }
    if (items.length > rangeStart) {
      anchors.push({ range: r, label: formatRangeLabel(r), startIdx: firstVerseIdx >= 0 ? firstVerseIdx : rangeStart, endIdx: items.length - 1 });
    }
  }

  activeStream = {
    mode: 'custom',
    ranges,
    prefixLabel,
    title: ranges.map(formatRangeLabel).join(' · '),
    sub: `${ranges.length}개 구절 맞춤 스트림 · ${pVer.short}`,
    items,
    anchors,
  };
  renderStream(anchors[0] ? anchors[0].startIdx : 0);
}

// Re-render current view when translation changes
async function reloadCurrentWithVersions() {
  if (activeStream.mode === 'custom' && activeStream.ranges) {
    await openCustomRanges(activeStream.ranges, activeStream.prefixLabel || '맞춤');
  } else {
    await openBookChapter(prefs.bookIdx, prefs.chapter, prefs.verse);
  }
}

function isBookmarked(bookIdx, ch, vs) {
  return bookmarks.some((b) => b.b === bookIdx && b.c === ch && b.v === vs);
}

function renderStream(initialFocusIdx = 0) {
  viewport.innerHTML = '';

  topChipStrip.innerHTML = '';
  if (activeStream.anchors.length >= 2) {
    topChipStrip.classList.add('show');
    activeStream.anchors.forEach((anc, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jump-chip' + (i === 0 ? ' active' : '');
      btn.textContent = anc.label;
      btn.addEventListener('click', () => jumpToItem(anc.startIdx, true));
      topChipStrip.appendChild(btn);
    });
  } else {
    topChipStrip.classList.remove('show');
  }

  const inner = document.createElement('div');
  inner.className = 'stream-inner';

  activeStream.items.forEach((item, idx) => {
    if (item.type === 'banner') {
      const div = document.createElement('div');
      div.className = 'stream-banner';
      div.dataset.idx = String(idx);
      div.innerHTML = `<div class="banner-badge">${escHtml(item.badge)}</div>`;
      if (item.isCustom && activeStream.anchors.length > 0) {
        const wrap = document.createElement('div');
        wrap.className = 'banner-chips';
        activeStream.anchors.forEach((anc) => {
          const c = document.createElement('button');
          c.type = 'button';
          c.className = 'banner-chip';
          c.textContent = anc.label;
          c.addEventListener('click', (e) => { e.stopPropagation(); jumpToItem(anc.startIdx, true); });
          wrap.appendChild(c);
        });
        div.appendChild(wrap);
      } else {
        const t = document.createElement('div');
        t.className = 'banner-title';
        t.textContent = item.title;
        div.appendChild(t);
      }
      const s = document.createElement('div');
      s.className = 'banner-sub';
      s.textContent = item.sub;
      div.appendChild(s);
      inner.appendChild(div);
    } else if (item.type === 'chapter') {
      const hdr = document.createElement('div');
      hdr.className = 'chapter-hdr';
      hdr.dataset.idx = String(idx);
      hdr.innerHTML = `<h2>${escHtml(item.title)}</h2><span>${escHtml(item.count)}</span>`;
      inner.appendChild(hdr);
    } else if (item.type === 'verse') {
      const m = booksMeta[item.bookIdx];
      const card = document.createElement('article');
      card.className = 'verse-card';
      card.dataset.idx = String(idx);
      const bm = isBookmarked(item.bookIdx, item.chapter, item.verse);

      const metaRow = document.createElement('div');
      metaRow.className = 'verse-meta';
      metaRow.innerHTML = `
        <span class="verse-ref">${m.ks} ${item.chapter}:${item.verse}</span>
        ${item.red ? '<span class="jesus-pill">예수님 말씀</span>' : ''}
        <div class="verse-actions">
          <button type="button" class="v-act ${bm ? 'bookmarked' : ''}" data-act="bm">${bm ? '★' : '☆'}</button>
          <button type="button" class="v-act" data-act="copy">복사</button>
        </div>
      `;
      card.appendChild(metaRow);

      const body = document.createElement('div');
      body.className = 'verse-body' + (item.red ? ' speech' : '');
      body.textContent = item.primaryText;
      card.appendChild(body);

      if (item.compareText) {
        const cmp = document.createElement('div');
        cmp.className = 'verse-compare';
        cmp.innerHTML = `<span class="verse-compare-tag">${escHtml(item.compareShort)}</span>${escHtml(item.compareText)}`;
        card.appendChild(cmp);
      }

      card.addEventListener('click', (e) => {
        const actBtn = e.target.closest('[data-act]');
        if (actBtn) {
          e.stopPropagation();
          if (actBtn.dataset.act === 'bm') toggleBookmark(item, actBtn);
          else if (actBtn.dataset.act === 'copy') copyVerse(item);
          return;
        }
        if (idx === focusedIdx) {
          if (document.body.classList.contains('fullscreen')) {
            setFullscreenMode(false);
          } else {
            document.body.classList.toggle('chrome-hidden');
          }
        } else {
          jumpToItem(idx, true);
        }
      });
      inner.appendChild(card);
    }
  });

  if (activeStream.mode === 'book') {
    const footer = document.createElement('div');
    footer.className = 'chapter-nav-footer';
    const btnPrev = document.createElement('button');
    btnPrev.type = 'button';
    btnPrev.textContent = '← 이전 장';
    btnPrev.addEventListener('click', () => stepChapter(-1));
    const btnNext = document.createElement('button');
    btnNext.type = 'button';
    btnNext.textContent = '다음 장 →';
    btnNext.addEventListener('click', () => stepChapter(+1));
    footer.appendChild(btnPrev);
    footer.appendChild(btnNext);
    inner.appendChild(footer);
  }

  viewport.appendChild(inner);
  setFocusIndex(Math.max(0, Math.min(activeStream.items.length - 1, initialFocusIdx)));
  requestAnimationFrame(() => jumpToItem(focusedIdx, false));
}

async function stepChapter(delta) {
  if (activeStream.mode !== 'book') return;
  let b = activeStream.bookIdx;
  let c = activeStream.chapter + delta;
  if (c < 1) {
    if (b > 0) { b--; c = booksMeta[b].ch; } else return;
  } else if (c > booksMeta[b].ch) {
    if (b < 65) { b++; c = 1; } else return;
  }
  await openBookChapter(b, c, 1);
}

function setFocusIndex(idx) {
  if (idx < 0 || idx >= activeStream.items.length) return;
  const prev = viewport.querySelector('.verse-card.focused');
  if (prev) prev.classList.remove('focused');
  focusedIdx = idx;
  const cur = viewport.querySelector(`.verse-card[data-idx="${idx}"]`);
  if (cur) cur.classList.add('focused');

  const pVer = findVersion(prefs.primaryVer);
  const cVer = prefs.compareVer ? findVersion(prefs.compareVer) : null;
  const verLabel = cVer ? `${pVer ? pVer.short : ''} · ${cVer.short}` : (pVer ? pVer.short : '');

  const item = activeStream.items[idx];
  if (item && item.type === 'verse') {
    const m = booksMeta[item.bookIdx];
    locTitle.textContent = `${m.ko} ${item.chapter}:${item.verse} ▾`;
    locSub.textContent = activeStream.mode === 'custom' ? activeStream.title : `${verLabel} · ${m.en} ${item.chapter}`;
    if (activeStream.mode === 'book') {
      prefs.bookIdx = item.bookIdx; prefs.chapter = item.chapter; prefs.verse = item.verse;
      savePrefs();
    }
  } else {
    locTitle.textContent = `${activeStream.title} ▾`;
    locSub.textContent = activeStream.sub;
  }

  const pct = Math.max(2, Math.min(100, ((idx + 1) / Math.max(1, activeStream.items.length)) * 100));
  progressFill.style.width = `${pct.toFixed(1)}%`;

  if (activeStream.anchors.length >= 2) {
    let aIdx = 0;
    for (let i = 0; i < activeStream.anchors.length; i++) {
      const a = activeStream.anchors[i];
      if (idx >= a.startIdx && idx <= a.endIdx) { aIdx = i; break; }
      if (idx >= a.startIdx) aIdx = i;
    }
    topChipStrip.querySelectorAll('.jump-chip').forEach((el, i) => {
      el.classList.toggle('active', i === aIdx);
      if (i === aIdx) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
  }
}

function jumpToItem(idx, smooth = true) {
  const safe = Math.max(0, Math.min(activeStream.items.length - 1, idx));
  setFocusIndex(safe);
  const el = viewport.querySelector(`[data-idx="${safe}"]`);
  if (!el) return;
  el.scrollIntoView({
    behavior: smooth ? 'smooth' : 'auto',
    block: 'center',
    inline: 'nearest',
  });
}

// 120Hz Center-Focus White Verse Highlight Sync while Scrolling
let scrollRaf = 0;
viewport.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const vRect = viewport.getBoundingClientRect();
    const targetCenter = vRect.top + vRect.height * 0.38;
    let bestIdx = focusedIdx;
    let bestDist = Infinity;
    const cards = viewport.querySelectorAll('.verse-card');
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      const center = r.top + r.height * 0.5;
      const d = Math.abs(center - targetCenter);
      if (d < bestDist) { bestDist = d; bestIdx = Number(c.dataset.idx); }
    }
    if (bestIdx !== focusedIdx) setFocusIndex(bestIdx);
  });
}, { passive: true });

// Block browser page-zoom, and use two-finger pinch strictly for crisp font-size adjustment (18..64px)!
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gestureend', (e) => e.preventDefault(), { passive: false });
window.addEventListener('wheel', (e) => {
  if (e.ctrlKey) {
    e.preventDefault();
    const step = e.deltaY < 0 ? 2 : -2;
    prefs.fontSize = Math.max(18, Math.min(64, prefs.fontSize + step));
    applyVisualPrefs();
    savePrefs();
  }
}, { passive: false });

let pinchStartDist = 0;
let pinchStartSize = 36;
let zoomBadgeTimer = null;

viewport.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) {
    pinchStartDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    pinchStartSize = prefs.fontSize;
  }
}, { passive: true });

viewport.addEventListener('touchmove', (e) => {
  if (e.touches.length === 2) {
    e.preventDefault(); // Prevent browser page zoom; resize Bible typography cleanly instead!
    if (pinchStartDist > 10) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const scale = dist / pinchStartDist;
      const next = Math.max(18, Math.min(64, Math.round(pinchStartSize * scale)));
      if (next !== prefs.fontSize) {
        prefs.fontSize = next;
        applyVisualPrefs();
        if (zoomBadge) {
          zoomBadge.textContent = String(next);
          zoomBadge.style.display = 'block';
          clearTimeout(zoomBadgeTimer);
          zoomBadgeTimer = setTimeout(() => { zoomBadge.style.display = 'none'; savePrefs(); }, 650);
        }
      }
    }
  }
}, { passive: false });

viewport.addEventListener('touchend', (e) => {
  if (e.touches.length < 2 && pinchStartDist > 0) {
    pinchStartDist = 0;
    savePrefs();
  }
}, { passive: true });

// Copy & Bookmarks & Split Notes
function copyVerse(item) {
  const m = booksMeta[item.bookIdx];
  const txt = `[${m.ko} ${item.chapter}:${item.verse}] ${item.primaryText}` + (item.compareText ? `\n(${item.compareShort}) ${item.compareText}` : '');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => showToast(`복사됨: ${m.ks} ${item.chapter}:${item.verse}`));
  } else {
    showToast(txt);
  }
}

function toggleBookmark(item, btnEl) {
  const idx = bookmarks.findIndex((b) => b.b === item.bookIdx && b.c === item.chapter && b.v === item.verse);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
    if (btnEl) { btnEl.textContent = '☆'; btnEl.classList.remove('bookmarked'); }
    showToast('책갈피 해제됨');
  } else {
    const m = booksMeta[item.bookIdx];
    bookmarks.unshift({ b: item.bookIdx, c: item.chapter, v: item.verse, ref: `${m.ko} ${item.chapter}:${item.verse}`, text: item.primaryText });
    if (btnEl) { btnEl.textContent = '★'; btnEl.classList.add('bookmarked'); }
    showToast('책갈피 저장됨');
  }
  try { localStorage.setItem(BM_KEY, JSON.stringify(bookmarks)); } catch (_) {}
  renderBookmarksList();
}

function renderBookmarksList() {
  const list = $('bookmarksList');
  if (bookmarks.length === 0) {
    list.innerHTML = '<div style="padding:20px;color:var(--muted);text-align:center;font-size:13px;">저장된 책갈피가 없습니다.<br>구절의 ☆ 버튼을 눌러 저장해 보세요.</div>';
    return;
  }
  list.innerHTML = '';
  bookmarks.forEach((bm) => {
    const div = document.createElement('div');
    div.className = 'bm-item';
    div.innerHTML = `<div class="bm-head"><span>★ ${escHtml(bm.ref)}</span><span>이동 →</span></div><div class="bm-txt">${escHtml(bm.text)}</div>`;
    div.addEventListener('click', () => openBookChapter(bm.b, bm.c, bm.v));
    list.appendChild(div);
  });
}

// --- Smart Multi-Passage Parser + 4-Thread Web Worker Parallel Keyword Search ---
function parsePassageRanges(raw) {
  const aliasMap = new Map();
  booksMeta.forEach((m) => {
    aliasMap.set(m.ko, m.i);
    aliasMap.set(m.ks, m.i);
    aliasMap.set(m.en.toLowerCase(), m.i);
    aliasMap.set(m.es.toLowerCase(), m.i);
  });
  const keys = [...aliasMap.keys()].sort((a, b) => b.length - a.length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pat = new RegExp(`(${keys.map(esc).join('|')})\\s*(\\d+)(?:\\s*[:장편]\\s*(\\d+))?(?:\\s*[-~부터]\\s*(\\d+))?`, 'gi');
  const out = [];
  let match;
  while ((match = pat.exec(raw)) !== null) {
    const bKey = match[1];
    const bIdx = aliasMap.get(bKey) ?? aliasMap.get(bKey.toLowerCase());
    if (bIdx === undefined) continue;
    const n1 = parseInt(match[2], 10);
    const n2 = match[3] ? parseInt(match[3], 10) : 0;
    const n3 = match[4] ? parseInt(match[4], 10) : 0;
    const fullSeg = match[0];
    if (fullSeg.includes(':')) {
      out.push({ bookIdx: bIdx, startCh: n1, endCh: n1, startVs: n2 || 1, endVs: n3 || n2 || 1 });
    } else if (n3 > 0) {
      out.push({ bookIdx: bIdx, startCh: n1, endCh: Math.max(n1, n3), startVs: 1, endVs: 0 });
    } else {
      out.push({ bookIdx: bIdx, startCh: n1, endCh: n1, startVs: 1, endVs: 0 });
    }
  }
  return out;
}

async function runSearchQuery(raw) {
  const q = (raw || '').trim();
  if (!q) return;
  const ranges = parsePassageRanges(q);
  if (ranges.length > 0) {
    closeAllModals();
    await openCustomRanges(ranges, '검색');
    showToast(`${ranges.length}개 구절을 불러왔습니다.`);
    return;
  }

  // Multi-Thread Web Worker Parallel 66-Book Full-Text Search
  const pVer = findVersion(prefs.primaryVer) || catalog.versions[0];
  const isCustom = customVersions.has(pVer.id);
  const statEl = $('workerStat');
  statEl.style.display = 'block';
  statEl.textContent = `66권 전체 검색 중 (${pVer.short})...`;

  const res = await workerPool.searchAll(pVer.id, q, isCustom, 90);
  statEl.textContent = `${res.scannedVerses.toLocaleString()}절 검색 완료 · ${res.elapsedMs}ms · ${res.totalFound}건`;

  if (!res.hits.length) {
    showToast(`"${q}" 검색 결과가 없습니다.`);
    return;
  }

  const cVer = prefs.compareVer ? findVersion(prefs.compareVer) : null;
  const hitItems = [];
  for (const h of res.hits) {
    let cmpTxt = '';
    if (cVer) {
      const cChs = await loadBookVersion(cVer.id, h.b);
      cmpTxt = (cChs && cChs[h.c - 1] && cChs[h.c - 1][h.v - 1]) || '';
    }
    hitItems.push({
      type: 'verse',
      bookIdx: h.b,
      chapter: h.c,
      verse: h.v,
      red: isRedLetter(h.b, h.c, h.v),
      primaryText: h.text,
      compareText: cmpTxt,
      compareShort: cVer ? cVer.short : '',
    });
  }

  closeAllModals();
  activeStream = {
    mode: 'search',
    title: `검색: "${q}"`,
    sub: `${res.threads}스레드 · ${res.elapsedMs}ms · ${hitItems.length}건 (${pVer.short})`,
    items: [
      {
        type: 'banner',
        badge: `멀티스레드 검색 (${res.threads}스레드 · ${res.elapsedMs}ms)`,
        title: `"${q}" 검색 결과`,
        sub: `${pVer.short} 66권 전체 ${res.scannedVerses.toLocaleString()}절 중 ${hitItems.length}개 구절을 찾았습니다.`,
      },
      ...hitItems,
    ],
    anchors: [],
  };
  renderStream(1);
}

// --- Voice Search Controller ---
function triggerVoiceSearch(triggerBtn) {
  if (activeVoiceRec) {
    try { activeVoiceRec.stop(); } catch (_) {}
    activeVoiceRec = null;
    $('btnTopVoice').classList.remove('listening');
    $('btnTopVoice').textContent = '음성';
    return;
  }
  $('btnTopVoice').classList.add('listening');
  $('btnTopVoice').textContent = '듣는 중';
  showToast('구절이나 단어를 말씀해 주세요 (예: 요한복음 3장 16절)');

  activeVoiceRec = startVoiceSearch({
    lang: 'ko-KR',
    onInterim: (txt) => {
      $('searchInput').value = txt;
      showToast(`인식 중: ${txt}`);
    },
    onResult: (txt) => {
      $('searchInput').value = txt;
      showToast(`음성 인식됨: ${txt}`);
      runSearchQuery(txt);
    },
    onError: (msg) => {
      showToast(msg);
    },
    onEnd: () => {
      activeVoiceRec = null;
      $('btnTopVoice').classList.remove('listening');
      $('btnTopVoice').textContent = '음성';
    },
  });
}

// --- Version & Parallel Compare Sheet ---
function renderVersionModal() {
  const versions = getAllVersions();
  const pList = $('primaryVerList');
  const cList = $('compareVerList');
  pList.innerHTML = '';
  cList.innerHTML = '';

  versions.forEach((v) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ver-card' + (v.id === prefs.primaryVer ? ' active' : '');
    card.innerHTML = `
      <div><div class="ver-title">${escHtml(v.name)}</div><div class="ver-sub">${escHtml(v.desc)} · ${v.verses.toLocaleString()}절</div></div>
      <span class="ver-badge">${v.id === prefs.primaryVer ? '사용 중' : v.license}</span>
    `;
    card.addEventListener('click', async () => {
      prefs.primaryVer = v.id;
      if (prefs.compareVer === v.id) prefs.compareVer = '';
      savePrefs();
      applyVisualPrefs();
      renderVersionModal();
      await reloadCurrentWithVersions();
      showToast(`주 번역본: ${v.short}`);
    });
    pList.appendChild(card);
  });

  const offCard = document.createElement('button');
  offCard.type = 'button';
  offCard.className = 'ver-card' + (!prefs.compareVer ? ' active' : '');
  offCard.innerHTML = `
    <div><div class="ver-title">대조 끄기 (단일 번역본 읽기)</div><div class="ver-sub">주 번역본만 집중해서 표시합니다</div></div>
    <span class="ver-badge">${!prefs.compareVer ? '사용 중' : ''}</span>
  `;
  offCard.addEventListener('click', async () => {
    prefs.compareVer = '';
    savePrefs();
    applyVisualPrefs();
    renderVersionModal();
    await reloadCurrentWithVersions();
  });
  cList.appendChild(offCard);

  versions.forEach((v) => {
    if (v.id === prefs.primaryVer) return;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ver-card' + (v.id === prefs.compareVer ? ' active' : '');
    card.innerHTML = `
      <div><div class="ver-title">${escHtml(v.name)}</div><div class="ver-sub">${escHtml(v.desc)}</div></div>
      <span class="ver-badge">${v.id === prefs.compareVer ? '대조 중' : '선택'}</span>
    `;
    card.addEventListener('click', async () => {
      prefs.compareVer = v.id;
      savePrefs();
      applyVisualPrefs();
      renderVersionModal();
      await reloadCurrentWithVersions();
      showToast(`병렬 대조: ${v.short}`);
    });
    cList.appendChild(card);
  });
}

async function handleImportFile(file) {
  if (!file) return;
  $('impStatus').textContent = '파일 분석 및 66권 인덱싱 중...';
  try {
    const text = await file.text();
    const { books, verses } = parsePersonalBibleJson(text, booksMeta);
    const shortName = $('impShort').value.trim() || file.name.replace(/\.(json|txt)$/i, '').slice(0, 10);
    const fullName = $('impName').value.trim() || `${shortName} (로컬 가져오기)`;
    const id = 'local_' + Date.now();
    const record = { id, short: shortName, name: fullName, desc: '내 기기 IndexedDB 로컬 저장본', verses, books };
    await saveCustomVersion(record);
    customVersions.set(id, record);
    await workerPool.syncCustomVersion(id, books);
    prefs.primaryVer = id;
    savePrefs();
    $('impStatus').textContent = `${fullName} (${verses.toLocaleString()}절) 저장 완료`;
    $('impShort').value = '';
    $('impName').value = '';
    applyVisualPrefs();
    renderVersionModal();
    await reloadCurrentWithVersions();
    showToast(`${shortName} 번역본이 추가되었습니다.`);
  } catch (err) {
    $('impStatus').textContent = `가져오기 실패: ${err.message || err}`;
  }
}

// --- 66 Books Drawer & Multi-Chapter Picker ---
function renderDrawerBooks() {
  const grid = $('bookGrid');
  grid.innerHTML = '';
  const list = booksMeta.filter((m) => (drawerTestament === 'OT' ? !m.nt : m.nt));
  list.forEach((m) => {
    let pickedCnt = 0;
    pickedChapters.forEach((k) => { if (k.startsWith(`${m.i}:`)) pickedCnt++; });
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'book-cell' + (pickedCnt > 0 ? ' picked' : '');
    btn.innerHTML = `<strong>${m.ko}</strong><small>${pickedCnt > 0 ? `${pickedCnt}장 선택됨` : `${m.ch}장`}</small>`;
    btn.addEventListener('click', () => openDrawerChapters(m.i));
    grid.appendChild(btn);
  });
  updateStickyPickBar();
}

function openDrawerChapters(bookIdx) {
  drawerActiveBook = bookIdx;
  const m = booksMeta[bookIdx];
  $('bookView').style.display = 'none';
  $('chapterView').style.display = 'block';
  $('chViewTitle').textContent = `${m.ko} (${m.ch}장)`;
  const grid = $('chapterGrid');
  grid.innerHTML = '';
  grid.classList.toggle('drag-enabled', chapterDragSelectMode);
  $('btnDragModeToggle').textContent = chapterDragSelectMode ? '드래그 선택' : '1탭 바로열기';
  $('btnDragModeToggle').classList.toggle('active-pill', chapterDragSelectMode);
  $('chDragHint').textContent = chapterDragSelectMode
    ? '장 번호 위에서 손가락을 쭉 드래그하면 여러 장을 한 번에 빠르게 선택할 수 있습니다.'
    : '원하는 장을 한 번 탭하면 바로 해당 장으로 이동합니다.';

  const cellEls = [];
  for (let ch = 1; ch <= m.ch; ch++) {
    const key = `${bookIdx}:${ch}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-cell' + (pickedChapters.has(key) ? ' picked' : '');
    btn.textContent = String(ch);
    btn.dataset.ch = String(ch);
    if (!chapterDragSelectMode) {
      btn.addEventListener('click', () => {
        pickedChapters.clear();
        closeAllModals();
        openBookChapter(bookIdx, ch, 1);
      });
    }
    grid.appendChild(btn);
    cellEls.push(btn);
  }

  // Exact Touch-Drag Multi-Chapter Range Picker (ported from native Android MainActivity.kt)
  if (chapterDragSelectMode) {
    let dragAnchor = -1;
    let dragLast = -1;
    let dragTargetPicked = true;
    let preDragSet = new Set();
    const scrollBox = $('drawerScroll');

    const findChAt = (clientX, clientY) => {
      const el = document.elementFromPoint(clientX, clientY);
      const cell = el && el.closest ? el.closest('.ch-cell') : null;
      if (cell && cell.dataset.ch) return Number(cell.dataset.ch);
      // Fallback to nearest cell when finger is on grid gap
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < cellEls.length; i++) {
        const r = cellEls[i].getBoundingClientRect();
        const cx = (r.left + r.right) * 0.5;
        const cy = (r.top + r.bottom) * 0.5;
        const d = (clientX - cx) * (clientX - cx) + (clientY - cy) * (clientY - cy);
        if (d < bestD) { bestD = d; best = i + 1; }
      }
      return best;
    };

    const applyDragRange = (curCh) => {
      if (dragAnchor <= 0 || curCh <= 0 || curCh === dragLast) return;
      dragLast = curCh;
      const lo = Math.min(dragAnchor, curCh);
      const hi = Math.max(dragAnchor, curCh);
      for (let c = 1; c <= m.ch; c++) {
        const key = `${bookIdx}:${c}`;
        const shouldPick = (c >= lo && c <= hi) ? dragTargetPicked : preDragSet.has(key);
        if (shouldPick) pickedChapters.add(key);
        else pickedChapters.delete(key);
        cellEls[c - 1].classList.toggle('picked', shouldPick);
      }
      updateStickyPickBar();
      if (navigator.vibrate) { try { navigator.vibrate(6); } catch (_) {} }
    };

    const onDown = (clientX, clientY) => {
      const hit = findChAt(clientX, clientY);
      if (hit <= 0) return;
      dragAnchor = hit;
      dragLast = -1;
      preDragSet = new Set(pickedChapters);
      dragTargetPicked = !pickedChapters.has(`${bookIdx}:${hit}`);
      applyDragRange(hit);
    };

    const onMove = (clientX, clientY) => {
      if (dragAnchor <= 0) return;
      // Gentle edge auto-scroll when dragging near top/bottom of drawer scroll area
      const sr = scrollBox.getBoundingClientRect();
      if (clientY < sr.top + 42) scrollBox.scrollTop -= 14;
      else if (clientY > sr.bottom - 42) scrollBox.scrollTop += 14;
      const hit = findChAt(clientX, clientY);
      if (hit > 0) applyDragRange(hit);
    };

    const onUp = () => { dragAnchor = -1; dragLast = -1; };

    grid.onpointerdown = (e) => {
      e.preventDefault();
      if (grid.setPointerCapture) { try { grid.setPointerCapture(e.pointerId); } catch (_) {} }
      onDown(e.clientX, e.clientY);
    };
    grid.onpointermove = (e) => {
      if (dragAnchor <= 0) return;
      e.preventDefault();
      onMove(e.clientX, e.clientY);
    };
    grid.onpointerup = onUp;
    grid.onpointercancel = onUp;
  } else {
    grid.onpointerdown = null;
    grid.onpointermove = null;
    grid.onpointerup = null;
    grid.onpointercancel = null;
  }
  updateStickyPickBar();
}

function buildPickedRanges() {
  const byBook = new Map();
  pickedChapters.forEach((k) => {
    const [b, c] = k.split(':').map(Number);
    if (!byBook.has(b)) byBook.set(b, []);
    byBook.get(b).push(c);
  });
  const ranges = [];
  [...byBook.keys()].sort((a, b) => a - b).forEach((b) => {
    const chs = byBook.get(b).sort((x, y) => x - y);
    let s = chs[0], p = chs[0];
    for (let i = 1; i < chs.length; i++) {
      if (chs[i] === p + 1) p = chs[i];
      else { ranges.push({ bookIdx: b, startCh: s, endCh: p, startVs: 1, endVs: 0 }); s = p = chs[i]; }
    }
    ranges.push({ bookIdx: b, startCh: s, endCh: p, startVs: 1, endVs: 0 });
  });
  return ranges;
}

function updateStickyPickBar() {
  const bar = $('stickyPickBar');
  if (pickedChapters.size === 0) { bar.classList.remove('show'); return; }
  bar.classList.add('show');
  const ranges = buildPickedRanges();
  $('pickSummaryText').textContent = `선택됨 (${pickedChapters.size}장): ${ranges.map(formatRangeLabel).join(' · ')}`;
  $('btnPickGo').textContent = pickedChapters.size === 1 ? '바로읽기' : `${pickedChapters.size}장 이어읽기`;
}

// --- Bible AI Q&A ---
async function answerBibleQuestion(qRaw) {
  const q = (qRaw || '').trim();
  if (!q) return;
  const out = $('aiAnswer');
  for (const [term, desc] of Object.entries(BIBLE_GLOSSARY)) {
    if (q.includes(term)) {
      out.textContent = `${term}\n\n${desc}`;
      return;
    }
  }
  out.textContent = '말씀과 백과에서 답을 찾는 중...';
  const kw = q.replace(/(이|가|은|는|이란|란|뭐야|무엇|인가요|설명해줘|\?)/g, '').trim() || q;
  try {
    const resp = await fetch(`https://ko.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(kw)}`);
    if (resp.ok) {
      const j = await resp.json();
      if (j.extract) {
        out.textContent = `${j.title}\n\n${j.extract}`;
        return;
      }
    }
  } catch (_) {}
  out.textContent = `"${kw}"에 대한 설명을 찾지 못했습니다. 핵심 성경 단어(예: 유월절, 안식일, 바리새인, 은혜, 성령, 갈릴리)로 물어보세요.`;
}

function setFullscreenMode(enable) {
  document.body.classList.toggle('fullscreen', enable);
  document.body.classList.remove('chrome-hidden');
  applyVisualPrefs();
  if (enable) {
    const docEl = document.documentElement;
    if (!document.fullscreenElement && docEl.requestFullscreen) {
      docEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
    showToast('전체화면 모드 · 가운데를 탭하면 종료됩니다');
  } else {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('fullscreen')) {
    document.body.classList.remove('fullscreen');
    applyVisualPrefs();
  }
});

function openModal(id) {
  closeAllModals();
  $(id).classList.add('open');
}
function closeAllModals() {
  document.querySelectorAll('.modal-scrim.open').forEach((m) => m.classList.remove('open'));
}

function wireUi() {
  document.querySelectorAll('.modal-scrim').forEach((scrim) => {
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeAllModals(); });
  });
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.remove('open'));
  });

  // Top Bar (Identical to Native Android GroundBible: Search · Voice · Photo)
  const openBookDrawer = (focusSearch = false) => {
    $('bookView').style.display = 'block';
    $('chapterView').style.display = 'none';
    renderDrawerBooks();
    openModal('drawerModal');
    if (focusSearch) setTimeout(() => $('searchInput').focus(), 100);
  };
  $('locBtn').addEventListener('click', () => openBookDrawer(false));
  $('btnDockVersion').addEventListener('click', () => { renderVersionModal(); openModal('versionModal'); });
  $('btnTopVoice').addEventListener('click', () => triggerVoiceSearch($('btnTopVoice')));
  $('btnTopOcr').addEventListener('click', () => openModal('ocrModal'));
  $('btnTopSearch').addEventListener('click', () => openBookDrawer(true));

  // Standalone Home Screen '웹앱' Shortcut Installer & Samsung->Chrome 1-Tap Switcher
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isRealChrome = /Chrome\/\d+/i.test(ua) && !/SamsungBrowser|KAKAOTALK|NAVER|Line|FBAN|FBAV|Instagram|EdgA|Whale|OPR|wv\)/i.test(ua);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: fullscreen)').matches
    || window.navigator.standalone === true;

  // Show install bar ONLY when actionable:
  // 1) Non-Chrome Android browser -> 1-tap 'Chrome으로 열기'
  // 2) Chrome when real native beforeinstallprompt is ready -> 1-tap '앱 바로 설치' (NEVER a dead button!)
  if (!isStandalone && !sessionStorage.getItem('gb_hide_install_bar')) {
    if (isAndroid && !isRealChrome) {
      $('installBarText').textContent = 'Chrome으로 열면 주소창 없는 진짜 앱으로 설치됩니다.';
      $('btnInstallApp').textContent = 'Chrome으로 열기';
      $('installBar').classList.add('show');
    } else if (/iPad|iPhone|iPod/.test(ua)) {
      $('installBarText').textContent = "하단 공유 버튼 → '홈 화면에 추가'로 groundbible_webapp을 설치하세요.";
      $('btnInstallApp').style.display = 'none';
      $('installBar').classList.add('show');
    }
  }
  const syncInstallPrompt = () => {
    if (window.__gsInstallPrompt) {
      deferredInstallPrompt = window.__gsInstallPrompt;
      if (!isStandalone) {
        $('installBarText').textContent = "바탕화면에 'groundbible_webapp'을 바로 설치해 앱처럼 쓰세요.";
        $('btnInstallApp').style.display = '';
        $('btnInstallApp').textContent = '앱 바로 설치';
        $('installBar').classList.add('show');
      }
    }
  };
  syncInstallPrompt();
  window.addEventListener('gs-bip-ready', syncInstallPrompt);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__gsInstallPrompt = e;
    syncInstallPrompt();
  });
  window.addEventListener('appinstalled', () => {
    window.__gsInstallPrompt = null;
    deferredInstallPrompt = null;
    $('installBar').classList.remove('show');
    showToast("바탕화면에 'groundbible_webapp'이 설치되었습니다.");
  });
  $('btnInstallApp').addEventListener('click', async () => {
    if (isAndroid && !isRealChrome) {
      const target = 'https://hoyongna.github.io/groundbible-web/';
      window.location.href = 'intent://hoyongna.github.io/groundbible-web/#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(target) + ';end';
      return;
    }
    const promptEvt = deferredInstallPrompt || window.__gsInstallPrompt;
    if (promptEvt) {
      promptEvt.prompt();
      const choice = await promptEvt.userChoice;
      window.__gsInstallPrompt = null;
      deferredInstallPrompt = null;
      if (choice && choice.outcome === 'accepted') {
        $('installBar').classList.remove('show');
      }
    }
  });
  $('btnDismissInstall').addEventListener('click', () => {
    sessionStorage.setItem('gb_hide_install_bar', '1');
    $('installBar').classList.remove('show');
  });

  // OCR Crop Events
  const onOcrFile = async (file) => {
    if (!file) return;
    try {
      await ocrCrop.loadFile(file);
      $('ocrCanvasWrap').style.display = 'flex';
      $('btnRunOcr').style.display = 'block';
      $('ocrStatus').textContent = '파란 사각형을 드래그해 구절 영역을 맞춘 뒤 아래 인식 버튼을 누르세요.';
    } catch (e) {
      $('ocrStatus').textContent = e.message || String(e);
    }
  };
  $('ocrCameraInput').addEventListener('change', (e) => onOcrFile(e.target.files[0]));
  $('ocrGalleryInput').addEventListener('change', (e) => onOcrFile(e.target.files[0]));
  $('btnRunOcr').addEventListener('click', async () => {
    $('btnRunOcr').disabled = true;
    try {
      const txt = await ocrCrop.recognizeCrop((msg) => { $('ocrStatus').textContent = msg; });
      $('ocrResultInput').value = txt;
      const parsed = parsePassageRanges(txt);
      if (parsed.length > 0) {
        $('ocrStatus').textContent = `인식 완료! ${parsed.length}개 성경 구절이 감지되었습니다. 바로 열기를 누르세요.`;
      } else {
        $('ocrStatus').textContent = txt ? '텍스트 인식 완료! 필요하면 수정 후 바로 열기를 누르세요.' : '텍스트가 인식되지 않았습니다. 영역을 다시 조절해 보세요.';
      }
    } catch (err) {
      $('ocrStatus').textContent = `인식 오류: ${err.message || err}`;
    } finally {
      $('btnRunOcr').disabled = false;
    }
  });
  $('btnOcrGo').addEventListener('click', () => runSearchQuery($('ocrResultInput').value));

  // Corner FABs
  $('btnNextVerse').addEventListener('click', () => {
    let next = focusedIdx + 1;
    while (next < activeStream.items.length && activeStream.items[next].type !== 'verse') next++;
    if (next < activeStream.items.length) jumpToItem(next, true);
    else if (activeStream.mode === 'book') stepChapter(+1);
  });
  $('btnAiAsk').addEventListener('click', () => {
    const chips = $('aiQuickChips');
    chips.innerHTML = '';
    ['유월절', '안식일', '바리새인', '복음', '은혜', '성령'].forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'banner-chip';
      b.style.fontSize = '12.5px';
      b.style.padding = '5px 10px';
      b.textContent = t;
      b.addEventListener('click', () => { $('aiInput').value = t; answerBibleQuestion(t); });
      chips.appendChild(b);
    });
    openModal('aiModal');
  });
  $('btnAiSend').addEventListener('click', () => answerBibleQuestion($('aiInput').value));
  $('aiInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') answerBibleQuestion($('aiInput').value); });

  // Bottom Dock
  $('btnFontDec').addEventListener('click', () => { prefs.fontSize = Math.max(18, prefs.fontSize - 2); applyVisualPrefs(); savePrefs(); });
  $('btnFontInc').addEventListener('click', () => { prefs.fontSize = Math.min(64, prefs.fontSize + 2); applyVisualPrefs(); savePrefs(); });
  $('btnNotes').addEventListener('click', () => { $('studySplitPane').classList.toggle('open'); applyVisualPrefs(); });
  $('btnFullscreen').addEventListener('click', () => setFullscreenMode(!document.body.classList.contains('fullscreen')));
  $('exitFullBtn').addEventListener('click', () => setFullscreenMode(false));
  $('btnTheme').addEventListener('click', () => { prefs.themeIdx = (prefs.themeIdx + 1) % THEMES.length; applyVisualPrefs(); savePrefs(); });
  $('btnFontFam').addEventListener('click', () => { prefs.fontSerif = !prefs.fontSerif; applyVisualPrefs(); savePrefs(); });
  $('btnLine').addEventListener('click', () => { prefs.lineIdx = (prefs.lineIdx + 1) % LINE_MODES.length; applyVisualPrefs(); savePrefs(); });

  // Version Importer
  $('impFile').addEventListener('change', (e) => handleImportFile(e.target.files[0]));

  // Unified OT/NT Book Lists + Drag Chapter Picker
  $('btnOT').addEventListener('click', () => { drawerTestament = 'OT'; $('btnOT').classList.add('active'); $('btnNT').classList.remove('active'); renderDrawerBooks(); });
  $('btnNT').addEventListener('click', () => { drawerTestament = 'NT'; $('btnNT').classList.add('active'); $('btnOT').classList.remove('active'); renderDrawerBooks(); });
  $('btnBackBooks').addEventListener('click', () => { $('chapterView').style.display = 'none'; $('bookView').style.display = 'block'; renderDrawerBooks(); });
  $('btnDragModeToggle').addEventListener('click', () => {
    chapterDragSelectMode = !chapterDragSelectMode;
    if (drawerActiveBook >= 0) openDrawerChapters(drawerActiveBook);
  });
  $('btnSelectAllCh').addEventListener('click', () => {
    if (drawerActiveBook < 0) return;
    const m = booksMeta[drawerActiveBook];
    for (let ch = 1; ch <= m.ch; ch++) pickedChapters.add(`${drawerActiveBook}:${ch}`);
    openDrawerChapters(drawerActiveBook);
  });
  $('btnPickClear').addEventListener('click', () => {
    pickedChapters.clear();
    if ($('chapterView').style.display !== 'none' && drawerActiveBook >= 0) openDrawerChapters(drawerActiveBook);
    else renderDrawerBooks();
  });
  $('btnPickGo').addEventListener('click', async () => {
    const ranges = buildPickedRanges();
    pickedChapters.clear();
    closeAllModals();
    if (ranges.length === 1 && ranges[0].startCh === ranges[0].endCh) {
      await openBookChapter(ranges[0].bookIdx, ranges[0].startCh, 1);
    } else if (ranges.length > 0) {
      await openCustomRanges(ranges, '선택');
    }
  });
  $('btnRunSearch').addEventListener('click', () => runSearchQuery($('searchInput').value));
  $('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearchQuery($('searchInput').value); });
  $('btnSearchVoice').addEventListener('click', () => triggerVoiceSearch($('btnSearchVoice')));
  $('btnSearchOcr').addEventListener('click', () => openModal('ocrModal'));
  document.querySelectorAll('.mini-example').forEach((el) => {
    el.addEventListener('click', () => { $('searchInput').value = el.dataset.q; runSearchQuery(el.dataset.q); });
  });

  // Split Notes & Bookmarks
  const editor = $('noteEditor');
  editor.value = localStorage.getItem(NOTES_KEY) || '';
  editor.addEventListener('input', () => { try { localStorage.setItem(NOTES_KEY, editor.value); } catch (_) {} });
  $('tabStudyNotes').addEventListener('click', () => {
    $('tabStudyNotes').classList.add('active'); $('tabStudyBookmarks').classList.remove('active');
    editor.style.display = 'block'; $('bookmarksList').style.display = 'none';
  });
  $('tabStudyBookmarks').addEventListener('click', () => {
    $('tabStudyBookmarks').classList.add('active'); $('tabStudyNotes').classList.remove('active');
    editor.style.display = 'none'; $('bookmarksList').style.display = 'block';
    renderBookmarksList();
  });
  $('btnInsertVerse').addEventListener('click', () => {
    const item = activeStream.items[focusedIdx];
    if (!item || item.type !== 'verse') return;
    const m = booksMeta[item.bookIdx];
    const quote = `\n> **[${m.ko} ${item.chapter}:${item.verse}]** ${item.primaryText}\n\n`;
    editor.value += quote;
    localStorage.setItem(NOTES_KEY, editor.value);
    showToast('현재 구절을 노트에 추가했습니다.');
  });
  $('btnExportNotes').addEventListener('click', async () => {
    const bmMd = bookmarks.map((b) => `- **${b.ref}**: ${b.text}`).join('\n');
    const md = `# GroundBible 묵상 노트\n\n${editor.value}\n\n## 책갈피\n${bmMd || '(없음)'}\n`;
    if (navigator.share) {
      try { await navigator.share({ title: 'GroundBible 묵상 노트', text: md }); return; } catch (_) {}
    }
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GroundBible_Note_${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    showToast('마크다운(.md) 파일로 저장했습니다.');
  });
  $('btnCloseStudy').addEventListener('click', () => { $('studySplitPane').classList.remove('open'); applyVisualPrefs(); });

  // Resizable Split Drag Handle
  const handle = $('splitDragHandle');
  const pane = $('studySplitPane');
  let dragStartY = 0, dragStartH = 0;
  handle.addEventListener('touchstart', (e) => {
    dragStartY = e.touches[0].clientY;
    dragStartH = pane.getBoundingClientRect().height;
  }, { passive: true });
  handle.addEventListener('touchmove', (e) => {
    const dy = dragStartY - e.touches[0].clientY;
    pane.style.height = `${Math.max(160, Math.min(window.innerHeight * 0.78, dragStartH + dy))}px`;
  }, { passive: true });
}

async function init() {
  applyVisualPrefs();
  wireUi();
  if ('serviceWorker' in navigator) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) { reloaded = true; window.location.reload(); }
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch(() => {});
  }
  const [catResp, metaResp, redResp] = await Promise.all([
    fetch('./data/catalog.json'),
    fetch('./data/books_meta.json'),
    fetch('./data/red_letters.json'),
  ]);
  catalog = await catResp.json();
  booksMeta = await metaResp.json();
  redLetters = await redResp.json();

  try {
    const customs = await listCustomVersions();
    for (const c of customs) {
      customVersions.set(c.id, c);
      workerPool.syncCustomVersion(c.id, c.books).catch(() => {});
    }
  } catch (_) {}

  applyVisualPrefs();
  await openBookChapter(prefs.bookIdx || 0, prefs.chapter || 1, prefs.verse || 1);
  renderBookmarksList();
}

init();
