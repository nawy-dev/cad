/**
 * مرمِّز SAB صغير للاختبارات: يبني بيانات ASM اصطناعية (مجسم/حواف/منحنيات) بالتنسيق نفسه الذي
 * يقرؤه src/core/acis/sab.ts (تنسيق ezdxf.acis)، كي نختبر ما لا تغطيه العيّنات الحقيقية (قطع ناقص، تحويل).
 */

export type SabTok =
  | { p: number }
  | { i: number }
  | { d: number }
  | { loc: [number, number, number] }
  | { dir: [number, number, number] }
  | { b: boolean }
  | { s: string }
  | { lit: string };

export interface SabRec {
  name: string;
  toks: SabTok[];
}

class W {
  bytes: number[] = [];
  u8(v: number): void {
    this.bytes.push(v & 255);
  }
  i32(v: number): void {
    const b = new DataView(new ArrayBuffer(4));
    b.setInt32(0, v, true);
    for (let i = 0; i < 4; i++) this.u8(b.getUint8(i));
  }
  f64(v: number): void {
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.u8(b.getUint8(i));
  }
  str(v: string): void {
    for (let i = 0; i < v.length; i++) this.u8(v.charCodeAt(i));
  }
}

function writeType(w: W, name: string): void {
  const parts = name.split('-');
  parts.forEach((p, i) => {
    w.u8(i === parts.length - 1 ? 0x0d : 0x0e);
    w.u8(p.length);
    w.str(p);
  });
}

/** ترويسة SAB فقط (بلا سجلات ولا علامة نهاية) لبناء بيانات شاذّة يدويًا. */
export function sabHeaderBytes(): number[] {
  const w = new W();
  writeHeader(w);
  return w.bytes;
}

function writeHeader(w: W): void {
  w.str('ASM BinaryFile4');
  w.i32(22300);
  w.i32(0);
  w.i32(1);
  w.i32(4);
  for (const s of ['Autodesk AutoCAD', 'ASM 223.0.1.1930 NT', 'Mon Dec 07 08:00:00 2026']) {
    w.u8(0x07);
    w.u8(s.length);
    w.str(s);
  }
  for (const d of [1, 1e-6, 1e-10]) {
    w.u8(0x06);
    w.f64(d);
  }
}

export function encodeSab(records: SabRec[]): Uint8Array {
  const w = new W();
  writeHeader(w);
  for (const r of records) {
    writeType(w, r.name);
    for (const t of r.toks) {
      if ('p' in t) {
        w.u8(0x0c);
        w.i32(t.p);
      } else if ('i' in t) {
        w.u8(0x04);
        w.i32(t.i);
      } else if ('d' in t) {
        w.u8(0x06);
        w.f64(t.d);
      } else if ('loc' in t || 'dir' in t) {
        w.u8('loc' in t ? 0x13 : 0x14);
        for (const c of 'loc' in t ? t.loc : t.dir) w.f64(c);
      } else if ('b' in t) {
        w.u8(t.b ? 0x0a : 0x0b);
      } else if ('s' in t) {
        w.u8(0x07);
        w.u8(t.s.length);
        w.str(t.s);
      } else {
        w.u8(0x12);
        w.i32(t.lit.length);
        w.str(t.lit);
      }
    }
    w.u8(0x11);
  }
  // علامة نهاية البيانات كما في الملفات الحقيقية: بلا علامة نهاية سجل
  for (const part of ['End', 'of', 'ASM']) {
    w.u8(0x0e);
    w.u8(part.length);
    w.str(part);
  }
  w.u8(0x0d);
  w.u8(4);
  w.str('data');
  return Uint8Array.from(w.bytes);
}

type V3 = [number, number, number];

export interface SabEdgeSpec {
  /** فهرسا رأسي الحافة في قائمة الرؤوس. */
  a: number;
  z: number;
  /** اسم سجل منحنى غير مستقيم (مثل intcurve-curve) يُرسم وترًا ويجعل الرسم تقريبيًا. */
  curveName?: string;
  /** حافة قطع ناقص بدل المستقيم: معاملا البداية والنهاية والمنحنى. */
  ellipse?: { center: V3; normal: V3; major: V3; ratio: number; t0: number; t1: number };
}

