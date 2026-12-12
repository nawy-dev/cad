import { describe, expect, it } from 'vitest';
import { decodeAsm, extractAsmChunks } from '../src/core/acis/acds';
import { readSabRecords, sabWireframe, sabWireframeEx } from '../src/core/acis/sab';
import { ACIS_LIMITS, parseDxf } from '../src/core/dxf/parser';
import { tokenize } from '../src/core/dxf/tokenizer';
import { buildReport } from '../src/core/diagnostics';
import { buildScene } from '../src/core/scene/build';
import { ASM_REGION_BBOX, ASM_REGION_HEX } from './fixtures/asm-region';
import { dxf, g, rec, section } from './helpers';
import { boxSpec, buildSab, fromHex, sabHeaderBytes, toHex } from './sab-helper';

const bboxOf = (wires: number[][]) => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const w of wires) {
    for (let i = 0; i + 2 < w.length; i += 3) {
      xs.push(w[i] as number);
      ys.push(w[i + 1] as number);
    }
  }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

/** قسم ACDSDATA بسجلات ASM_Data (مقبض ← بايتات) كما يكتبه LibreDWG. */
function acdsSection(entries: Array<[string, Uint8Array]>): string {
  return section(
    'ACDSDATA',
    g(70, 2),
    g(71, 2),
    rec('ACDSRECORD', [90, 0], [2, 'AcDbDs::ID'], [280, 10], [320, '22'], [2, 'Thumbnail_Data'], [280, 15], [94, 4], [310, '89504E47']),
    ...entries.map(([h, bytes]) => {
      const hex = toHex(bytes);
      const chunks: Array<[number, string]> = [];
      for (let i = 0; i < hex.length; i += 128) chunks.push([310, hex.slice(i, i + 128)]);
      return rec('ACDSRECORD', [90, 1], [2, 'AcDbDs::ID'], [280, 10], [320, h], [2, 'ASM_Data'], [280, 15], [94, bytes.length], ...chunks);
    }),
  );
}

const solidRec = (type: string, handle: string, layer = 'SOL', ...extra: Array<[number, string | number]>) =>
  rec(type, [5, handle], [8, layer], [100, 'AcDbEntity'], ...extra, [100, 'AcDb3dSolid']);

describe('قارئ SAB: بيانات حقيقية', () => {
  it('REGION حقيقي (example_2018): أربع حواف وحدود مطابقة لما يقرؤه ezdxf', () => {
    const wires = sabWireframe(fromHex(ASM_REGION_HEX));
    expect(wires).not.toBeNull();
    expect(wires).toHaveLength(4);
    for (const w of wires as number[][]) expect(w).toHaveLength(6); // مستقيمة: نقطتان
    const b = bboxOf(wires as number[][]);
    expect(b.minX).toBeCloseTo(ASM_REGION_BBOX.minX, 6);
    expect(b.maxX).toBeCloseTo(ASM_REGION_BBOX.maxX, 6);
    expect(b.minY).toBeCloseTo(ASM_REGION_BBOX.minY, 6);
    expect(b.maxY).toBeCloseTo(ASM_REGION_BBOX.maxY, 6);
  });

  it('REGION الحقيقي مقروء كاملًا ودقيقًا (لا partial ولا approx)', () => {
    const r = sabWireframeEx(fromHex(ASM_REGION_HEX));
    expect(r?.partial).toBe(false);
    expect(r?.approx).toBe(false);
  });

  it('أسماء السجلات والمؤشرات تُقرأ كما في ezdxf', () => {
    const recs = readSabRecords(fromHex(ASM_REGION_HEX)) as NonNullable<ReturnType<typeof readSabRecords>>;
    const hist: Record<string, number> = {};
    for (const r of recs) hist[r.name] = (hist[r.name] ?? 0) + 1;
    expect(hist).toMatchObject({ body: 1, lump: 1, shell: 1, face: 1, loop: 1, coedge: 4, edge: 4, vertex: 4, point: 4 });
    expect(hist['plane-surface']).toBe(1);
    expect(hist['straight-curve']).toBe(4);
  });
});

