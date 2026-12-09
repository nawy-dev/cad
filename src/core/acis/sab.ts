/**
 * قارئ ACIS/ASM الثنائي (SAB) لاستخراج الهيكل السلكي (الحواف) من المجسمات.
 *
 * لماذا: LibreDWG يكتب مجسمات DWG (R2013+) في قسم ACDSDATA بصيغة SAB، والتطبيق لا يرسم الأسطح
 * لكنه يستطيع رسم حوافها خطوطًا (تشبه عرض 2D Wireframe) فيرى المهندس الفيتنج مكانها وشكلها.
 *
 * مرجع تنسيق السجلات: ezdxf.acis (MIT) وتنسيق SAB كما في LibreDWG (out_dxf.c). بلا أي اتصال خارجي.
 * دالة نقية: بايتات داخلة، خطوط خارجة.
 */

const T = {
  INT: 0x04,
  DOUBLE: 0x06,
  STR: 0x07,
  STR2: 0x08,
  STR3: 0x09,
  TRUE: 0x0a,
  FALSE: 0x0b,
  POINTER: 0x0c,
  TYPE: 0x0d,
  TYPE_EX: 0x0e,
  SUB_START: 0x0f,
  SUB_END: 0x10,
  END: 0x11,
  LITERAL: 0x12,
  LOC: 0x13,
  DIR: 0x14,
  ENUM: 0x15,
  DOUBLE17: 0x17,
} as const;

type Tok =
  | { t: 'i'; v: number }
  | { t: 'd'; v: number }
  | { t: 's'; v: string }
  | { t: 'b'; v: boolean }
  | { t: 'p'; v: number }
  | { t: 'v'; v: [number, number, number] };

interface Rec {
  name: string;
  data: Tok[];
}

const SIGNATURES = ['ACIS BinaryFile', 'ASM BinaryFile4'];

/** يحدّ حجم العمل لملف شاذّ: لا نقرأ أكثر من هذا العدد من السجلات. */
const MAX_RECORDS = 400_000;

/** أكبر عدد رموز في سجل واحد (سجلات الهندسة الحقيقية بضع عشرات): يمنع تضخم الذاكرة بسجل شاذّ. */
const MAX_TOKENS_PER_RECORD = 4096;

/** يقرأ السجلات؛ يعيد null إن لم تكن البيانات SAB مفهومة. */
export function readSabRecords(data: Uint8Array): Rec[] | null {
  return readSab(data)?.records ?? null;
}

interface SabRead {
  records: Rec[];
  /** false = توقف القراءة قبل علامة النهاية (تلف/بتر/سقف): قد تنقص حواف. */
  complete: boolean;
}

