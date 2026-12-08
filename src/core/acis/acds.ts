/**
 * استخراج بيانات ASM (SAB) من قسم ACDSDATA في DXF.
 *
 * المُرمِّز يقفز فوق هذا القسم (قد يكون ضخمًا)، فيسلّمنا نصه الخام ونقرأه هنا سطرًا بسطر دون تخصيص
 * مصفوفة أسطر. كل سجل ASM_Data: `320` مقبض الكيان، `94` الحجم بالبايت، ثم أجزاء سداسية في `310`.
 * دالة نقية بلا DOM.
 */

/** مقبض الكيان (أحرف كبيرة) ← أجزاء سداسية خام لم تُفكّ بعد. */
export type AsmChunks = Map<string, { size: number; chunks: string[] }>;

/** أكبر حجم لبيانات جسم واحد نفكّه (حماية من ملف شاذّ). */
export const MAX_ASM_BYTES = 64 * 1024 * 1024;

export function extractAsmChunks(body: string): AsmChunks {
  const out: AsmChunks = new Map();
  const n = body.length;
  let pos = 0;

  let inRecord = false;
  let handle = '';
  let isAsm = false;
  let size = 0;
  let chunks: string[] = [];

  const flush = (): void => {
    if (inRecord && isAsm && handle !== '' && chunks.length > 0) {
      // لا نكتب فوق سجل موجود بسجل أصغر منه: الأول هو الأصلي في الملفات المعروفة
      if (!out.has(handle)) out.set(handle, { size, chunks });
    }
    inRecord = false;
    handle = '';
    isAsm = false;
    size = 0;
    chunks = [];
  };

  while (pos < n) {
    // سطر الرمز
    let e = body.indexOf('\n', pos);
    if (e === -1) e = n;
    const rawCode = body.slice(pos, e).trim();
    pos = e + 1;
    if (pos >= n && rawCode === '') break;
    // سطر القيمة
    let e2 = body.indexOf('\n', pos);
    if (e2 === -1) e2 = n;
    const value = body.slice(pos, e2).trim();
    pos = e2 + 1;

    const code = rawCode === '' ? NaN : parseInt(rawCode, 10);
    if (code === 0) {
      flush();
      inRecord = value === 'ACDSRECORD';
      continue;
    }
    if (!inRecord) continue;
    if (code === 320) handle = normalizeHandle(value);
    else if (code === 2) {
      if (value === 'ASM_Data') isAsm = true;
    } else if (code === 94) size = parseInt(value, 10) || 0;
    else if (code === 310 && isAsm) chunks.push(value);
  }
  flush();
  return out;
}

/** يفكّ الأجزاء السداسية إلى بايتات؛ null إن كان الحجم الفعلي صفرًا أو فوق السقف أو السداسي تالفًا. */
export function decodeAsm(entry: { size: number; chunks: string[] }, maxBytes = MAX_ASM_BYTES): Uint8Array | null {
  let total = 0;
  for (const c of entry.chunks) total += c.length >> 1;
  // نعتمد الطول الفعلي للأجزاء لا الرقم المعلن (94) لأنه قد يكذب أو يغيب
  if (total === 0 || total > maxBytes) return null;
  const buf = new Uint8Array(total);
  let o = 0;
  for (const c of entry.chunks) {
    for (let i = 0; i + 1 < c.length; i += 2) {
      const hi = hexVal(c.charCodeAt(i));
      const lo = hexVal(c.charCodeAt(i + 1));
      if (hi < 0 || lo < 0) return null;
      buf[o++] = (hi << 4) | lo;
    }
  }
  return o === total ? buf : buf.subarray(0, o);
}

/** مقبض بأحرف كبيرة وبلا أصفار بادئة كي يتطابق مقبض الكيان (5) مع مقبض ASM (320). */
export function normalizeHandle(h: string): string {
  return h.trim().toUpperCase().replace(/^0+(?=.)/, '');
}

function hexVal(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}