describe('قارئ SAB: هندسة اصطناعية', () => {
  it('صندوق: اثنتا عشرة حافة بإحداثيات الرؤوس', () => {
    const wires = sabWireframe(buildSab(boxSpec(2, 1, 3))) as number[][];
    expect(wires).toHaveLength(12);
    expect(bboxOf(wires)).toEqual({ minX: 0, maxX: 2, minY: 0, maxY: 1 });
  });

  const ROT: [[number, number, number], [number, number, number], [number, number, number]] = [
    [0, 1, 0],
    [-1, 0, 0],
    [0, 0, 1],
  ];

  it('تحويل الجسم بصيغة المتجهات: دوران 90° وإزاحة (p·R + t)', () => {
    const wires = sabWireframe(buildSab({ ...boxSpec(1, 1, 1), transform: { rows: ROT, t: [10, 20, 0] } })) as number[][];
    // (1,0,0) ← (0,1,0)+t = (10,21,0) و(0,1,0) ← (-1,0,0)+t = (9,20,0)
    const b = bboxOf(wires);
    expect(b.minX).toBeCloseTo(9);
    expect(b.maxX).toBeCloseTo(10);
    expect(b.minY).toBeCloseTo(20);
    expect(b.maxY).toBeCloseTo(21);
  });

  it('تحويل الجسم بالصيغة النصية يعطي النتيجة نفسها', () => {
    const viaVec = bboxOf(sabWireframe(buildSab({ ...boxSpec(1, 1, 1), transform: { rows: ROT, t: [10, 20, 0] } })) as number[][]);
    const viaLit = bboxOf(sabWireframe(buildSab({ ...boxSpec(1, 1, 1), transform: { rows: ROT, t: [10, 20, 0], asLiteral: true } })) as number[][]);
    expect(viaLit).toEqual(viaVec);
  });

  it('حافة قطع ناقص (نصف دائرة): نقاط على المحيط ونهايتاها عند الرأسين', () => {
    const r = 5;
    const spec = {
      vertices: [[1 + r, 2, 0], [1 - r, 2, 0]] as [number, number, number][],
      edges: [{ a: 0, z: 1, ellipse: { center: [1, 2, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], major: [r, 0, 0] as [number, number, number], ratio: 1, t0: 0, t1: Math.PI } }],
    };
    const wires = sabWireframe(buildSab(spec)) as number[][];
    expect(wires).toHaveLength(1);
    const w = wires[0] as number[];
    expect(w.length / 3).toBeGreaterThan(20);
    for (let i = 0; i + 2 < w.length; i += 3) {
      expect(Math.hypot((w[i] as number) - 1, (w[i + 1] as number) - 2)).toBeCloseTo(r, 6);
    }
    expect(w[0]).toBeCloseTo(6);
    expect(w[w.length - 3]).toBeCloseTo(-4);
    // منتصف القوس فوق المركز (y موجب لأن الاتجاه الصغير = normal × major)
    const mid = Math.floor(w.length / 3 / 2) * 3;
    expect(w[mid + 1]).toBeGreaterThan(2 + r - 0.05);
  });

  it('قطع ناقص غير متطابق مع الرأسين يُرسم وترًا لا قوسًا خاطئًا', () => {
    const r = 5;
    const spec = {
      vertices: [[1 + r, 2, 0], [100, 100, 0]] as [number, number, number][],
      edges: [{ a: 0, z: 1, ellipse: { center: [1, 2, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], major: [r, 0, 0] as [number, number, number], ratio: 1, t0: 0, t1: Math.PI } }],
    };
    const w = (sabWireframe(buildSab(spec)) as number[][])[0] as number[];
    expect(w).toEqual([6, 2, 0, 100, 100, 0]);
  });

  it('دائرة كاملة (رأس واحد): مغلقة ومتصلة', () => {
    const spec = {
      vertices: [[3, 0, 0]] as [number, number, number][],
      edges: [{ a: 0, z: 0, ellipse: { center: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], major: [3, 0, 0] as [number, number, number], ratio: 1, t0: 0, t1: Math.PI * 2 } }],
    };
    const w = (sabWireframe(buildSab(spec)) as number[][])[0] as number[];
    expect(w.length / 3).toBeGreaterThanOrEqual(72);
    expect(w[0]).toBeCloseTo(w[w.length - 3] as number, 9);
    expect(w[1]).toBeCloseTo(w[w.length - 2] as number, 9);
  });

  it('بيانات تالفة أو مبتورة لا ترمي استثناء', () => {
    expect(sabWireframe(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(sabWireframe(new Uint8Array(0))).toBeNull();
    const good = buildSab(boxSpec(1, 1, 1));
    for (const cut of [20, 40, 100, good.length >> 1, good.length - 5]) {
      expect(() => sabWireframe(good.subarray(0, cut))).not.toThrow();
    }
    const junk = good.slice();
    for (let i = 60; i < junk.length; i += 7) junk[i] = 0xff;
    expect(() => sabWireframe(junk)).not.toThrow();
  });
});

describe('ACDSDATA: الاستخراج', () => {
  const bytes = buildSab(boxSpec(1, 1, 1));

  it('يستخرج سجلات ASM_Data فقط بمقبضها بأحرف كبيرة', () => {
    const text = dxf(acdsSection([['2e1', bytes]]));
    const t = tokenize(text);
    expect(t.acds).toBeDefined();
    const m = extractAsmChunks(t.acds as string);
    expect([...m.keys()]).toEqual(['2E1']); // Thumbnail_Data مُهمل
    expect(decodeAsm(m.get('2E1') as never)).toEqual(bytes);
  });

  it('أول سجل لمقبض مكرر هو المعتمد', () => {
    const other = buildSab(boxSpec(9, 9, 9));
    const m = extractAsmChunks((tokenize(dxf(acdsSection([['A', bytes], ['A', other]]))).acds) as string);
    expect(decodeAsm(m.get('A') as never)).toEqual(bytes);
  });

  it('يتحمل نهايات أسطر CRLF', () => {
    const text = dxf(acdsSection([['B', bytes]])).replace(/\n/g, '\r\n');
    const m = extractAsmChunks((tokenize(text).acds) as string);
    expect(decodeAsm(m.get('B') as never)).toEqual(bytes);
  });

  it('سداسي تالف أو حجم مبالغ فيه يعيد null', () => {
    expect(decodeAsm({ size: 4, chunks: ['ZZ00'] })).toBeNull();
    expect(decodeAsm({ size: 0, chunks: [] })).toBeNull();
  });

  it('ملف بلا ACDSDATA: لا نص ولا خطأ', () => {
    expect(tokenize(dxf(section('ENTITIES'))).acds).toBeUndefined();
  });
});

describe('المحلل والمشهد: مجسمات ACIS هيكلًا سلكيًا', () => {
  const box = buildSab(boxSpec(4, 2, 3));

  it('3DSOLID بمقبض موجود يصير كيان ACIS ويُحصى «هيكل سلكي» لا «غير مدعوم»', () => {
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', '2E1')), acdsSection([['2E1', box]])));
    expect(doc.entities).toHaveLength(1);
    const e = doc.entities[0] as Extract<(typeof doc.entities)[number], { type: 'ACIS' }>;
    expect(e.type).toBe('ACIS');
    expect(e.kind).toBe('3DSOLID');
    expect(e.layer).toBe('SOL');
    // الإسقاط على XY: السفلية والعلوية متطابقة والرأسية نقطة ← أربع حواف فقط
    expect(e.wires).toHaveLength(4);
    expect(doc.unsupported['3DSOLID(wireframe)']).toBe(1);
    expect(doc.unsupported['3DSOLID']).toBeUndefined();
  });

  it('مقبض غير موجود في ACDSDATA يبقى «غير مرسوم» كما كان', () => {
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'FFF')), acdsSection([['2E1', box]])));
    expect(doc.entities).toHaveLength(0);
    expect(doc.unsupported['3DSOLID']).toBe(1);
    expect(doc.unsupported['3DSOLID(wireframe)']).toBeUndefined();
  });

  it('بلا قسم ACDSDATA أصلًا: غير مرسوم ولا خطأ', () => {
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('REGION', '10'))));
    expect(doc.unsupported['REGION']).toBe(1);
    expect(doc.entities).toHaveLength(0);
  });

  it('REGION حقيقي يُرسم أربعة مسارات داخل كتلة مُدرجة مع إزاحة الإدراج', () => {
    const real = fromHex(ASM_REGION_HEX);
    const blocks = section(
      'BLOCKS',
      rec('BLOCK', [8, '0'], [2, 'FIT'], [70, 0], [10, 0], [20, 0]),
      solidRec('REGION', '176', 'FITTING'),
      rec('ENDBLK', [8, '0']),
    );
    const text = dxf(blocks, section('ENTITIES', rec('INSERT', [8, '0'], [2, 'FIT'], [10, 1000], [20, -500])), acdsSection([['176', real]]));
    const scene = buildScene(parseDxf(text));
    const paths = scene.batches.flatMap((b) => b.paths);
    expect(paths).toHaveLength(4);
    const minX = Math.min(...paths.map((p) => p.minX));
    const maxY = Math.max(...paths.map((p) => p.maxY));
    expect(minX).toBeCloseTo(ASM_REGION_BBOX.minX + 1000, 4);
    expect(maxY).toBeCloseTo(ASM_REGION_BBOX.maxY - 500, 4);
    expect(scene.batches.some((b) => b.layer === 'FITTING')).toBe(true);
  });

  it('لا يتسرب نص ACDSDATA بين مستندين متتاليين', () => {
    parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', '2E1')), acdsSection([['2E1', box]])));
    const second = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', '2E1'))));
    expect(second.entities).toHaveLength(0);
    expect(second.unsupported['3DSOLID']).toBe(1);
  });

  it('الحصيلة تفرّق أسباب عدم الرسم وتظهر في التقرير التشخيصي', () => {
    const text = dxf(
      section(
        'ENTITIES',
        solidRec('3DSOLID', '2E1'),
        solidRec('3DSOLID', 'ABC'), // مقبض مفقود
        rec('3DSOLID', [8, 'SOL']), // بلا مقبض
        solidRec('REGION', 'BAD'), // مقبض بلا سجل ASM
      ),
      acdsSection([['2E1', box]]),
    );
    const doc = parseDxf(text); // مقبض BAD بلا سجل ASM
    const ac = doc.parseInfo?.acis;
    expect(ac).toBeDefined();
    expect(ac).toMatchObject({ resolved: 1, wires: 4, missing: 2, noHandle: 1, failed: 0, empty: 0, noAcds: 0, records: 1 });
    expect(ac?.missingSamples).toEqual(['ABC', 'BAD']);
    const report = buildReport({
      name: 'a.dxf',
      bytes: 1,
      timings: { read: 1, total: 5 },
      unsupported: doc.unsupported,
      parseInfo: doc.parseInfo,
      device: {},
    });
    expect(report).toContain('acis: acds ');
    expect(report).toContain('drawn 1 (4 edges, partial 0, approx 0)');
    expect(report).toContain('missing 2 [ABC,BAD]');
  });

  it('بيانات ASM لا تُفهم تُحصى failed ولا تُرسم', () => {
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', '2E1')), acdsSection([['2E1', new Uint8Array([9, 9, 9, 9, 9, 9])]])));
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 0, failed: 1 });
    expect(doc.unsupported['3DSOLID']).toBe(1);
  });

  it('جسم بلا حواف (كرة) يُحصى empty ويبقى غير مرسوم', () => {
    const sphere = buildSab({ vertices: [], edges: [] });
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'S1')), acdsSection([['S1', sphere]])));
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 0, empty: 1 });
    expect(doc.unsupported['3DSOLID']).toBe(1);
  });
});

