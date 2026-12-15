/**
 * GroundBible WebApp v4.5 — Crop OCR (Camera/Photo -> Interactive Crop Box -> Multi-Thread Tesseract.js)
 * & Real-Time Voice Search (Web Speech API, Korean + English Bible verse recognition)
 */

let tesseractPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractPromise) return tesseractPromise;
  tesseractPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error('OCR 엔진(Tesseract.js)을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
    document.head.appendChild(s);
  });
  return tesseractPromise;
}

/**
 * Interactive Crop Box Controller over a Canvas displaying the user's photo
 */
export class OcrCropController {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.img = null;
    this.box = { x: 0.08, y: 0.22, w: 0.84, h: 0.56 }; // normalized 0..1
    this.dragMode = null; // 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'new'
    this.startPt = null;
    this.startBox = null;
    this._bindPointer();
  }

  loadFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        this.img = img;
        const maxW = 960;
        const scale = img.width > maxW ? maxW / img.width : 1;
        this.canvas.width = Math.round(img.width * scale);
        this.canvas.height = Math.round(img.height * scale);
        this.box = { x: 0.06, y: 0.18, w: 0.88, h: 0.64 };
        this.draw();
        resolve(true);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('이미지를 불러올 수 없습니다.'));
      };
      img.src = url;
    });
  }

  _getNormPoint(ev) {
    const rect = this.canvas.getBoundingClientRect();
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    };
  }

  _hitTest(pt) {
    const b = this.box;
    const tol = 0.07;
    if (Math.hypot(pt.x - b.x, pt.y - b.y) < tol) return 'tl';
    if (Math.hypot(pt.x - (b.x + b.w), pt.y - b.y) < tol) return 'tr';
    if (Math.hypot(pt.x - b.x, pt.y - (b.y + b.h)) < tol) return 'bl';
    if (Math.hypot(pt.x - (b.x + b.w), pt.y - (b.y + b.h)) < tol) return 'br';
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return 'move';
    return 'new';
  }

  _bindPointer() {
    const onDown = (ev) => {
      if (!this.img) return;
      ev.preventDefault();
      const pt = this._getNormPoint(ev);
      this.dragMode = this._hitTest(pt);
      this.startPt = pt;
      this.startBox = { ...this.box };
      if (this.dragMode === 'new') {
        this.box = { x: pt.x, y: pt.y, w: 0.04, h: 0.04 };
      }
      this.draw();
    };
    const onMove = (ev) => {
      if (!this.dragMode || !this.img) return;
      ev.preventDefault();
      const pt = this._getNormPoint(ev);
      const dx = pt.x - this.startPt.x;
      const dy = pt.y - this.startPt.y;
      const sb = this.startBox;
      const minSz = 0.08;

      if (this.dragMode === 'move') {
        this.box.x = Math.max(0, Math.min(1 - sb.w, sb.x + dx));
        this.box.y = Math.max(0, Math.min(1 - sb.h, sb.y + dy));
      } else if (this.dragMode === 'new') {
        const x1 = Math.min(this.startPt.x, pt.x);
        const y1 = Math.min(this.startPt.y, pt.y);
        const x2 = Math.max(this.startPt.x, pt.x);
        const y2 = Math.max(this.startPt.y, pt.y);
        this.box = { x: x1, y: y1, w: Math.max(minSz, x2 - x1), h: Math.max(minSz, y2 - y1) };
      } else if (this.dragMode === 'tl') {
        const nx = Math.max(0, Math.min(sb.x + sb.w - minSz, sb.x + dx));
        const ny = Math.max(0, Math.min(sb.y + sb.h - minSz, sb.y + dy));
        this.box = { x: nx, y: ny, w: (sb.x + sb.w) - nx, h: (sb.y + sb.h) - ny };
      } else if (this.dragMode === 'tr') {
        const ny = Math.max(0, Math.min(sb.y + sb.h - minSz, sb.y + dy));
        const nw = Math.max(minSz, Math.min(1 - sb.x, sb.w + dx));
        this.box = { x: sb.x, y: ny, w: nw, h: (sb.y + sb.h) - ny };
      } else if (this.dragMode === 'bl') {
        const nx = Math.max(0, Math.min(sb.x + sb.w - minSz, sb.x + dx));
        const nh = Math.max(minSz, Math.min(1 - sb.y, sb.h + dy));
        this.box = { x: nx, y: sb.y, w: (sb.x + sb.w) - nx, h: nh };
      } else if (this.dragMode === 'br') {
        const nw = Math.max(minSz, Math.min(1 - sb.x, sb.w + dx));
        const nh = Math.max(minSz, Math.min(1 - sb.y, sb.h + dy));
        this.box = { x: sb.x, y: sb.y, w: nw, h: nh };
      }
      this.draw();
    };
    const onUp = () => { this.dragMode = null; };

    this.canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    this.canvas.addEventListener('touchstart', onDown, { passive: false });
    this.canvas.addEventListener('touchmove', onMove, { passive: false });
    this.canvas.addEventListener('touchend', onUp);
  }

  draw() {
    if (!this.img) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.img, 0, 0, W, H);

    const rx = Math.round(this.box.x * W);
    const ry = Math.round(this.box.y * H);
    const rw = Math.round(this.box.w * W);
    const rh = Math.round(this.box.h * H);

    // Dim outside crop region
    ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
    ctx.fillRect(0, 0, W, ry);
    ctx.fillRect(0, ry + rh, W, H - (ry + rh));
    ctx.fillRect(0, ry, rx, rh);
    ctx.fillRect(rx + rw, ry, W - (rx + rw), rh);

    // Crisp crop frame + corner handles
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = Math.max(3, Math.round(W / 240));
    ctx.strokeRect(rx, ry, rw, rh);

    const hs = Math.max(10, Math.round(W / 55));
    ctx.fillStyle = '#0284C7';
    for (const [cx, cy] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) {
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
    }
  }

  getCroppedEnhancedCanvas() {
    if (!this.img) return null;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const rx = Math.max(0, Math.round(this.box.x * W));
    const ry = Math.max(0, Math.round(this.box.y * H));
    const rw = Math.max(20, Math.round(this.box.w * W));
    const rh = Math.max(20, Math.round(this.box.h * H));

    // Upscale small crops slightly & apply gentle contrast boost for crisp Korean/English OCR
    const scale = rw < 420 ? 2 : 1;
    const out = document.createElement('canvas');
    out.width = rw * scale;
    out.height = rh * scale;
    const octx = out.getContext('2d');
    octx.drawImage(this.img, (rx / W) * this.img.width, (ry / H) * this.img.height,
      (rw / W) * this.img.width, (rh / H) * this.img.height, 0, 0, out.width, out.height);

    const imgData = octx.getImageData(0, 0, out.width, out.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
      d[i] = d[i + 1] = d[i + 2] = boosted;
    }
    octx.putImageData(imgData, 0, 0);
    return out;
  }

  async recognizeCrop(onProgress) {
    const cropCanvas = this.getCroppedEnhancedCanvas();
    if (!cropCanvas) throw new Error('먼저 사진을 선택하거나 촬영해 주세요.');
    if (onProgress) onProgress('OCR 엔진 불러오는 중...');
    const Tesseract = await loadTesseract();
    const res = await Tesseract.recognize(cropCanvas, 'kor+eng', {
      logger: (m) => {
        if (onProgress && m.status) {
          const pct = typeof m.progress === 'number' ? ` (${Math.round(m.progress * 100)}%)` : '';
          onProgress(`${m.status}${pct}`);
        }
      },
    });
    return String(res?.data?.text || '').replace(/\s+/g, ' ').trim();
  }
}