function readSab(data: Uint8Array): SabRead | null {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = 0;
  let sig = false;
  for (const s of SIGNATURES) {
    let ok = data.length >= s.length;
    for (let i = 0; ok && i < s.length; i++) if (data[i] !== s.charCodeAt(i)) ok = false;
    if (ok) {
      pos = s.length;
      sig = true;
      break;
    }
  }
  if (!sig) return null;

  const need = (n: number): void => {
    // طول سالب أو غير صحيح يرجع المؤشر للخلف فيدور القارئ بلا نهاية: يُرفض صراحةً
    if (!(n >= 0) || pos + n > data.length) throw new RangeError('eof');
  };
  const i32 = (): number => {
    need(4);
    const v = dv.getInt32(pos, true);
    pos += 4;
    return v;
  };
  const f64 = (): number => {
    need(8);
    const v = dv.getFloat64(pos, true);
    pos += 8;
    return v;
  };
  const u8 = (): number => {
    need(1);
    return data[pos++] as number;
  };
  const str = (n: number): string => {
    need(n);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(data[pos + i] as number);
    pos += n;
    return s;
  };
  const strTag = (): void => {
    if (u8() !== T.STR) throw new RangeError('str tag');
    str(u8());
  };
  const dblTag = (): void => {
    if (u8() !== T.DOUBLE) throw new RangeError('double tag');
    f64();
  };

  try {
    // الترويسة: version, n_records, n_entities, flags، ثم ثلاث نصوص وثلاث أعداد حقيقية
    i32();
    i32();
    i32();
    i32();
    strTag();
    strTag();
    strTag();
    dblTag();
    dblTag();
    dblTag();
  } catch {
    return null;
  }

  const records: Rec[] = [];
  let complete = false;
  try {
    while (pos < data.length && records.length < MAX_RECORDS) {
      const typeParts: string[] = [];
      let name = '';
      let named = false;
      const toks: Tok[] = [];
      let done = false;
      while (!done) {
        if (toks.length > MAX_TOKENS_PER_RECORD) throw new RangeError('record too long');
        const tag = u8();
        switch (tag) {
          case T.INT:
          case T.ENUM:
            toks.push({ t: 'i', v: i32() });
            break;
          case T.DOUBLE:
          case T.DOUBLE17:
            toks.push({ t: 'd', v: f64() });
            break;
          case T.STR:
            toks.push({ t: 's', v: str(u8()) });
            break;
          case T.STR2: {
            need(2);
            const n = dv.getUint16(pos, true);
            pos += 2;
            toks.push({ t: 's', v: str(n) });
            break;
          }
          case T.STR3:
          case T.LITERAL:
            toks.push({ t: 's', v: str(i32()) });
            break;
          case T.TRUE:
            toks.push({ t: 'b', v: true });
            break;
          case T.FALSE:
            toks.push({ t: 'b', v: false });
            break;
          case T.POINTER:
            toks.push({ t: 'p', v: i32() });
            break;
          case T.TYPE_EX:
            typeParts.push(str(u8()));
            break;
          case T.TYPE: {
            typeParts.push(str(u8()));
            const nm = typeParts.join('-');
            typeParts.length = 0;
            // أول نوع في السجل هو اسمه؛ ما بعده أسماء أنواع فرعية داخل البيانات (تبقى نصوصًا)
            if (!named) {
              name = nm;
              named = true;
              // علامة نهاية البيانات بلا رموز ولا علامة نهاية سجل: انتهينا بنجاح
              if (/^(End|Begin)-of-/.test(nm)) done = true;
            } else toks.push({ t: 's', v: nm });
            break;
          }
          case T.LOC:
          case T.DIR:
            toks.push({ t: 'v', v: [f64(), f64(), f64()] });
            break;
          case T.SUB_START:
          case T.SUB_END:
            break;
          case T.END:
            done = true;
            break;
          default:
            // وسم غير معروف: لا نعرف طول ما بعده فنتوقف ونُبلغ أن القراءة ناقصة
            return records.length ? { records, complete: false } : null;
        }
      }
      // علامة نهاية البيانات (أو بدء سجل التاريخ): ما بعدها ليس هندسة
      if (/^(End|Begin)-of-/.test(name)) {
        complete = true;
        break;
      }
      records.push({ name, data: toks });
    }
  } catch {
    // بيانات مبتورة أو سجل شاذّ: نكتفي بما قُرئ ونُبلغ أنه ناقص
  }
  return { records, complete };
}

type V3 = [number, number, number];

const MAX_EDGE_POINTS = 4096;

/**
 * يستخرج الحواف مصفوفات خطوط ثلاثية الأبعاد (x,y,z متتابعة) مع تطبيق تحويل الجسم.
 * منحنى مستقيم أو قطع ناقص/دائرة يُرسم بدقة؛ ما عداهما (splines…) يُرسم وترًا بين رأسي الحافة.
 */
export function sabWireframe(data: Uint8Array): number[][] | null {
  return sabWireframeEx(data)?.wires ?? null;
}