describe('ACIS: بيانات خبيثة وحدود الصدق', () => {
  const ty = (name: string): number[] => [0x0d, name.length, ...[...name].map((c) => c.charCodeAt(0))];
  const i32le = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];

  it('طول سلسلة سالب لا يجمّد القارئ (كان حلقة لا نهائية)', () => {
    for (const tag of [0x12, 0x09]) {
      const bytes = Uint8Array.from([...sabHeaderBytes(), ...ty('body'), tag, ...i32le(-5), 0x11]);
      const t0 = Date.now();
      const r = sabWireframeEx(bytes);
      expect(Date.now() - t0).toBeLessThan(2000);
      expect(r === null || r.partial).toBe(true);
    }
  });

  it('طول سلسلة أكبر من الباقي يُعامل كبتر لا كخطأ', () => {
    const bytes = Uint8Array.from([...sabHeaderBytes(), ...ty('body'), 0x12, ...i32le(0x7fffffff), 0x11]);
    expect(() => sabWireframeEx(bytes)).not.toThrow();
  });

  it('سجل بملايين الرموز يتوقف عند سقف الرموز ويُعلَن مقتطعًا', () => {
    const flood = new Uint8Array(2_000_000).fill(0x0a); // TRUE متكررة
    const bytes = Uint8Array.from([...sabHeaderBytes(), ...ty('body'), ...flood]);
    const r = readSabRecords(bytes);
    // لا يخزن أكثر من سقف الرموز: لا سجل مكتمل
    expect(r === null || r.length === 0).toBe(true);
    expect(sabWireframeEx(bytes)).toBeNull();
  });

  it('وسم غير معروف يوقف القراءة ويجعل النتيجة partial مع الحواف المقروءة قبله', () => {
    const good = buildSab(boxSpec(1, 1, 1));
    // نُدخل وسمًا غير معروف (0x7e) قبل علامة النهاية: بعد آخر سجل حافة
    const cut = good.length - 20; // علامة النهاية End-of-ASM-data = 5+4+5+6 بايتًا
    const bad = Uint8Array.from([...good.subarray(0, cut), 0x7e, ...good.subarray(cut)]);
    const r = sabWireframeEx(bad);
    expect(r?.partial).toBe(true);
    expect(r?.wires).toHaveLength(12);
    expect(sabWireframeEx(good)?.partial).toBe(false);
  });

  it('بيانات مبتورة قبل علامة النهاية تُعلن partial', () => {
    const good = buildSab(boxSpec(1, 1, 1));
    const r = sabWireframeEx(good.subarray(0, good.length - 20));
    expect(r?.partial).toBe(true);
  });

  it('تحويل NaN يرفض الجسم بدل رسمه في مكان خاطئ', () => {
    const rows: [[number, number, number], [number, number, number], [number, number, number]] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    expect(sabWireframe(buildSab({ ...boxSpec(1, 1, 1), transform: { rows, t: [Number.NaN, 0, 0] } }))).toBeNull();
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'N1')), acdsSection([['N1', buildSab({ ...boxSpec(1, 1, 1), transform: { rows, t: [Number.NaN, 0, 0] } })]])));
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 0, failed: 1 });
    expect(doc.unsupported['3DSOLID']).toBe(1);
  });

  it('أجسام متعددة في بيانات واحدة: الرسم تقريبي', () => {
    expect(sabWireframeEx(buildSab({ ...boxSpec(1, 1, 1), extraBodies: 1 }))?.approx).toBe(true);
    expect(sabWireframeEx(buildSab(boxSpec(1, 1, 1)))?.approx).toBe(false);
  });

  it('حافة منحنية معقدة تُرسم وترًا وتُعلَن approx في الحصيلة', () => {
    const spec = { vertices: [[0, 0, 0], [10, 5, 0]] as [number, number, number][], edges: [{ a: 0, z: 1, curveName: 'intcurve-curve' }] };
    const r = sabWireframeEx(buildSab(spec));
    expect(r?.wires).toEqual([[0, 0, 0, 10, 5, 0]]);
    expect(r?.approx).toBe(true);
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'C1')), acdsSection([['C1', buildSab(spec)]])));
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 1, approx: 1, partial: 0 });
  });

  it('بيانات مقتطعة تُحصى partial في الحصيلة (لا نجاحًا كاملًا صامتًا)', () => {
    const good = buildSab(boxSpec(1, 1, 1));
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'P1')), acdsSection([['P1', good.subarray(0, good.length - 20)]])));
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 1, partial: 1 });
  });

  it('دائرتان متطابقتان في المسقط (أسطوانة) تُرسمان مرة واحدة', () => {
    const R = 7;
    const cyl = buildSab({
      vertices: [[R, 0, 0], [R, 0, 5]],
      edges: [
        { a: 0, z: 0, ellipse: { center: [0, 0, 0], normal: [0, 0, 1], major: [R, 0, 0], ratio: 1, t0: 0, t1: Math.PI * 2 } },
        { a: 1, z: 1, ellipse: { center: [0, 0, 5], normal: [0, 0, 1], major: [R, 0, 0], ratio: 1, t0: 0, t1: Math.PI * 2 } },
        { a: 0, z: 1 },
      ],
    });
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'Y1')), acdsSection([['Y1', cyl]])));
    const e = doc.entities[0] as Extract<(typeof doc.entities)[number], { type: 'ACIS' }>;
    expect(e.wires).toHaveLength(1); // دائرة واحدة؛ الحافة الرأسية نقطة في المسقط
  });

  it('حافتان متطابقتان باتجاهين متعاكسين (مع تحويل غير هوية) تُرسمان مرة واحدة', () => {
    // صندوق مُدار 90° حول z ثم أُزيح: السفلية والعلوية تتطابقان في المسقط بإحداثيات عشرية غير مستديرة
    const rows: [[number, number, number], [number, number, number], [number, number, number]] = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
    const bytes = buildSab({ ...boxSpec(5.213, 2.722, 0.638), transform: { rows, t: [46.4925785, 24.5975298, 0.3191888] } });
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'D1')), acdsSection([['D1', bytes]])));
    expect((doc.entities[0] as Extract<(typeof doc.entities)[number], { type: 'ACIS' }>).wires).toHaveLength(4);
  });

  it('حافة بإحداثيات فلكية تُسقط وتُعلن partial بدل تخريب العرض', () => {
    const spec = {
      vertices: [[0, 0, 0], [1, 1, 0], [1e12, 5, 0]] as [number, number, number][],
      edges: [{ a: 0, z: 1 }, { a: 1, z: 2 }],
    };
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'G1')), acdsSection([['G1', buildSab(spec)]])));
    expect((doc.entities[0] as Extract<(typeof doc.entities)[number], { type: 'ACIS' }>).wires).toHaveLength(1);
    expect(doc.parseInfo?.acis).toMatchObject({ resolved: 1, partial: 1 });
  });

  it('كيان مخفي (60=1) لا يُحصى مجسمًا مرسومًا ولا يُفكّ', () => {
    const box = buildSab(boxSpec(1, 1, 1));
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'H1', 'SOL', [60, 1])), acdsSection([['H1', box]])));
    expect(doc.entities).toHaveLength(0);
    expect(doc.unsupported['3DSOLID(wireframe)']).toBeUndefined();
    expect(doc.unsupported['3DSOLID']).toBeUndefined();
    expect(doc.parseInfo?.acis?.resolved).toBe(0);
  });

  it('مقبض بأصفار بادئة في ASM يطابق مقبض الكيان', () => {
    const box = buildSab(boxSpec(1, 1, 1));
    const doc = parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'A1')), acdsSection([['00A1', box]])));
    expect(doc.entities).toHaveLength(1);
  });

  it('decodeAsm يرفض ما فوق السقف المعطى', () => {
    expect(decodeAsm({ size: 4, chunks: ['00010203'] }, 3)).toBeNull();
    expect(decodeAsm({ size: 4, chunks: ['00010203'] }, 4)).toEqual(Uint8Array.from([0, 1, 2, 3]));
    // الحجم المعلن لا يُعتمد: يؤخذ الطول الفعلي
    expect(decodeAsm({ size: 999999, chunks: ['0001'] })).toEqual(Uint8Array.from([0, 1]));
  });

  it('استنفاد ميزانية الحواف: المجسمات اللاحقة تبقى غير مرسومة وتُعدّ budget', () => {
    const saved = { ...ACIS_LIMITS };
    try {
      ACIS_LIMITS.wires = 5;
      const box = buildSab(boxSpec(4, 2, 3)); // أربع حواف في المسقط
      const doc = parseDxf(
        dxf(section('ENTITIES', solidRec('3DSOLID', 'B1'), solidRec('3DSOLID', 'B2'), solidRec('3DSOLID', 'B3')), acdsSection([['B1', box], ['B2', box], ['B3', box]])),
      );
      const ac = doc.parseInfo?.acis;
      expect(ac?.resolved).toBe(2); // الأول 4 حواف، الثاني يُقتطع عند الخامسة
      expect(ac?.partial).toBe(1);
      expect(ac?.budget).toBe(1);
      expect(doc.unsupported['3DSOLID']).toBe(1);
      expect(doc.unsupported['3DSOLID(wireframe)']).toBe(2);
    } finally {
      Object.assign(ACIS_LIMITS, saved);
    }
  });
});