/**
 * Normalize spoken Korean Bible phrases (e.g. "요한복음 삼장 십육절" -> "요한복음 3:16")
 */
export function normalizeSpokenBibleQuery(raw) {
  let s = String(raw || '').trim();
  // Convert common spoken forms: "3장 16절" -> "3:16", "23편 1절" -> "23:1"
  s = s.replace(/(\d+)\s*[장편]\s*(\d+)\s*절?/g, '$1:$2');
  s = s.replace(/(\d+)\s*절\s*(?:부터|에서|-|~)\s*(\d+)\s*절?/g, '$1-$2');
  s = s.replace(/(\d+)\s*장\s*(?:부터|에서|-|~)\s*(\d+)\s*장/g, '$1-$2장');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Real-Time Browser Voice Search (Korean + English via Web Speech API)
 */
export function startVoiceSearch({ lang = 'ko-KR', onInterim, onResult, onError, onEnd }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    if (onError) onError('이 브라우저에서는 음성 인식을 지원하지 않습니다. (Chrome/Safari 권장)');
    return null;
  }
  const rec = new SR();
  rec.lang = lang;
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  let finalText = '';
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) finalText += t;
      else interim += t;
    }
    if (interim && onInterim) onInterim(normalizeSpokenBibleQuery(finalText + interim));
    if (finalText && onResult) onResult(normalizeSpokenBibleQuery(finalText));
  };
  rec.onerror = (ev) => {
    const code = ev.error || 'unknown';
    const msg = code === 'not-allowed'
      ? '마이크 권한이 거부되었습니다. 브라우저 주소창에서 마이크 권한을 허용해 주세요.'
      : (code === 'no-speech' ? '음성이 감지되지 않았습니다. 다시 말씀해 주세요.' : `음성 인식 오류 (${code})`);
    if (onError) onError(msg);
  };
  rec.onend = () => { if (onEnd) onEnd(); };
  rec.start();
  return rec;
}
