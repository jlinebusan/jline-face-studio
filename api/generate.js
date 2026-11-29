/**
 * J.LINE FACE STUDIO — 이미지 생성 API (Vercel 서버리스 함수)
 *
 * 지원 프로바이더 (환경변수만 넣으면 자동 선택)
 *  - OPENAI_API_KEY   → OpenAI images/edits + gpt-image-1 (마스크 인페인팅, 권장)
 *  - GEMINI_API_KEY   → Google Gemini 이미지 편집 (마스크 파라미터 대신 오버레이 이미지 사용)
 *
 * 키가 없으면 GET /api/generate 는 { ready:false } 를 돌려주고,
 * 프론트엔드는 자동으로 데모 모드로 동작한다.
 *
 * 요청 (POST, JSON)
 *  { image, mask, overlay, prompt, size?, quality?, options? }
 *  - image   : data:image/jpeg;base64,...   (프론트에서 최대 1600px로 축소해 전송.
 *              frame='widen' 이면 눈썹 높이에 사진을 놓고 주변을 넓힌 1024x1365 캔버스가 온다)
 *  - mask    : data:image/png;base64,...    (고정할 시술 부위 = 불투명, 나머지 = 투명)
 *  - overlay : data:image/png;base64,...    (기준 이미지 + 고정 부위를 붉게 표시. Gemini용 참고 이미지)
 *  - prompt  : 영어 프롬프트 (서버에서 실사 인물 문장을 반드시 덧붙인다)
 *  - options : { part, age, mood, tone, gender: '여성'|'남성', frame: 'widen'|'keep' }
 *              gender 로 male/female 실사 인물을, frame 으로 얼굴 전체 확장 여부를 정한다.
 * 응답: { ok:true, provider:'openai'|'gemini', image:'data:image/png;base64,...' }
 */

export const config = {
  api: { bodyParser: { sizeLimit: '12mb' } }
};

const OPENAI_KEY = process.env.OPENAI_API_KEY || '';
const GEMINI_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const DEFAULT_PROMPT =
  'Restore and retouch this semi-permanent makeup portfolio photo. Keep the treated area marked in the mask exactly as it is. ' +
  'Keep the same person, pose, framing and background. Produce a clean, high-end beauty studio portrait. No text, no logos.';

// OpenAI images API가 받는 크기만 허용 (그 외에는 auto)
const OPENAI_SIZES = new Set(['auto', '1024x1024', '1536x1024', '1024x1536']);
const PART_WORDS = { '눈썹': 'eyebrow', '입술': 'lip', '아이라인': 'eyeliner', '헤어라인': 'hairline' };

/* 실사 인물 프롬프트의 공통 문장 — 남녀·부위에 맞춰 바꾼다.
   클라이언트가 만든 프롬프트 앞뒤에 반드시 붙여, 어느 경로로 들어와도 같은 지시가 나가게 한다. */
function photorealSentence(options = {}) {
  const part = PART_WORDS[options.part] || 'eyebrow';
  const gender = options.gender === '남성' ? 'male' : 'female';
  return 'Photorealistic Korean portrait photography, realistic skin texture, natural studio lighting, ' +
    `preserve the exact tattooed ${part} shape, strokes, and pigment inside the masked area, ` +
    `generate a complete realistic Korean ${gender} face around it.`;
}

function enhancePrompt(prompt, options = {}) {
  const base = typeof prompt === 'string' && prompt.trim() ? prompt.trim() : DEFAULT_PROMPT;
  const parts = [base, photorealSentence(options)];
  if (options.frame === 'widen') {
    parts.push(
      'The input image is a tight close-up of the treated area placed inside a vertical 3:4 portrait canvas at its natural position. ' +
      'Rebuild the whole frame as one photorealistic head-and-shoulders portrait: forehead, hairline and hair, eyes, nose, lips, jaw, neck and shoulders. ' +
      'Fill the canvas edge to edge; never leave blurred, blank or duplicated areas, and never reuse the close-up skin patch as the background.'
    );
  }
  parts.push(options.gender === '남성'
    ? 'The subject is a Korean man: masculine facial structure and a natural male hairstyle, bare skin, no makeup.'
    : 'The subject is a Korean woman: feminine facial structure, natural soft beauty makeup, clean hairline.');
  parts.push('No text, no logos, no watermark, no border, no other people.');
  return parts.join(' ').slice(0, 4000);
}

function parseDataUrl(value) {
  if (typeof value !== 'string') return null;
  const m = /^data:([\w/+.-]+);base64,(.+)$/i.exec(value.trim());
  if (m) return { mime: m[1], b64: m[2] };
  // 순수 base64도 허용
  if (/^[A-Za-z0-9+/=\s]+$/.test(value) && value.length > 100) {
    return { mime: 'image/png', b64: value.replace(/\s/g, '') };
  }
  return null;
}

function json(res, status, body) {
  res.status(status).setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  return res.end(JSON.stringify(body));
}