export interface SabSolidSpec {
  vertices: V3[];
  edges: SabEdgeSpec[];
  /** عدد أجسام إضافية فارغة بعد الأول (لاختبار الأجسام المتعددة). */
  extraBodies?: number;
  /** تحويل الجسم: ثلاثة صفوف + إزاحة (صيغة المتجهات) أو نص حرفي (الصيغة النصية). */
  transform?: { rows: [V3, V3, V3]; t: V3; asLiteral?: boolean };
}

/** يبني جسمًا بسيطًا: body ← transform? ثم نقاط ورؤوس ومنحنيات وحواف (بلا أوجه: يكفي للهيكل السلكي). */
export function buildSab(spec: SabSolidSpec): Uint8Array {
  const recs: SabRec[] = [];
  const push = (r: SabRec): number => recs.push(r) - 1;
  push({ name: 'asmheader', toks: [{ p: -1 }, { i: -1 }, { s: '223.0.1.1930' }] });
  const bodyIx = push({ name: 'body', toks: [] });
  let transformIx = -1;
  if (spec.transform) {
    const { rows, t, asLiteral } = spec.transform;
    transformIx = push({
      name: 'transform',
      toks: asLiteral
        ? [{ p: -1 }, { i: -1 }, { lit: [...rows.flat(), ...t, 1, 0, 0, 0].join(' ') }]
        : [{ p: -1 }, { i: -1 }, { dir: rows[0] }, { dir: rows[1] }, { dir: rows[2] }, { loc: t }, { d: 1 }, { b: false }, { b: false }, { b: false }],
    });
  }
  recs[bodyIx]!.toks = [{ p: -1 }, { i: -1 }, { p: -1 }, { p: -1 }, { p: -1 }, { p: transformIx }];
  for (let i = 0; i < (spec.extraBodies ?? 0); i++) push({ name: 'body', toks: [{ p: -1 }, { i: -1 }, { p: -1 }, { p: -1 }, { p: -1 }, { p: -1 }] });

  const vertexIx: number[] = [];
  for (const v of spec.vertices) {
    const pt = push({ name: 'point', toks: [{ p: -1 }, { i: -1 }, { p: -1 }, { loc: v }] });
    vertexIx.push(push({ name: 'vertex', toks: [{ p: -1 }, { i: -1 }, { p: -1 }, { p: -1 }, { i: 1 }, { p: pt }] }));
  }
  for (const e of spec.edges) {
    let curveIx = -1;
    if (e.ellipse) {
      const c = e.ellipse;
      curveIx = push({
        name: 'ellipse-curve',
        toks: [{ p: -1 }, { i: -1 }, { p: -1 }, { loc: c.center }, { dir: c.normal }, { dir: c.major }, { d: c.ratio }, { b: false }, { b: false }],
      });
    } else {
      curveIx = push({
        name: e.curveName ?? 'straight-curve',
        toks: [{ p: -1 }, { i: -1 }, { p: -1 }, { loc: spec.vertices[e.a]! }, { dir: [1, 0, 0] }, { b: false }, { b: false }],
      });
    }
    push({
      name: 'edge',
      toks: [
        { p: -1 },
        { i: -1 },
        { p: -1 },
        { p: vertexIx[e.a]! },
        { d: e.ellipse ? e.ellipse.t0 : 0 },
        { p: vertexIx[e.z]! },
        { d: e.ellipse ? e.ellipse.t1 : 1 },
        { p: -1 },
        { p: curveIx },
        { b: false },
        { s: 'unknown' },
      ],
    });
  }
  return encodeSab(recs);
}

/** صندوق متوازي المستطيلات: ثمانية رؤوس واثنتا عشرة حافة. */
export function boxSpec(w: number, d: number, h: number): SabSolidSpec {
  const vertices: V3[] = [
    [0, 0, 0],
    [w, 0, 0],
    [w, d, 0],
    [0, d, 0],
    [0, 0, h],
    [w, 0, h],
    [w, d, h],
    [0, d, h],
  ];
  const edges: SabEdgeSpec[] = [];
  for (let i = 0; i < 4; i++) {
    edges.push({ a: i, z: (i + 1) % 4 }); // سفلية
    edges.push({ a: 4 + i, z: 4 + ((i + 1) % 4) }); // علوية
    edges.push({ a: i, z: 4 + i }); // رأسية
  }
  return { vertices, edges };
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

export function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