describe('ACIS: حدود ملاءمة العرض', () => {
  const box = buildSab(boxSpec(4, 2, 3)); // عند الأصل
  const line = rec('LINE', [8, '0'], [10, 5000], [20, 5000], [11, 5100], [21, 5100]);

  it('مجسم شارد عند الأصل لا يشدّ حدود الملاءمة لكنه يُرسم ويُسجَّل في solidBounds', () => {
    const scene = buildScene(parseDxf(dxf(section('ENTITIES', line, solidRec('3DSOLID', 'F1')), acdsSection([['F1', box]]))));
    expect(scene.bounds).toEqual({ minX: 5000, minY: 5000, maxX: 5100, maxY: 5100 });
    expect(scene.stats.solidBounds).toEqual({ minX: 0, minY: 0, maxX: 4, maxY: 2 });
    expect(scene.batches.flatMap((b) => b.paths)).toHaveLength(5); // الخط + أربع حواف
  });

  it('رسم كله مجسمات: تُستعمل حدودها كي لا يفرغ العرض', () => {
    const scene = buildScene(parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'F1')), acdsSection([['F1', box]]))));
    expect(scene.bounds).toEqual({ minX: 0, minY: 0, maxX: 4, maxY: 2 });
  });

  it('التقرير يعرض موضع الحدود وحدود المجسمات', () => {
    const report = buildReport({
      name: 'a.dxf',
      bytes: 1,
      timings: { read: 1, total: 5 },
      extent: { w: 100, h: 100 },
      bounds: { minX: 5000, minY: 5000, maxX: 5100, maxY: 5100 },
      solidBounds: { minX: 0, minY: 0, maxX: 4, maxY: 2 },
      device: {},
    });
    expect(report).toContain('bounds: x 5000..5100 | y 5000..5100');
    expect(report).toContain('solids bbox (not in fit): x 0..4 | y 0..2');
  });

  it('تشخيص المواضع: مجسم داخل كتلة بعيد عن حدود الرسم يُعدّ outside ويُذكر مصفوفة إدراجه', () => {
    const blocks = section('BLOCKS', rec('BLOCK', [8, '0'], [2, 'FIT'], [70, 0], [10, 0], [20, 0]), solidRec('3DSOLID', 'F1', 'FITTING'), rec('ENDBLK', [8, '0']));
    const text = dxf(
      blocks,
      section('ENTITIES', line, rec('INSERT', [8, '0'], [2, 'FIT'], [10, 100], [20, 200]), rec('INSERT', [8, '0'], [2, 'FIT'], [10, 5050], [20, 5050])),
      acdsSection([['F1', box]]),
    );
    const scene = buildScene(parseDxf(text));
    const p = scene.stats.acisPlacement;
    expect(p).toMatchObject({ total: 2, inside: 1, outside: 1 });
    expect(p?.far[0]).toMatchObject({ kind: '3DSOLID', handle: 'F1', block: 'FIT', m: [1, 0, 0, 1, 100, 200] });
    expect(p?.far[0]?.local).toEqual([0, 0, 4, 2]);
    expect(p?.far[0]?.world).toEqual([100, 200, 104, 202]);
    expect(p?.near[0]?.world).toEqual([5050, 5050, 5054, 5052]);
    const report = buildReport({ name: 'a.dxf', bytes: 1, timings: { read: 1, total: 5 }, acisPlacement: p as never, device: {} });
    expect(report).toContain('acis placement: 2 drawn | inside drawing bounds 1 | outside 1');
    expect(report).toContain('acis far: {3DSOLID F1 blk=FIT');
  });
});

describe('ACIS: علامات المجسمات', () => {
  it('كل مجسم يترك علامة [x, y, حجم] في دفعته', () => {
    const box = buildSab(boxSpec(4, 2, 3));
    const scene = buildScene(parseDxf(dxf(section('ENTITIES', solidRec('3DSOLID', 'F1')), acdsSection([['F1', box]]))));
    const marks = scene.batches.flatMap((b) => b.marks ?? []);
    expect(marks).toEqual([2, 1, 4]);
  });
});
