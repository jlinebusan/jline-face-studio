/* ───────────────────────────────────────────────────────────────
   J.LINE FACE STUDIO — app.js
   단일 정적 앱 (Vanilla JS). 빌드 없음.
   ─────────────────────────────────────────────────────────────── */
(() => {
  'use strict';

  const CONFIG = {
    endpoint: 'api/generate', // Vercel 서버리스 함수. 없으면 자동으로 데모 모드.
    maxSide: 1600,            // 업로드 사진을 이 크기로 줄여 전송 (모바일 메모리/용량 보호)
    demoDelay: 2500
  };

  const CREDIT_KEY = 'jline.credits.v1';
  const DEFAULT_CREDITS = 10;

  const PARTS = [
    { id: 'brow', label: '눈썹', en: 'eyebrows' },
    { id: 'lip', label: '입술', en: 'lips' },
    { id: 'liner', label: '아이라인', en: 'eyeliner line' },
    { id: 'hairline', label: '헤어라인', en: 'hairline' }
  ];
  const AGES = [
    { id: '20', label: '20대', en: 'in her twenties' },
    { id: '30', label: '30대', en: 'in her thirties' },
    { id: '40', label: '40대', en: 'in her forties' }
  ];
  const MOODS = [
    { id: 'natural', label: '청순 내추럴', en: 'clean natural beauty' },
    { id: 'urban', label: '세련 도시적', en: 'polished urban editorial' },
    { id: 'studio', label: '고급 스튜디오', en: 'luxury studio beauty' },
    { id: 'daily', label: '데일리', en: 'soft everyday look' }
  ];
  const TONES = [
    { id: 'warm', label: '자연 웜', en: 'warm natural skin tone' },
    { id: 'bright', label: '화사 브라이트', en: 'bright luminous skin' },
    { id: 'glow', label: '글로우', en: 'dewy glowing skin' },
    { id: 'soft', label: '소프트 스튜디오', en: 'soft diffused studio lighting' }
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const S = {
    screen: 'home',
    api: { ready: false, serverUp: false, provider: 'demo', checked: false },
    photo: null,        // {dataUrl, w, h, img}
    mask: null,         // offscreen canvas, 사진 해상도, 흰색 스트로크
    strokes: [],        // [{mode,size,pts:[{x,y}]}]
    cur: null,
    mode: 'brush',
    brush: 28,          // 화면 px
    part: '눈썹', age: '30대', mood: '청순 내추럴', tone: '자연 웜',
    brand: { on: true, name: 'J.LINE', pos: 'br', opacity: 0.65 },
    result: null,       // {canvas, dataUrl, demo}
    compare: 0.55,
    busy: false,
    credits: DEFAULT_CREDITS
  };

  /* ── storage ─────────────────────────────────────────── */
  const store = {
    get(k, fallback) {
      try { const v = localStorage.getItem(k); return v === null ? fallback : v; }
      catch { return fallback; }
    },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* file:// 등 제한 환경 무시 */ } }
  };
  const readCredits = () => {
    const n = parseInt(store.get(CREDIT_KEY, String(DEFAULT_CREDITS)), 10);
    return Number.isFinite(n) ? clamp(n, 0, 9999) : DEFAULT_CREDITS;
  };
  const writeCredits = (n) => { S.credits = clamp(n, 0, 9999); store.set(CREDIT_KEY, String(S.credits)); renderCredits(); };

  /* ── toast ───────────────────────────────────────────── */
  let toastTimer = null;
  function toast(msg, ms = 2400) {
    const wrap = $('#toastWrap');
    wrap.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.remove(); }, ms);
  }

  /* ── navigation ──────────────────────────────────────── */
  const ORDER = ['home', 'mask', 'style', 'result'];
  function go(screen) {
    S.screen = screen;
    $$('.screen').forEach(sec => sec.classList.toggle('is-active', sec.dataset.screen === screen));
    const stepIndex = ORDER.indexOf(screen);
    $('#stepbar').hidden = screen === 'home';
    $$('.step').forEach(el => {
      const i = ORDER.indexOf(
        { '1': 'mask', '2': 'style', '3': 'result' }[el.dataset.step]
      );
      el.classList.toggle('is-active', i === stepIndex);
      el.classList.toggle('is-done', i < stepIndex);
    });
    window.scrollTo(0, 0);
    if (screen === 'mask') requestAnimationFrame(layoutStage);
  }

  /* ── sheets ──────────────────────────────────────────── */
  function openSheet(id) { const el = $('#' + id); if (el) { el.hidden = false; document.body.style.overflow = 'hidden'; } }
  function closeSheets() { $$('.sheet-wrap').forEach(el => el.hidden = true); document.body.style.overflow = ''; }

  /* ── credits / status ────────────────────────────────── */
  function renderCredits() {
    $('#creditCount').textContent = String(S.credits);
    const btn = $('#btnGenerate');
    if (btn) btn.textContent = S.credits > 0 ? '포트폴리오 컷 생성' : '크레딧 충전하고 생성';
  }

  function renderAiStatus() {
    const dot = $('#aiDot'), text = $('#aiText'), state = $('#aiSheetState');
    if (S.api.ready) {
      dot.className = 'status-dot on';
      const model = S.api.provider === 'openai' ? 'OpenAI gpt-image-1' : 'Google Gemini';
      text.textContent = `AI 연결됨 · ${model}`;
      state.textContent = `${model}로 실제 생성이 요청됩니다. 마스크로 칠한 부위를 보존하도록 프롬프트가 함께 전송돼요.`;
    } else if (S.api.serverUp) {
      dot.className = 'status-dot demo';
      text.textContent = '서버 연결됨 · API 키 없음 (데모 모드)';
      state.textContent = '서버 함수는 배포되어 있지만 이미지 API 키가 비어 있어 지금은 데모 모드로 동작합니다. 아래 방법으로 실제 생성을 켤 수 있어요.';
    } else {
      dot.className = 'status-dot demo';
      text.textContent = '데모 모드 · AI 키 미연결';
      state.textContent = '지금은 데모 모드입니다. 실제 AI 생성은 아니고, 마스킹 → 스타일 → 비교 → 저장의 전체 흐름을 그대로 시연하는 미리보기 보정이에요. 아래 방법으로 실제 생성을 켤 수 있습니다.';
    }
  }

  async function checkApi() {
    // file:// 로 직접 연 경우 서버 함수가 없으므로 요청하지 않고 데모 모드로 시작
    if (location.protocol === 'file:') {
      S.api = { ready: false, serverUp: false, provider: 'demo', checked: true };
      renderAiStatus();
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    try {
      const res = await fetch(CONFIG.endpoint, { method: 'GET', signal: ctrl.signal, headers: { accept: 'application/json' } });
      const data = await res.json();
      S.api.serverUp = true;
      S.api.ready = !!data.ready;
      S.api.provider = data.provider || 'demo';
    } catch {
      S.api.serverUp = false; S.api.ready = false; S.api.provider = 'demo';
    } finally {
      clearTimeout(timer);
      S.api.checked = true;
      renderAiStatus();
    }
  }

  /* ── image helpers ───────────────────────────────────── */
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.'));
      img.src = src;
    });
  }

  async function setPhoto(dataUrl) {
    const raw = await loadImage(dataUrl);
    const iw = raw.naturalWidth || raw.width;
    const ih = raw.naturalHeight || raw.height;
    const scale = Math.min(1, CONFIG.maxSide / Math.max(iw, ih));
    const w = Math.round(iw * scale), h = Math.round(ih * scale);

    const flat = document.createElement('canvas');
    flat.width = w; flat.height = h;
    const fx = flat.getContext('2d');
    fx.fillStyle = '#ffffff';
    fx.fillRect(0, 0, w, h);
    fx.drawImage(raw, 0, 0, w, h);
    const jpeg = flat.toDataURL('image/jpeg', 0.92);

    S.photo = { dataUrl: jpeg, w, h, img: await loadImage(jpeg) };

    if (!S.mask) S.mask = document.createElement('canvas');
    S.mask.width = w; S.mask.height = h;
    clearStrokes();

    go('mask');
    requestAnimationFrame(() => { layoutStage(); updateMaskUI(); });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
      fr.readAsDataURL(file);
    });
  }

  /* ── mask stage ──────────────────────────────────────── */
  const stage = $('#stage');
  const photoCanvas = $('#photoCanvas');
  const overlayCanvas = $('#maskCanvas');

  function layoutStage() {
    if (!S.photo || !stage) return;
    const wrap = $('.stage-wrap');
    const availW = Math.max(200, wrap ? wrap.clientWidth : 350);
    const availH = Math.min(window.innerHeight * 0.44, 430);
    const scale = Math.min(availW / S.photo.w, availH / S.photo.h);
    const dw = Math.round(S.photo.w * scale);
    const dh = Math.round(S.photo.h * scale);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    stage.style.width = dw + 'px';
    stage.style.height = dh + 'px';

    photoCanvas.width = Math.round(dw * dpr);
    photoCanvas.height = Math.round(dh * dpr);
    const pctx = photoCanvas.getContext('2d');
    pctx.clearRect(0, 0, photoCanvas.width, photoCanvas.height);
    pctx.drawImage(S.photo.img, 0, 0, photoCanvas.width, photoCanvas.height);

    overlayCanvas.width = Math.round(dw * dpr);
    overlayCanvas.height = Math.round(dh * dpr);
    $('#stageEmpty').hidden = true;
    redrawOverlay();
  }

  const brushPx = () => Math.max(4, Math.round(S.brush * (S.photo ? S.photo.w / (stage.clientWidth || 1) : 1)));

  function strokeStyleFor(ctx, stroke) {
    ctx.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  function beginStroke(pt) {
    if (!S.photo) return;
    S.cur = { mode: S.mode, size: brushPx(), pts: [pt] };
    S.strokes.push(S.cur);
    const ctx = S.mask.getContext('2d');
    strokeStyleFor(ctx, S.cur);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, S.cur.size / 2, 0, Math.PI * 2);
    ctx.fill();
    redrawOverlay();
  }

  function extendStroke(pt) {
    if (!S.cur) return;
    const pts = S.cur.pts;
    const prev = pts[pts.length - 1];
    pts.push(pt);
    const ctx = S.mask.getContext('2d');
    strokeStyleFor(ctx, S.cur);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    redrawOverlay();
  }

  function endStroke() {
    S.cur = null;
    updateMaskUI();
  }

  function redrawOverlay() {
    const w = overlayCanvas.width, h = overlayCanvas.height;
    const ctx = overlayCanvas.getContext('2d');
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    if (!S.mask) return;
    ctx.drawImage(S.mask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = 'rgba(196,146,96,.55)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }

  function clearStrokes() {
    S.strokes = [];
    S.cur = null;
    if (S.mask) S.mask.getContext('2d').clearRect(0, 0, S.mask.width, S.mask.height);
    if (overlayCanvas) redrawOverlay();
    updateMaskUI();
  }

  function renderAllStrokes() {
    if (!S.mask) return;
    const ctx = S.mask.getContext('2d');
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, S.mask.width, S.mask.height);
    for (const stroke of S.strokes) {
      strokeStyleFor(ctx, stroke);
      if (stroke.pts.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke.pts[0].x, stroke.pts[0].y, stroke.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.pts[0].x, stroke.pts[0].y);
        for (let i = 1; i < stroke.pts.length; i++) ctx.lineTo(stroke.pts[i].x, stroke.pts[i].y);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    redrawOverlay();
  }

  function undoStroke() {
    if (!S.strokes.length) return;
    S.strokes.pop();
    renderAllStrokes();
    updateMaskUI();
  }

  function updateMaskUI() {
    const has = S.strokes.some(s => s.mode !== 'erase');
    $('#btnToStyle').disabled = !has;
    $('#maskHint').innerHTML = has
      ? '고정할 부위를 더 칠하거나, <b>다음</b>으로 넘어가세요. 칠한 곳만 원본 그대로 유지됩니다.'
      : '눈썹을 손가락으로 <b>쓱 칠해</b> 주세요. 칠한 부위는 생성 뒤에도 원본 그대로 남습니다.';
  }

  function pointFromEvent(e) {
    const rect = overlayCanvas.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1) * S.photo.w,
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1) * S.photo.h
    };
  }

  overlayCanvas.addEventListener('pointerdown', (e) => {
    if (!S.photo || e.button > 0) return;
    e.preventDefault();
    overlayCanvas.setPointerCapture(e.pointerId);
    beginStroke(pointFromEvent(e));
  });
  overlayCanvas.addEventListener('pointermove', (e) => {
    if (!S.cur) return;
    e.preventDefault();
    extendStroke(pointFromEvent(e));
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
    overlayCanvas.addEventListener(ev, () => { if (S.cur) endStroke(); })
  );

  /* ── 마스크 내보내기 ─────────────────────────────────── */
  // OpenAI images/edits: 마스크의 '투명한' 곳이 편집 대상 → 고정 부위만 불투명 흰색.
  function exportKeepMask() {
    const c = document.createElement('canvas');
    c.width = S.photo.w; c.height = S.photo.h;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(S.mask, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  // Gemini 등 마스크 파라미터가 없는 모델용: 원본 위에 고정 부위를 붉게 표시한 참고 이미지.
  function exportOverlay() {
    const c = document.createElement('canvas');
    c.width = S.photo.w; c.height = S.photo.h;
    const ctx = c.getContext('2d');
    ctx.drawImage(S.photo.img, 0, 0, c.width, c.height);
    ctx.drawImage(S.mask, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = 'rgba(233,64,64,.85)';
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  /* ── 프롬프트 ────────────────────────────────────────── */
  function buildPrompt() {
    const part = PARTS.find(p => p.label === S.part) || PARTS[0];
    const mood = MOODS.find(m => m.label === S.mood) || MOODS[0];
    const tone = TONES.find(t => t.label === S.tone) || TONES[0];
    const age = AGES.find(a => a.label === S.age) || AGES[1];
    return [
      'Use the provided photo as the exact base. It is a real semi-permanent makeup (eyebrow/lip/eyeliner) treatment photo taken for a studio portfolio.',
      `The mask marks the treated area (${part.en}). Keep that area faithful to the original: same shape, same color, same hair strokes and skin texture, same position. Do not redraw, thicken, thin, recolor, blur or retouch it.`,
      'Regenerate the rest of the photo as a high-end beauty studio portrait of the SAME person: identical face identity, bone structure, pose, head angle, camera angle, framing, hairstyle and hairline, clothing and background composition.',
      `Subject appears ${age.en}, mood: ${mood.en}, skin and lighting: ${tone.en}. The ${part.label} treatment stays sharp and clearly visible.`,
      'Clean editorial aesthetic-clinic look, realistic soft skin texture, natural catchlights, balanced exposure, no heavy glamour makeup, no plastic skin.',
      'Do not add text, logos, watermarks, borders, jewelry, glasses, hats or other people.'
    ].join(' ');
  }

  /* ── 데모 생성 (마스크 보존 + 뷰티 보정 시뮬레이션) ──── */
  const DEMO_MOOD = {
    '청순 내추럴': { bright: 1.03, contrast: 1.02, sat: 0.97, tint: 'warm', tintA: 0.09, glow: 0.11, vign: 0.10 },
    '세련 도시적': { bright: 1.00, contrast: 1.07, sat: 0.91, tint: 'cool', tintA: 0.11, glow: 0.06, vign: 0.17 },
    '고급 스튜디오': { bright: 1.01, contrast: 1.05, sat: 0.87, tint: 'neutral', tintA: 0.05, glow: 0.08, vign: 0.21 },
    '데일리': { bright: 1.04, contrast: 1.01, sat: 1.02, tint: 'warm', tintA: 0.06, glow: 0.09, vign: 0.08 }
  };

  function demoParams() {
    const p = Object.assign({}, DEMO_MOOD[S.mood] || DEMO_MOOD['청순 내추럴']);
    if (S.tone === '화사 브라이트') { p.bright += 0.03; p.glow += 0.06; }
    if (S.tone === '글로우') { p.glow += 0.12; p.sat += 0.03; }
    if (S.tone === '소프트 스튜디오') { p.vign += 0.05; p.contrast += 0.02; }
    if (S.tone === '자연 웜') { p.tintA += 0.03; }
    p.smooth = S.age === '20대' ? 0.30 : S.age === '40대' ? 0.18 : 0.24;
    return p;
  }

  function renderDemoLayer(smoothAlpha) {
    const { img, w, h } = S.photo;
    const p = demoParams();

    // 1) 피부 소프트닝: 축소 → 확대 블러를 원본에 블렌딩 (alpha 0이면 원본 그대로)
    const base = document.createElement('canvas');
    base.width = w; base.height = h;
    const bx = base.getContext('2d');
    bx.drawImage(img, 0, 0, w, h);
    if (smoothAlpha > 0) {
      const smooth = document.createElement('canvas');
      smooth.width = w; smooth.height = h;
      const sm = smooth.getContext('2d');
      const tiny = document.createElement('canvas');
      tiny.width = Math.max(2, Math.round(w / 8));
      tiny.height = Math.max(2, Math.round(h / 8));
      tiny.getContext('2d').drawImage(img, 0, 0, tiny.width, tiny.height);
      sm.filter = `blur(${Math.max(2, Math.round(w * 0.006))}px)`;
      sm.drawImage(tiny, 0, 0, w, h);
      sm.filter = 'none';
      bx.globalAlpha = smoothAlpha;
      bx.drawImage(smooth, 0, 0);
      bx.globalAlpha = 1;
    }

    // 2) 톤 그레이딩
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    ctx.filter = `brightness(${p.bright}) contrast(${p.contrast}) saturate(${p.sat})`;
    ctx.drawImage(base, 0, 0);
    ctx.filter = 'none';

    // 3) 컬러 틴트
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = p.tintA;
    ctx.fillStyle = p.tint === 'cool' ? '#9CBBD0' : p.tint === 'warm' ? '#E3B183' : '#D8C6AE';
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;

    // 4) 조명 (좌상단 하이라이트 + 비네팅)
    ctx.globalCompositeOperation = 'screen';
    const hi = ctx.createRadialGradient(w * 0.32, h * 0.18, 0, w * 0.32, h * 0.18, Math.max(w, h) * 0.85);
    hi.addColorStop(0, `rgba(255,248,238,${p.glow})`);
    hi.addColorStop(1, 'rgba(255,248,238,0)');
    ctx.fillStyle = hi;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'source-over';
    const vg = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    vg.addColorStop(0, 'rgba(38,30,24,0)');
    vg.addColorStop(1, `rgba(38,30,24,${p.vign})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    return out;
  }

  /* 데모 생성: 같은 그레이딩을 두 번(스무딩 O / X) 적용한 뒤,
     고정(마스킹) 부위만 '디테일이 살아있는' 레이어로 갈아 끼운다.
     → 시술 부위는 원본 디테일 그대로, 주변과 톤은 이어져 이음새가 없다. */
  function demoGenerate() {
    const p = demoParams();
    const out = renderDemoLayer(p.smooth);
    const sharp = renderDemoLayer(0);

    const keep = document.createElement('canvas');
    keep.width = out.width; keep.height = out.height;
    const kx = keep.getContext('2d');
    kx.drawImage(sharp, 0, 0);
    kx.globalCompositeOperation = 'destination-in';
    kx.filter = 'blur(18px)';
    kx.drawImage(S.mask, 0, 0, keep.width, keep.height);
    kx.filter = 'none';

    out.getContext('2d').drawImage(keep, 0, 0);
    return out;
  }

  /* ── API 생성 ────────────────────────────────────────── */
  async function apiGenerate() {
    const body = {
      image: S.photo.dataUrl,
      mask: exportKeepMask(),
      overlay: exportOverlay(),
      prompt: buildPrompt(),
      size: 'auto',
      quality: 'high',
      options: { part: S.part, age: S.age, mood: S.mood, tone: S.tone }
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120000);
    let res, data;
    try {
      res = await fetch(CONFIG.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      data = await res.json().catch(() => ({}));
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok || !data.ok) {
      const msg = data && data.message ? data.message : `생성 서버 오류 (${res.status})`;
      throw new Error(msg);
    }
    const src = data.image.startsWith('data:') ? data.image : `data:image/png;base64,${data.image}`;
    const img = await loadImage(src);
    return drawToCanvas(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  }

  function drawToCanvas(src, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(src, 0, 0, w, h);
    return c;
  }

  // 결과 비율을 원본과 맞춰 비교 슬라이더가 어긋나지 않게 한다 (cover crop)
  function normalizeToPhoto(srcCanvas) {
    const w = S.photo.w, h = S.photo.h;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale, dh = sh * scale;
    ctx.drawImage(srcCanvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return c;
  }

  /* ── 워터마크 & 최종 합성 ────────────────────────────── */
  function measureSpaced(ctx, text, spacing) {
    let total = 0;
    for (const ch of text) total += ctx.measureText(ch).width + spacing;
    return total - spacing;
  }
  function drawSpaced(ctx, text, x, y, spacing) {
    let cursor = x;
    for (const ch of text) {
      ctx.fillText(ch, cursor, y);
      cursor += ctx.measureText(ch).width + spacing;
    }
  }

  function composeFinal(srcCanvas) {
    const W = srcCanvas.width, H = srcCanvas.height;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0);

    const name = (S.brand.name || '').trim().toUpperCase();
    if (S.brand.on && name) {
      const fs = Math.max(11, Math.round(W * 0.038));
      ctx.save();
      ctx.font = `600 ${fs}px Georgia, "Times New Roman", serif`;
      ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = S.brand.opacity;
      ctx.fillStyle = 'rgba(255,255,255,.96)';
      ctx.shadowColor = 'rgba(0,0,0,.32)';
      ctx.shadowBlur = fs * 0.7;
      ctx.shadowOffsetY = fs * 0.05;
      const spacing = fs * 0.26;
      const tw = measureSpaced(ctx, name, spacing);
      const m = Math.round(W * 0.055);
      let x = m, y = H - m;
      if (S.brand.pos === 'bc') { x = (W - tw) / 2; y = H - m; }
      if (S.brand.pos === 'br') { x = W - m - tw; y = H - m; }
      drawSpaced(ctx, name, x, y, spacing);
      ctx.restore();
    }
    return c;
  }

  /* ── 생성 실행 ───────────────────────────────────────── */
  let progressTimer = null;
  function startProgress(slow) {
    const items = $$('#progList li');
    items.forEach(li => li.className = '');
    let i = 0;
    const tick = () => {
      if (i > 0 && items[i - 1]) items[i - 1].className = 'is-done';
      if (i < items.length) items[i].className = 'is-run';
      i++;
    };
    tick();
    clearInterval(progressTimer);
    progressTimer = setInterval(() => {
      if (i < items.length) tick();
      else clearInterval(progressTimer);
    }, slow ? 6500 : 620);
    return () => { clearInterval(progressTimer); items.forEach(li => li.className = 'is-done'); };
  }

  function openLoading(note) {
    $('#loaderNote').textContent = note;
    $('#loadingOverlay').classList.add('is-open');
    $('#loadingOverlay').setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }
  function closeLoading() {
    $('#loadingOverlay').classList.remove('is-open');
    $('#loadingOverlay').setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  async function onGenerate() {
    if (S.busy) return;
    if (!S.photo) { go('home'); return; }
    if (!S.strokes.some(s => s.mode !== 'erase')) { toast('먼저 고정할 시술 부위를 칠해 주세요.'); go('mask'); return; }
    if (S.credits <= 0) { openSheet('plansSheet'); toast('크레딧을 충전해 주세요.'); return; }

    S.busy = true;
    const btn = $('#btnGenerate');
    btn.classList.add('busy');
    openLoading(S.api.ready ? 'AI 서버에서 생성 중입니다. 최대 1분 정도 걸릴 수 있어요.' : '데모 모드로 미리보기를 만드는 중입니다.');
    const finishProgress = startProgress(S.api.ready);

    try {
      let canvas;
      if (S.api.ready) {
        canvas = await apiGenerate();
      } else {
        await sleep(CONFIG.demoDelay);
        canvas = demoGenerate();
        await sleep(260);
      }
      const normalized = normalizeToPhoto(canvas);
      const final = composeFinal(normalized);
      S.result = { canvas: final, dataUrl: final.toDataURL('image/png'), demo: !S.api.ready };

      finishProgress();
      await sleep(260);
      writeCredits(S.credits - 1);
      renderResult();
      closeLoading();
      go('result');
      toast(S.result.demo ? '데모 미리보기가 완성되었습니다.' : '포트폴리오 컷이 완성되었습니다.');
    } catch (err) {
      closeLoading();
      toast(err.message || '생성에 실패했습니다. 다시 시도해 주세요.', 3600);
    } finally {
      S.busy = false;
      btn.classList.remove('busy');
      renderCredits();
    }
  }

  /* ── 결과 화면 ───────────────────────────────────────── */
  function renderResult() {
    if (!S.result) return;
    $('#cmpBefore').src = S.photo.dataUrl;
    $('#cmpAfter').src = S.result.dataUrl;

    const chips = [
      S.part, S.age, S.mood, S.tone,
      S.brand.on && S.brand.name.trim() ? `워터마크 ${S.brand.name.trim().toUpperCase()}` : '워터마크 없음'
    ];
    const wrap = $('#metaChips');
    wrap.innerHTML = '';
    if (S.result.demo) {
      const d = document.createElement('span');
      d.className = 'demo';
      d.textContent = 'DEMO';
      wrap.appendChild(d);
    }
    chips.forEach(t => {
      const el = document.createElement('span');
      el.textContent = t;
      wrap.appendChild(el);
    });

    $('#resultNote').textContent = S.result.demo
      ? '데모 모드 결과입니다. 실제 AI 생성 이미지가 아니라, 마스킹·비교·저장 흐름을 확인하기 위한 미리보기 보정이 적용된 사진입니다.'
      : 'AI로 생성된 컷입니다. 저장 전에 시술 부위가 원본과 동일한지 꼭 확인해 주세요.';

    setCompare(S.compare);
  }

  function setCompare(ratio) {
    S.compare = clamp(ratio, 0.02, 0.98);
    const after = $('#cmpAfter');
    const handle = $('#cmpHandle');
    after.style.clipPath = `inset(0 ${(1 - S.compare) * 100}% 0 0)`;
    handle.style.left = (S.compare * 100) + '%';
  }

  (function bindCompare() {
    const box = $('#compare');
    let dragging = false;
    const move = (e) => {
      const rect = box.getBoundingClientRect();
      setCompare((e.clientX - rect.left) / rect.width);
    };
    box.addEventListener('pointerdown', (e) => {
      dragging = true;
      box.setPointerCapture(e.pointerId);
      move(e);
    });
    box.addEventListener('pointermove', (e) => { if (dragging) move(e); });
    ['pointerup', 'pointercancel'].forEach(ev => box.addEventListener(ev, () => { dragging = false; }));
  })();

  /* ── 저장 ────────────────────────────────────────────── */
  function downloadResult() {
    if (!S.result) return;
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const name = `JLINE_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.png`;
    const canvas = S.result.canvas;

    canvas.toBlob((blob) => {
      if (!blob) { toast('저장에 실패했습니다.'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('PNG 저장을 시작했습니다. (아이폰은 사진 앱에 저장될 수 있어요)');
    }, 'image/png');
  }

  /* ── 칩 렌더링 ───────────────────────────────────────── */
  function renderChips(containerId, list, key) {
    const box = $('#' + containerId);
    box.innerHTML = '';
    list.forEach(item => {
      const b = document.createElement('button');
      b.className = 'chip' + (S[key] === item.label ? ' is-on' : '');
      b.type = 'button';
      b.dataset.value = item.label;
      b.textContent = item.label;
      b.addEventListener('click', () => {
        S[key] = item.label;
        $$('.chip', box).forEach(c => c.classList.toggle('is-on', c.dataset.value === item.label));
        if (key === 'part') updateMaskHintForPart();
      });
      box.appendChild(b);
    });
  }

  function updateMaskHintForPart() {
    if (!S.photo) return;
    const hint = $('#maskHint');
    if (!S.strokes.some(s => s.mode !== 'erase')) {
      hint.innerHTML = `${S.part} 부위를 손가락으로 <b>쓱 칠해</b> 주세요. 칠한 부위는 생성 뒤에도 원본 그대로 남습니다.`;
    }
  }

  /* ── init ────────────────────────────────────────────── */
  function buildSamples() {
    const list = window.JL_SAMPLES || [];
    const row = $('#sampleRow');
    row.innerHTML = '';
    list.forEach(s => {
      const b = document.createElement('button');
      b.className = 'sample';
      b.type = 'button';
      b.setAttribute('aria-label', `${s.label} 샘플로 시작`);
      const img = document.createElement('img');
      img.src = s.src;
      img.alt = `샘플 시술 사진 · ${s.label}`;
      const tag = document.createElement('span');
      tag.textContent = s.label;
      b.append(img, tag);
      b.addEventListener('click', async () => {
        try { await setPhoto(s.src); toast('샘플 사진을 불러왔습니다.'); }
        catch { toast('샘플을 불러오지 못했습니다.'); }
      });
      row.appendChild(b);
    });
  }

  function resetAll() {
    S.photo = null;
    S.result = null;
    S.strokes = [];
    S.cur = null;
    if (overlayCanvas) overlayCanvas.getContext('2d').clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    updateMaskUI();
  }

  function bindEvents() {
    $('#brandBtn').addEventListener('click', () => go('home'));
    $('#creditBtn').addEventListener('click', () => openSheet('plansSheet'));

    $('#btnUpload').addEventListener('click', () => $('#fileInput').click());
    $('#btnSample').addEventListener('click', () => {
      const first = (window.JL_SAMPLES || [])[0];
      if (first) setPhoto(first.src).then(() => toast('샘플 사진을 불러왔습니다.')).catch(() => toast('샘플을 불러오지 못했습니다.'));
    });
    $('#fileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) { toast('이미지 파일만 올릴 수 있습니다.'); return; }
      try {
        toast('사진을 불러오는 중…', 1200);
        await setPhoto(await readFileAsDataUrl(file));
      } catch { toast('사진을 불러오지 못했습니다. 다른 사진으로 시도해 주세요.'); }
    });

    $$('.screen-head [data-back]').forEach(b => b.addEventListener('click', () => go(b.dataset.back)));
    $('#btnChangePhoto').addEventListener('click', () => { $('#fileInput').click(); });

    $('#brushSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-brush]');
      if (!b) return;
      S.brush = parseInt(b.dataset.brush, 10);
      $$('button', $('#brushSeg')).forEach(x => x.classList.toggle('is-on', x === b));
    });
    $('#btnErase').addEventListener('click', () => {
      S.mode = S.mode === 'erase' ? 'brush' : 'erase';
      $('#btnErase').classList.toggle('is-on', S.mode === 'erase');
      $('#btnErase').setAttribute('aria-pressed', String(S.mode === 'erase'));
    });
    $('#btnUndo').addEventListener('click', undoStroke);
    $('#btnClear').addEventListener('click', () => { clearStrokes(); toast('마스크를 초기화했습니다.'); });
    $('#btnToStyle').addEventListener('click', () => go('style'));

    $('#wmOn').addEventListener('change', (e) => {
      S.brand.on = e.target.checked;
      $('#wmBody').classList.toggle('is-off', !S.brand.on);
    });
    $('#wmName').addEventListener('input', (e) => {
      S.brand.name = e.target.value;
      const el = $('#wmPreview');
      if (el) el.textContent = e.target.value.toUpperCase();
    });
    $('#wmPos').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pos]');
      if (!b) return;
      S.brand.pos = b.dataset.pos;
      $$('button', $('#wmPos')).forEach(x => x.classList.toggle('is-on', x === b));
    });
    $('#wmOpacity').addEventListener('input', (e) => {
      S.brand.opacity = parseInt(e.target.value, 10) / 100;
      $('#wmOpacityVal').textContent = e.target.value + '%';
      e.target.style.setProperty('--p', e.target.value + '%');
    });

    $('#btnGenerate').addEventListener('click', onGenerate);
    $('#btnDownload').addEventListener('click', downloadResult);
    $('#btnAgain').addEventListener('click', () => { go('style'); setTimeout(onGenerate, 260); });
    $('#btnNewPhoto').addEventListener('click', () => { resetAll(); go('home'); });

    $('#btnTopup').addEventListener('click', () => {
      writeCredits(S.credits + 10);
      closeSheets();
      toast('체험 크레딧 10회가 충전되었습니다.');
    });
    $$('[data-close]').forEach(el => el.addEventListener('click', closeSheets));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheets(); });

    $('#aiStatus').addEventListener('click', () => openSheet('aiSheet'));

    window.addEventListener('resize', () => { if (S.screen === 'mask') layoutStage(); });
    window.addEventListener('orientationchange', () => { setTimeout(() => { if (S.screen === 'mask') layoutStage(); }, 250); });
  }

  function init() {
    S.credits = readCredits();
    renderCredits();
    renderChips('partChips', PARTS, 'part');
    renderChips('ageChips', AGES, 'age');
    renderChips('moodChips', MOODS, 'mood');
    renderChips('toneChips', TONES, 'tone');
    buildSamples();
    bindEvents();
    $('#wmOpacity').style.setProperty('--p', '65%');
    setCompare(S.compare);
    checkApi();
    // 개발용 훅 (스크린샷/자동검증)
    window.JL = { S, go, setPhoto, setCompare, demoGenerate, onGenerate, exportKeepMask };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