/* ── OpenAI images/edits ─────────────────────────────── */
async function generateWithOpenAI(image, mask, prompt, size, quality, fidelity) {
  const form = new FormData();
  form.append('model', OPENAI_MODEL);
  form.append('prompt', prompt);
  form.append('image', new Blob([Buffer.from(image.b64, 'base64')], { type: image.mime || 'image/jpeg' }), 'photo.jpg');
  if (mask) {
    form.append('mask', new Blob([Buffer.from(mask.b64, 'base64')], { type: 'image/png' }), 'mask.png');
  }
  form.append('n', '1');
  form.append('size', OPENAI_SIZES.has(size) ? size : 'auto');
  form.append('quality', quality || 'high');
  // 얼굴 보존 품질: 구도를 유지할 때는 입력을 최대한 살리고(high),
  // 클로즈업을 얼굴 전체로 넓힐 때는 주변을 새로 그릴 수 있게 낮춘다(low).
  form.append('input_fidelity', fidelity === 'low' ? 'low' : 'high');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 110000);
  let res;
  try {
    res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { authorization: `Bearer ${OPENAI_KEY}` },
      body: form,
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }

  if (!res.ok) {
    const msg = data?.error?.message || text.slice(0, 300) || `OpenAI ${res.status}`;
    throw new Error(msg);
  }
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI 응답에 이미지가 없습니다.');
  return { provider: 'openai', image: `data:image/png;base64,${b64}` };
}

/* ── Gemini 이미지 편집 ──────────────────────────────── */
async function generateWithGemini(image, overlay, prompt) {
  const parts = [
    { text: prompt },
    { inline_data: { mime_type: image.mime || 'image/jpeg', data: image.b64 } }
  ];
  if (overlay) {
    parts.push({ text: 'The second image marks the treated area in red. Keep that red-marked area exactly as in the first photo; do not copy the red color into the result.' });
    parts.push({ inline_data: { mime_type: 'image/png', data: overlay.b64 } });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(GEMINI_KEY)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 110000);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseModalities: ['IMAGE'] }
      }),
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const msg = data?.error?.message || text.slice(0, 300) || `Gemini ${res.status}`;
    throw new Error(msg);
  }
  const outParts = data?.candidates?.[0]?.content?.parts || [];
  const img = outParts.find(p => p.inlineData || p.inline_data);
  const raw = img ? (img.inlineData || img.inline_data) : null;
  if (!raw?.data) throw new Error('Gemini 응답에 이미지가 없습니다.');
  return { provider: 'gemini', image: `data:${raw.mimeType || raw.mime_type || 'image/png'};base64,${raw.data}` };
}

/* ── handler ─────────────────────────────────────────── */
export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.setHeader('allow', 'GET,POST,OPTIONS');
    return res.status(204).end();
  }

  if (req.method === 'GET') {
    const provider = OPENAI_KEY ? 'openai' : GEMINI_KEY ? 'gemini' : 'demo';
    return json(res, 200, {
      ok: true,
      ready: provider !== 'demo',
      provider,
      model: provider === 'openai' ? OPENAI_MODEL : provider === 'gemini' ? GEMINI_MODEL : null
    });
  }

  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET,POST,OPTIONS');
    return json(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'GET 또는 POST만 지원합니다.' });
  }

  if (!OPENAI_KEY && !GEMINI_KEY) {
    return json(res, 503, {
      ok: false,
      code: 'NO_API_KEY',
      message: '이미지 API 키가 설정되지 않았습니다. OPENAI_API_KEY 또는 GEMINI_API_KEY를 환경변수에 넣어 주세요.'
    });
  }

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body;
  if (!body || typeof body !== 'object') {
    return json(res, 400, { ok: false, code: 'BAD_JSON', message: 'JSON 본문이 필요합니다.' });
  }

  const image = parseDataUrl(body.image);
  const mask = parseDataUrl(body.mask);
  const overlay = parseDataUrl(body.overlay);
  if (!image) {
    return json(res, 400, { ok: false, code: 'NO_IMAGE', message: 'image(base64) 값이 필요합니다.' });
  }

  // 남용 방지: 요청 크기 상한 (Vercel 본문 제한과 별개로 한 번 더 확인)
  const bytes = Math.ceil((image.b64.length + (mask?.b64.length || 0) + (overlay?.b64.length || 0)) * 0.75);
  if (bytes > 9 * 1024 * 1024) {
    return json(res, 413, { ok: false, code: 'TOO_LARGE', message: '이미지가 너무 큽니다. 1600px 이하로 줄여 주세요.' });
  }

  const prompt = enhancePrompt(body.prompt, body.options || {});

  try {
    const started = Date.now();
    const widen = (body.options?.frame === 'widen');
    const result = OPENAI_KEY
      ? await generateWithOpenAI(image, mask, prompt, body.size, body.quality, widen ? 'low' : 'high')
      : await generateWithGemini(image, overlay, prompt);
    return json(res, 200, { ok: true, provider: result.provider, ms: Date.now() - started, image: result.image });
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    console.error('[generate] failed:', aborted ? 'timeout' : err?.message);
    return json(res, aborted ? 504 : 502, {
      ok: false,
      code: aborted ? 'TIMEOUT' : 'PROVIDER_ERROR',
      message: aborted ? '이미지 생성이 시간 안에 끝나지 않았습니다. 다시 시도해 주세요.' : String(err?.message || err)
    });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}