export interface SabWireframe {
  wires: number[][];
  /** القراءة توقفت قبل علامة النهاية (تلف/بتر/سقف): قد تنقص حواف. */
  partial: boolean;
  /** حواف منحنية معقدة رُسمت وترًا، أو أجسام متعددة بتحويل واحد: الشكل تقريبي. */
  approx: boolean;
  /** للتشخيص: هل طُبّق تحويل جسم، وعدد الأجسام. */
  hasTransform: boolean;
  bodies: number;
}

/** كما sabWireframe مع تفصيل مدى اكتمال القراءة ودقة الرسم (للتقرير الصادق). */
export function sabWireframeEx(data: Uint8Array): SabWireframe | null {
  const read = readSab(data);
  if (!read || read.records.length === 0) return null;
  const recs = read.records;
  let approx = false;

  // كل سجل: [attr ptr, id int, ...data]؛ نحذف أول رمزين
  const body = (r: Rec): Tok[] => (r.data.length >= 2 && r.data[0]?.t === 'p' && r.data[1]?.t === 'i' ? r.data.slice(2) : r.data);
  const ptrs = (toks: Tok[]): number[] => toks.filter((x): x is { t: 'p'; v: number } => x.t === 'p').map((x) => x.v);
  const dbls = (toks: Tok[]): number[] => toks.filter((x): x is { t: 'd'; v: number } => x.t === 'd').map((x) => x.v);
  const vecs = (toks: Tok[]): Array<[number, number, number]> =>
    toks.filter((x): x is { t: 'v'; v: [number, number, number] } => x.t === 'v').map((x) => x.v);

  const pointOf = (vertexIdx: number): [number, number, number] | null => {
    const v = recs[vertexIdx];
    if (!v || v.name !== 'vertex') return null;
    const ps = ptrs(body(v));
    const pr = recs[ps[ps.length - 1] ?? -1];
    if (!pr || pr.name !== 'point') return null;
    return vecs(body(pr))[0] ?? null;
  };

  // تحويل الجسم (matrix صفوف 3×3 ثم الإزاحة): p' = p·R + t
  let M: number[] | null = null;
  let bodies = 0;
  for (const r of recs) {
    if (r.name !== 'body') continue;
    if (++bodies > 1) {
      // أكثر من جسم بتحويلات قد تختلف: نطبّق تحويل الأول على الكل فيكون الرسم تقريبيًا
      approx = true;
      continue;
    }
    const tp = ptrs(body(r));
    const tr = recs[tp[tp.length - 1] ?? -1];
    if (tr && tr.name === 'transform') {
      const tb = body(tr);
      const tv = vecs(tb);
      const lit = tb.find((x) => x.t === 's');
      if (tv.length >= 4) {
        // الصيغة الثنائية: ثلاثة متجهات صفوف ثم الإزاحة
        const [r0, r1, r2, tt] = tv as [V3, V3, V3, V3];
        M = [...r0, ...r1, ...r2, ...tt];
      } else if (lit && lit.t === 's') {
        // الصيغة النصية: 12 رقمًا (3 صفوف ثم الإزاحة) وما بعدها تلميحات
        const nums = lit.v.trim().split(/\s+/).slice(0, 12).map(Number);
        if (nums.length === 12) M = nums;
      }
      // تحويل موجود لكن غير مفهوم أو غير منتهٍ: رسمه بلا تحويل يضعه في مكان خاطئ، فنرفض الجسم
      if (!M || !M.every(Number.isFinite)) return null;
    }
  }
  const apply = (x: number, y: number, z: number): [number, number, number] =>
    M
      ? [
          x * (M[0] as number) + y * (M[3] as number) + z * (M[6] as number) + (M[9] as number),
          x * (M[1] as number) + y * (M[4] as number) + z * (M[7] as number) + (M[10] as number),
          x * (M[2] as number) + y * (M[5] as number) + z * (M[8] as number) + (M[11] as number),
        ]
      : [x, y, z];

  const wires: number[][] = [];
  for (const r of recs) {
    if (r.name !== 'edge') continue;
    const b = body(r);
    const ps = ptrs(b);
    const ds = dbls(b);
    // [pattern, start_vertex, end_vertex, coedge, curve] و[start_param, end_param]
    const sv = ps[1];
    const ev = ps[2];
    const curveRec = recs[ps[4] ?? -1];
    const a = sv !== undefined ? pointOf(sv) : null;
    const z = ev !== undefined ? pointOf(ev) : null;
    let raw: number[] | null = null;

    if (curveRec && curveRec.name === 'ellipse-curve' && ds.length >= 2) {
      const cb = body(curveRec);
      const vs = vecs(cb);
      const ratio = dbls(cb)[0];
      raw = ellipseArc(vs[0], vs[1], vs[2], ratio, ds[0] as number, ds[1] as number, a, z);
    }
    if (!raw && a && z) {
      raw = [a[0], a[1], a[2], z[0], z[1], z[2]];
      // وتر بدل منحنى حقيقي (spline أو قطع ناقص لم يُتحقق منه)؛ المستقيم وحده دقيق
      if (curveRec && curveRec.name !== 'straight-curve') approx = true;
    }
    if (!raw || !raw.every(Number.isFinite)) {
      approx = true; // حافة تعذّر قراءتها: الهيكل ناقص
      continue;
    }
    const out: number[] = [];
    for (let i = 0; i + 2 < raw.length; i += 3) {
      const p = apply(raw[i] as number, raw[i + 1] as number, raw[i + 2] as number);
      out.push(p[0], p[1], p[2]);
    }
    wires.push(out);
  }
  return { wires, partial: !read.complete, approx, hasTransform: M !== null, bodies };
}

