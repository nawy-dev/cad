import { LoadError } from './errors';

/** أزواج (رمز المجموعة، القيمة) بصيغة مصفوفتين متوازيتين لتقليل استهلاك الذاكرة. */
export interface Tokens {
  codes: Int32Array;
  values: string[];
  /** عدد الأزواج. */
  length: number;
  /** نص قسم ACDSDATA الخام (بيانات ASM للمجسمات) إن وُجد: يُفكّ عند الحاجة فقط. */
  acds?: string;
}

/**
 * يقسّم نص DXF إلى أزواج. ينتهي عند (0, EOF).
 * يرمي LoadError('NOT_DXF') إذا لم يبدأ الملف برمز مجموعة رقمي.
 */
export function tokenize(text: string): Tokens {
  // قراءة تدفقية: لا مصفوفة أسطر وسيطة (ملف 70MB يعني ملايين السلاسل المؤقتة فتنهار الذاكرة)
  let codes = new Int32Array(1024);
  const values: string[] = [];
  let length = 0;
  const n = text.length;
  const nonBlank = /\S/g;

  /** نهاية السطر الذي يبدأ عند from: يعيد [نهاية النص, بداية السطر التالي، أو -1 إن لم ينتهِ بفاصل]. */
  let eol = 0;
  let next = 0;
  const readLine = (from: number): void => {
    let i = from;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 10 || c === 13) break;
      i++;
    }
    eol = i;
    if (i >= n) next = -1;
    else next = text.charCodeAt(i) === 13 && text.charCodeAt(i + 1) === 10 ? i + 2 : i + 1;
  };

  // أقسام لا يحتاجها العارض وقد تكون ضخمة (بيانات ثنائية سداسية): نقفز إلى ENDSEC دون تخصيص سلاسل
  const SKIPPED = new Set(['CLASSES', 'ACDSDATA', 'THUMBNAILIMAGE']);
  const endSection = /(?<=[\r\n])[ \t]*0[ \t]*[\r\n]+[ \t]*ENDSEC/g;

  let acds: string | undefined;
  let pos = 0;
  let lineNo = 0; // رقم سطر رمز المجموعة الحالي (يبدأ من 0)
  while (pos <= n) {
    readLine(pos);
    if (next === -1) break; // سطر أخير بلا قيمة بعده
    const raw = text.slice(pos, eol).trim();
    const codeStart = pos;
    pos = next;

    if (raw === '') {
      // أسطر فارغة في آخر الملف مسموحة؛ وفي الوسط تعني ملفًا غير صالح
      nonBlank.lastIndex = codeStart;
      if (!nonBlank.test(text)) break;
      throw new LoadError('NOT_DXF', `رمز مجموعة فارغ في السطر ${lineNo + 1}`);
    }
    if (!/^-?\d+$/.test(raw)) {
      throw new LoadError('NOT_DXF', `رمز مجموعة غير صالح "${raw.slice(0, 20)}" في السطر ${lineNo + 1}`);
    }
    const code = parseInt(raw, 10);

    readLine(pos);
    const value = text.slice(pos, eol);
    pos = next === -1 ? n + 1 : next;
    lineNo += 2;

    if (code === 999) continue; // تعليق
    if (length === codes.length) {
      const grown = new Int32Array(codes.length * 2);
      grown.set(codes);
      codes = grown;
    }
    codes[length] = code;
    values.push(value);
    length++;
    if (code === 2 && length >= 2 && codes[length - 2] === 0 && SKIPPED.has(value.trim().toUpperCase())) {
      const before = values[length - 2] as string;
      if (before.trim().toUpperCase() === 'SECTION') {
        endSection.lastIndex = pos;
        const hit = endSection.exec(text);
        if (hit) {
          const skipped = text.slice(pos, hit.index);
          // قسم بلا ENDSEC يليه SECTION جديد: لا نبتلع ما بعده
          if (!/[\r\n][ \t]*0[ \t]*[\r\n]+[ \t]*SECTION/.test(skipped)) {
            lineNo += (skipped.match(/\r\n|\r|\n/g) ?? []).length;
            if (value.trim().toUpperCase() === 'ACDSDATA') acds = skipped;
            pos = hit.index;
          }
        }
      }
    }
    if (code === 0 && value.trim() === 'EOF') break;
  }

  const result: Tokens = { codes: codes.subarray(0, length), values, length };
  if (acds !== undefined) result.acds = acds;
  return result;
}