/**
 * قوس قطع ناقص (أو دائرة) بين معاملين؛ يُرفض (null) إن لم تطابق نهايتاه رأسَي الحافة المعروفين،
 * فيُرسم وترًا بدل قوس خاطئ إن اختلف فهمنا لتخطيط السجل في ملف غريب.
 */
function ellipseArc(
  center: V3 | undefined,
  normal: V3 | undefined,
  major: V3 | undefined,
  ratio: number | undefined,
  t0: number,
  t1: number,
  a: V3 | null,
  z: V3 | null,
): number[] | null {
  if (!center || !normal || !major || ratio === undefined || !(ratio > 0)) return null;
  const lo = Math.min(t0, t1);
  let hi = Math.max(t0, t1);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi - lo > Math.PI * 2 + 1e-9) hi = lo + Math.PI * 2;
  const span = hi - lo;
  if (!(span > 0)) return null;
  // المحور الصغير = normal × major × ratio
  const minor: V3 = [
    (normal[1] * major[2] - normal[2] * major[1]) * ratio,
    (normal[2] * major[0] - normal[0] * major[2]) * ratio,
    (normal[0] * major[1] - normal[1] * major[0]) * ratio,
  ];
  const at = (t: number): V3 => {
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [
      center[0] + major[0] * c + minor[0] * s,
      center[1] + major[1] * c + minor[1] * s,
      center[2] + major[2] * c + minor[2] * s,
    ];
  };
  const tol = 1e-4 * Math.max(Math.hypot(major[0], major[1], major[2]), 1e-9);
  const near = (p: V3, q: V3 | null): boolean => q !== null && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= tol;
  const p0 = at(lo);
  const p1 = at(hi);
  if (a && z) {
    const ok = (near(p0, a) && near(p1, z)) || (near(p0, z) && near(p1, a));
    if (!ok) return null;
  }
  const n = Math.min(MAX_EDGE_POINTS, Math.max(6, Math.ceil((span / (Math.PI * 2)) * 72)));
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = at(lo + (span * i) / n);
    pts.push(p[0], p[1], p[2]);
  }
  return pts;
}
