import { describe, expect, it } from 'vitest';
import { parseDxf } from '../src/core/dxf/parser';
import { colorToCss } from '../src/core/render/aci';
import { drawScene, ViewportCache, type DrawOptions } from '../src/core/render/draw';
import { buildScene } from '../src/core/scene/build';
import type { View } from '../src/core/view/viewport';
import { dxf, layersSection, line, rec, section } from './helpers';

/** سياق Canvas وهمي يسجّل ما يُرسم. */
class FakeContext {
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 0;
  lineJoin = '';
  lineCap = '';
  font = '';
  textAlign = '';
  textBaseline = '';
  direction = '';
  moves: Array<[number, number]> = [];
  lines: Array<[number, number]> = [];
  strokes: string[] = [];
  fills: string[] = [];
  rects: Array<[number, number, number, number, string]> = [];
  texts: Array<{ text: string; x: number; y: number; font: string; align: string }> = [];
  translated: Array<[number, number]> = [];
  rotations: number[] = [];

  setTransform() {}
  clips: Array<[number, number, number, number]> = [];
  depth = 0;
  save() { this.depth++; }
  restore() { this.depth--; }
  rect(x: number, y: number, w: number, h: number) {
    this.clips.push([x, y, w, h]);
  }
  clip() {}
  images: Array<[number, number, number, number]> = [];
  drawImage(_img: unknown, x: number, y: number, w: number, h: number) {
    this.images.push([x, y, w, h]);
  }
  beginPath() {}
  closePath() {}
  scale() {}
  rotate(a: number) {
    this.rotations.push(a);
  }
  translate(x: number, y: number) {
    this.translated.push([x, y]);
  }
  moveTo(x: number, y: number) {
    this.moves.push([x, y]);
  }
  lineTo(x: number, y: number) {
    this.lines.push([x, y]);
  }
  stroke() {
    this.strokes.push(this.strokeStyle);
  }
  fillRules: Array<string | undefined> = [];
  fill(rule?: string) {
    this.fills.push(this.fillStyle);
    this.fillRules.push(rule);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.rects.push([x, y, w, h, this.fillStyle]);
  }
  fillText(text: string, x: number, y: number) {
    this.texts.push({ text, x, y, font: this.font, align: this.textAlign });
  }
}

const asContext = (c: FakeContext) => c as unknown as CanvasRenderingContext2D;

const options = (over: Partial<DrawOptions> = {}): DrawOptions => ({
  width: 200,
  height: 100,
  dpr: 1,
  theme: 'dark',
  background: '#000',
  hiddenLayers: new Set(),
  ...over,
});

const scene = (...records: string[]) =>
  buildScene(parseDxf(dxf(layersSection(['A', 1], ['B', 3]), section('ENTITIES', ...records))));

const view: View = { scale: 1, tx: 0, ty: 100 };

describe('drawScene', () => {
  it('يحوّل الإحداثيات للشاشة بقلب محور Y', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), scene(line('A', 10, 20, 50, 60)), view, options());
    expect(ctx.moves).toEqual([[10, 80]]);
    expect(ctx.lines).toEqual([[50, 40]]);
    expect(ctx.strokes).toEqual([colorToCss(1, 'dark')]);
  });

  it('يرسم كل طبقة بلونها، ويتخطى الطبقات المخفية', () => {
    const s = scene(line('A', 0, 0, 10, 10), line('B', 20, 20, 30, 30));
    const all = new FakeContext();
    drawScene(asContext(all), s, view, options());
    expect(all.strokes.sort()).toEqual([colorToCss(1, 'dark'), colorToCss(3, 'dark')].sort());

    const hidden = new FakeContext();
    drawScene(asContext(hidden), s, view, options({ hiddenLayers: new Set(['A']) }));
    expect(hidden.strokes).toEqual([colorToCss(3, 'dark')]);
    expect(hidden.moves).toHaveLength(1);
  });

  it('يستبعد المسارات خارج المنطقة المرئية', () => {
    const ctx = new FakeContext();
    drawScene(
      asContext(ctx),
      scene(line('A', 0, 0, 10, 10), line('A', 5000, 5000, 5010, 5010), line('A', -900, 0, -800, 0)),
      view,
      options(),
    );
    expect(ctx.moves).toHaveLength(1);
  });

  it('يتخطى المسارات الأصغر من ربع بكسل', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), scene(line('A', 10, 10, 10.1, 10.1)), view, options());
    expect(ctx.moves).toHaveLength(0);
  });

  it('يرسم النقاط كمربعات 3×3 مركزها النقطة', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), scene(rec('POINT', [8, 'A'], [10, 20], [20, 30])), view, options());
    expect(ctx.rects.filter((r) => r[2] === 3)).toEqual([[18.5, 68.5, 3, 3, colorToCss(1, 'dark')]]);
  });

  it('يرسم المضلعات المملوءة', () => {
    const ctx = new FakeContext();
    drawScene(
      asContext(ctx),
      scene(rec('SOLID', [8, 'A'], [10, 0], [20, 0], [11, 10], [21, 0], [12, 0], [22, 10], [13, 10], [23, 10])),
      view,
      options(),
    );
    expect(ctx.fills).toEqual([colorToCss(1, 'dark')]);
  });
});

describe('drawScene: النصوص', () => {
  const textScene = () =>
    scene(rec('TEXT', [8, 'A'], [10, 50], [20, 40], [40, 10], [50, 90], [1, 'نص']));

  it('يرسم النص بحجم الخط بالبكسل وموضع المرساة والدوران', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), textScene(), view, options());
    expect(ctx.texts).toHaveLength(1);
    expect(ctx.texts[0]?.text).toBe('نص');
    expect(ctx.texts[0]?.font.startsWith('10.0px')).toBe(true);
    expect(ctx.translated).toEqual([[50, 60]]);
    expect(ctx.rotations[0]).toBeCloseTo(-Math.PI / 2, 9);
    expect(ctx.direction).toBe('ltr');
  });

  it('لا يرسم النص الأصغر من 4 بكسل', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), textScene(), { scale: 0.3, tx: 0, ty: 100 }, options());
    expect(ctx.texts).toHaveLength(0);
  });

  it('يرسم النص أثناء التفاعل لكن بحد أقصى منخفض كي لا يختفي المحتوى ثم يعود', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), textScene(), view, options({ interactive: true }));
    expect(ctx.texts).toHaveLength(1);

    const many = scene(
      ...Array.from({ length: 1500 }, (_, i) => rec('TEXT', [8, 'A'], [10, i % 40], [20, Math.floor(i / 40)], [40, 1], [1, `T${i}`])),
    );
    const busy = new FakeContext();
    drawScene(asContext(busy), many, { scale: 40, tx: 0, ty: 900 }, options({ interactive: true }));
    expect(busy.texts.length).toBeLessThanOrEqual(800);
    expect(busy.texts.length).toBeGreaterThan(0);
  });

  it('نص أصغر من 4 بكسل يظهر شريطًا (greeking) لا يختفي، وأصغر من ~1 بكسل لا يُرسم', () => {
    const tiny = scene(rec('TEXT', [8, 'A'], [10, 5], [20, 5], [40, 1], [1, 'صغير جدًا']));
    const ctx = new FakeContext();
    drawScene(asContext(ctx), tiny, { scale: 2.5, tx: 0, ty: 100 }, options());
    expect(ctx.texts).toHaveLength(0);
    expect(ctx.rects.length).toBe(2); // الخلفية + شريط النص

    const invisible = new FakeContext();
    drawScene(asContext(invisible), tiny, { scale: 0.5, tx: 0, ty: 100 }, options());
    expect(invisible.rects).toHaveLength(1); // الخلفية فقط
  });

  it('يتخطى نص الطبقة المخفية', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), textScene(), view, options({ hiddenLayers: new Set(['A']) }));
    expect(ctx.texts).toHaveLength(0);
  });

  it('يستبعد النص البعيد عن الشاشة', () => {
    const ctx = new FakeContext();
    const far = scene(rec('TEXT', [8, 'A'], [10, 9000], [20, 9000], [40, 10], [1, 'بعيد']));
    drawScene(asContext(ctx), far, view, options());
    expect(ctx.texts).toHaveLength(0);
  });

  it('النص متعدد الأسطر: كل سطر بإزاحة رأسية', () => {
    const ctx = new FakeContext();
    const s = scene(rec('MTEXT', [8, 'A'], [10, 50], [20, 40], [40, 10], [71, 7], [1, 'أ\\Pب\\Pج']));
    drawScene(asContext(ctx), s, view, options());
    const ys = ctx.texts.map((t) => t.y);
    expect(ys).toHaveLength(3);
    expect(ys[1]! - ys[0]!).toBeCloseTo(14, 6);
    expect(ys[2]! - ys[1]!).toBeCloseTo(14, 6);
    expect(ctx.texts[0]?.align).toBe('left');
  });

  it('HATCH بثقب يُملأ بقاعدة even-odd في استدعاء واحد', () => {
    const g = (c: number, v: string | number) => `${String(c).padStart(3, ' ')}\n${v}\n`;
    const loop = (pts: number[][]) =>
      g(92, 7) + g(72, 0) + g(73, 1) + g(93, pts.length) + pts.map(([x, y]) => g(10, x as number) + g(20, y as number)).join('');
    const hatch =
      g(0, 'HATCH') + g(8, 'A') + g(70, 1) + g(91, 2) +
      loop([[0, 0], [90, 0], [90, 90], [0, 90]]) + loop([[30, 30], [60, 30], [60, 60], [30, 60]]) + g(75, 0);
    const ctx = new FakeContext();
    drawScene(asContext(ctx), scene(hatch), view, options());
    expect(ctx.fillRules).toEqual(['evenodd']);
    expect(ctx.fills).toEqual([colorToCss(1, 'dark')]);
  });

  it('إخفاء طبقة INSERT يخفي محتوى الكتلة', () => {
    const doc = dxf(
      layersSection(['A', 1], ['B', 3]),
      section('BLOCKS', '  0\nBLOCK\n  2\nBLK\n 10\n0\n 20\n0\n  0\nLINE\n  8\nA\n 10\n0\n 20\n0\n 11\n10\n 21\n10\n  0\nENDBLK\n'),
      section('ENTITIES', rec('INSERT', [8, 'B'], [2, 'BLK'], [10, 0], [20, 0])),
    );
    const s = buildScene(parseDxf(doc));
    const shown = new FakeContext();
    drawScene(asContext(shown), s, view, options());
    expect(shown.strokes).toHaveLength(1);
    const hidden = new FakeContext();
    drawScene(asContext(hidden), s, view, options({ hiddenLayers: new Set(['B']) }));
    expect(hidden.strokes).toHaveLength(0);
  });
});

describe('نوافذ العرض في ورقة الرسم', () => {
  const has = (pts: Array<[number, number]>, x: number, y: number) => pts.some(([a, b]) => Math.abs(a - x) < 1e-9 && Math.abs(b - y) < 1e-9);
  // نافذة مركزها (100,50) في الورقة بحجم 200×100، ارتفاع العرض 20000 ← k=0.005، ومركز الموديل (5000,3000)
  const vp = (...extra: Array<[number, number | string]>) =>
    rec('VIEWPORT', [8, 'A'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, 2], [12, 5000], [22, 3000], ...extra);
  const model = scene(line('A', 5000, 3000, 7000, 3000), line('A', 90000, 90000, 90010, 90000));
  const paper = (...extra: Array<[number, number | string]>) => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp(...extra))));
    return buildScene(doc, { entities: doc.paperEntities ?? [] });
  };

  it('المشهد الحي: الورقة تحمل النافذة بمقياسها ومركز الموديل', () => {
    const p = paper();
    expect(p.viewports).toEqual([{ x0: 0, y0: 0, x1: 200, y1: 100, k: 0.005, vcx: 5000, vcy: 3000, rot: 0, frozen: 0, layer: 'A' }]);
  });

  it('منظر غير علوي يبقى «غير مرسوم» ولا يُنشئ نافذة حيّة', () => {
    const tilted = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp([16, 1], [26, 0], [36, 0]))));
    expect(tilted.unsupported['VIEWPORT']).toBe(1);
    expect(buildScene(tilted, { entities: tilted.paperEntities ?? [] }).viewports).toBeUndefined();
  });

  it('دوران العرض (51): نافذة حيّة تقريبية، ومركز العرض يُدار بـ −twist', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp([51, 90], [12, 1000], [22, 0]))));
    expect(doc.unsupported['VIEWPORT']).toBeUndefined();
    expect(doc.unsupported['VIEWPORT(approx)']).toBe(1);
    const v = buildScene(doc, { entities: doc.paperEntities ?? [] }).viewports?.[0];
    expect(v?.rot).toBeCloseTo(Math.PI / 2, 9);
    expect(v?.vcx).toBeCloseTo(0, 6);
    expect(v?.vcy).toBeCloseTo(-1000, 6);
  });

  it('محتوى نافذة مدوَّرة: اللوحة تُدار حول مركز النافذة والاستبعاد يشمل المنطقة المدوَّرة', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp([51, 90], [12, -3000], [22, 5000]))));
    const p = buildScene(doc, { entities: doc.paperEntities ?? [] });
    const ctx = new FakeContext();
    drawScene(asContext(ctx), p, view, options({ model }));
    expect(ctx.translated.some(([x, y]) => x === 100 && y === 50)).toBe(true);
    expect(ctx.rotations.some((a) => Math.abs(a + Math.PI / 2) < 1e-9)).toBe(true);
    // خط الموديل (من المركز شرقًا 2000) يُرسم محليًا من (0,0) بطول 10
    expect(has(ctx.moves, 0, 0)).toBe(true);
    expect(has(ctx.lines, 10, 0)).toBe(true);
    expect(ctx.moves.some(([x]) => x > 1000)).toBe(false); // البعيد خارج المنطقة
    expect(ctx.depth).toBe(0);
  });

  it('الهدف (17/27) يُضاف إلى مركز العرض، ونقطة الالتقاط (13/23) تُتجاهل', () => {
    expect(paper([17, 1000], [27, 500]).viewports?.[0]).toMatchObject({ vcx: 6000, vcy: 3500 });
    expect(paper([13, 100], [23, 100]).viewports?.[0]).toMatchObject({ vcx: 5000, vcy: 3000 });
  });

  it('نافذة مطفأة (68=0) لا تُنشئ محتوى حيًّا ولا تنبيهًا', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp([68, 0]))));
    expect(doc.unsupported['VIEWPORT']).toBeUndefined();
    expect(buildScene(doc, { entities: doc.paperEntities ?? [] }).viewports).toBeUndefined();
  });

  it('طبقات مجمّدة أو قصّ غير مستطيل أو منظور: تُرسم مع تنبيه تقريبي', () => {
    for (const extra of [[331, 'ABC'], [90, 16384], [90, 1]] as Array<[number, number | string]>) {
      const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp(extra))));
      expect(doc.unsupported['VIEWPORT(approx)']).toBe(1);
      expect(buildScene(doc, { entities: doc.paperEntities ?? [] }).viewports).toHaveLength(1);
    }
    expect(parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp()))).unsupported['VIEWPORT(approx)']).toBeUndefined();
  });

  it('ارتفاع عرض متناهي الصغر (k لا نهائي) لا يصير نافذة حيّة', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', rec('VIEWPORT', [8, 'A'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 1e-320], [69, 2]))));
    expect(doc.unsupported['VIEWPORT']).toBe(1);
  });

  it('إخفاء طبقة إطار النافذة يخفي محتواها وحدها (طبقة الموديل ظاهرة)', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1], ['M', 2]), section('ENTITIES', rec('VIEWPORT', [8, 'VP'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, 2], [12, 5000], [22, 3000]))));
    const p = buildScene(doc, { entities: doc.paperEntities ?? [] });
    const m = scene(line('M', 5000, 3000, 7000, 3000));
    const shown = new FakeContext();
    drawScene(asContext(shown), p, view, options({ model: m }));
    expect(has(shown.lines, 110, 50)).toBe(true);
    const hidden = new FakeContext();
    drawScene(asContext(hidden), p, view, options({ model: m, hiddenLayers: new Set(['VP']) }));
    expect(has(hidden.lines, 110, 50)).toBe(false);
  });

  it('نافذة أصغر من بضع بكسلات لا تمسح الموديل، وsave/restore متوازنان', () => {
    const tiny = new FakeContext();
    drawScene(asContext(tiny), paper(), { scale: 0.01, tx: 0, ty: 100 }, options({ model }));
    expect(tiny.clips).toEqual([]);
    const ok = new FakeContext();
    drawScene(asContext(ok), paper(), view, options({ model }));
    expect(ok.depth).toBe(0);
  });

  it('نافذتان: كل واحدة تُقصّ بإطارها', () => {
    const two = (id: number, x: number) => rec('VIEWPORT', [8, 'A'], [67, 1], [10, x], [20, 50], [40, 100], [41, 100], [45, 20000], [69, id], [12, 5000], [22, 3000]);
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', two(2, 60), two(3, 170))));
    const p = buildScene(doc, { entities: doc.paperEntities ?? [] });
    const ctx = new FakeContext();
    drawScene(asContext(ctx), p, view, options({ model }));
    expect(ctx.clips).toEqual([[10, 0, 100, 100], [120, 0, 80, 100]]); // الثانية مقصوصة بحدود اللوحة (200)
    expect(ctx.depth).toBe(0);
  });

  it('معادلة التحويل مع مقياس وإزاحة غير تافهين', () => {
    // scale=2.5, tx=30, ty=400: مركز النافذة الورقي (100,50) ← شاشة (280, 275)؛ خط الموديل من المركز طوله 2000·0.005=10 ورقة = 25 بكسل
    const ctx = new FakeContext();
    drawScene(asContext(ctx), paper(), { scale: 2.5, tx: 30, ty: 400 }, options({ model, width: 1000, height: 1000 }));
    expect(has(ctx.moves, 280, 275)).toBe(true);
    expect(has(ctx.lines, 305, 275)).toBe(true);
  });

  it('يرسم الموديل داخل الإطار بالمقياس الصحيح ويقصّه بالإطار', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), paper(), view, options({ model }));
    // مركز النافذة (100,50) ← شاشة (100,50)؛ خط الموديل طوله 2000×0.005=10 وحدات ورقة
    expect(ctx.clips).toEqual([[0, 0, 200, 100]]);
    expect(has(ctx.moves, 100, 50)).toBe(true);
    expect(has(ctx.lines, 110, 50)).toBe(true);
    // الخط البعيد في الموديل خارج المنطقة فلا يُرسم؛ والإطار نفسه (رباعي) من الورقة
    expect(ctx.moves.some(([x]) => x > 1000)).toBe(false);
  });

  it('بلا model لا يُرسم شيء من الموديل داخل النافذة', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), paper(), view, options());
    expect(ctx.clips).toEqual([]);
    expect(has(ctx.lines, 110, 50)).toBe(false);
  });

  it('الطبقات المخفية تُحترم داخل النافذة', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), paper(), view, options({ model, hiddenLayers: new Set(['A']) }));
    expect(has(ctx.lines, 110, 50)).toBe(false);
  });
});

describe('نوافذ العرض: حالات الدوران الحدّية', () => {
  const mk = (...extra: Array<[number, number | string]>) =>
    rec('VIEWPORT', [8, 'A'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, 2], ...extra);
  const run = (...extra: Array<[number, number | string]>) =>
    parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', mk(...extra))));
  it('مضاعفات 360° ليست دورانًا، وقيمة هائلة لا تُنتج NaN', () => {
    expect(run([51, 360]).unsupported['VIEWPORT(approx)']).toBeUndefined();
    expect(run([51, 720]).unsupported['VIEWPORT(approx)']).toBeUndefined();
    const d = run([51, 1e308]);
    const v = buildScene(d, { entities: d.paperEntities ?? [] }).viewports?.[0];
    expect(Number.isFinite(v?.rot ?? NaN)).toBe(true);
    expect(Number.isFinite(v?.vcx ?? NaN)).toBe(true);
  });
  it('تقرير النوافذ: يقصّ اسم الطبقة الطويل ويحدّ العيّنات بـ 16', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      rec('VIEWPORT', [8, 'L'.repeat(5000)], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, i + 2]),
    );
    const d = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', ...many)));
    const s = d.parseInfo?.viewports ?? [];
    expect(s).toHaveLength(16);
    expect(s.every((x) => x.length < 400)).toBe(true);
  });
  it('زاوية 30°: عنصر قرب زاوية النافذة المدوَّرة لا يُستبعد خطأً', () => {
    const th = (30 * Math.PI) / 180;
    // نقطة في الزاوية العلوية اليمنى للنافذة (±100 × ±50 ورقة) بإحداثيات الموديل: p = pc + R(−θ)·(corner/k)
    const k = 0.005;
    const cx = 5000, cy = 3000;
    const corner = [99 / k, 49 / k];
    const px = cx + (corner[0]! * Math.cos(th) + corner[1]! * Math.sin(th));
    const py = cy + (-corner[0]! * Math.sin(th) + corner[1]! * Math.cos(th));
    const d = run([51, 30], [12, 0], [22, 0], [17, cx], [27, cy]);
    const p = buildScene(d, { entities: d.paperEntities ?? [] });
    const m = scene(line('A', px, py, px + 1, py));
    const ctx = new FakeContext();
    drawScene(asContext(ctx), p, view, options({ model: m }));
    expect(ctx.moves.length).toBeGreaterThan(0);
  });
});

describe('نوافذ العرض: لقطات الأداء', () => {
  const vp = rec('VIEWPORT', [8, 'A'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, 2], [12, 5000], [22, 3000]);
  const mkPaper = (extra = '') => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', vp + extra)));
    return buildScene(doc, { entities: doc.paperEntities ?? [] });
  };
  const model = scene(line('A', 5000, 3000, 7000, 3000), line('A', 90000, 90000, 90010, 90000));
  const has = (pts: Array<[number, number]>, x: number, y: number) => pts.some(([a, b]) => Math.abs(a - x) < 1e-9 && Math.abs(b - y) < 1e-9);
  const H = new Set<string>(); // نفس المجموعة (كما في التطبيق: حالة React ثابتة المرجع)
  const surfaces: FakeContext[] = [];
  const cacheOf = () =>
    new ViewportCache((w, h) => {
      const c = new FakeContext();
      surfaces.push(c);
      return { canvas: { width: w, height: h } as never, ctx: asContext(c) };
    });

  it('نافذة تطلّ على منطقة بلا موديل لا تمسح شيئًا', () => {
    const far = scene(line('A', 900000, 900000, 900100, 900000));
    const ctx = new FakeContext();
    drawScene(asContext(ctx), mkPaper(), view, options({ model: far }));
    expect(ctx.clips).toEqual([]);
  });

  it('الرسم الكامل يخزّن لقطة؛ والحركة تعرضها مُزاحة دون مسح الموديل', () => {
    surfaces.length = 0;
    const cache = cacheOf();
    const p = mkPaper();
    const idle = new FakeContext();
    drawScene(asContext(idle), p, view, options({ model, cache, hiddenLayers: H }));
    expect(surfaces).toHaveLength(1);
    expect(has(surfaces[0]!.lines, 110, 50)).toBe(true); // رُسم الموديل على السطح الخارجي
    expect(idle.images).toHaveLength(1);
    // حركة (إزاحة 30 بكسل أفقيًا): لا سطح جديد ولا مسح، واللقطة تُرسم مُزاحة
    const moving = new FakeContext();
    drawScene(asContext(moving), p, { ...view, tx: view.tx + 30 }, options({ model, cache, hiddenLayers: H, interactive: true }));
    expect(surfaces).toHaveLength(1);
    expect(has(moving.lines, 110, 50)).toBe(false); // لا مسح للموديل (إطار الورقة وحده يُرسم)
    expect(moving.images).toHaveLength(1);
    expect(moving.images[0]![0]).toBeCloseTo(30, 9);
    expect(moving.depth).toBe(0);
  });

  it('تكبير أثناء الحركة يُكبّر اللقطة بنسبة المقياس', () => {
    surfaces.length = 0;
    const cache = cacheOf();
    const p = mkPaper();
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    const zoom = new FakeContext();
    drawScene(asContext(zoom), p, { scale: view.scale * 2, tx: view.tx, ty: view.ty }, options({ model, cache, hiddenLayers: H, interactive: true }));
    const w = zoom.images[0]![2];
    expect(w).toBeCloseTo(200 * 2, 6); // عرض النافذة 200 × 2
  });

  it('تغيير الطبقات المخفية أو الموديل يُبطل اللقطة', () => {
    surfaces.length = 0;
    const cache = cacheOf();
    const p = mkPaper();
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    const other = new FakeContext();
    drawScene(asContext(other), p, view, options({ model, cache, hiddenLayers: new Set(['Z']), interactive: true }));
    expect(other.images).toHaveLength(0); // لا لقطة صالحة: رُسم مباشرة (مختصر)
    expect(has(other.lines, 110, 50)).toBe(true);
  });

  it('رسم كامل بنفس العرض يعيد استعمال اللقطة', () => {
    surfaces.length = 0;
    const cache = cacheOf();
    const p = mkPaper();
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    expect(surfaces).toHaveLength(1);
  });
});

describe('نوافذ العرض: لقطات الأداء — حالات حدّية', () => {
  const vpRec = (x0 = 100, w = 200) => rec('VIEWPORT', [8, 'A'], [67, 1], [10, x0], [20, 50], [40, w], [41, 100], [45, 20000], [69, 2], [12, 5000], [22, 3000]);
  const paperOf = (r: string) => {
    const doc = parseDxf(dxf(layersSection(['A', 1]), section('ENTITIES', r)));
    return buildScene(doc, { entities: doc.paperEntities ?? [] });
  };
  const has = (pts: Array<[number, number]>, x: number, y: number) => pts.some(([a, b]) => Math.abs(a - x) < 1e-9 && Math.abs(b - y) < 1e-9);
  const H = new Set<string>();
  const mk = (log: FakeContext[]) =>
    new ViewportCache((w, h) => {
      const c = new FakeContext();
      log.push(c);
      return { canvas: { width: w, height: h } as never, ctx: asContext(c) };
    });
  const model = scene(line('A', 5000, 3000, 7000, 3000));

  it('طبقة مخفية افتراضيًا: إظهارها لا يُسقطها بالخروج المبكر', () => {
    const doc = parseDxf(dxf(layersSection(['A', 1], ['F', 3, 1]), section('ENTITIES', line('A', 0, 0, 1, 0), line('F', 4900, 3000, 5100, 3000))));
    const m = buildScene(doc);
    const p = paperOf(vpRec(0, 200));
    const shown = new FakeContext();
    drawScene(asContext(shown), p, view, options({ model: m, hiddenLayers: new Set() }));
    expect(shown.moves.length).toBeGreaterThan(0);
    const still = new FakeContext();
    drawScene(asContext(still), p, view, options({ model: m, hiddenLayers: new Set(['F']) }));
    expect(still.moves.length).toBeLessThan(shown.moves.length);
  });

  it('نافذة أكبر من اللوحة: اللقطة تمتد خارجها فلا شريط فارغ عند السحب', () => {
    const log: FakeContext[] = [];
    const cache = mk(log);
    const p = paperOf(vpRec(200, 600)); // إطار -100..500 على لوحة عرضها 200
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    expect(log).toHaveLength(1);
    const moving = new FakeContext();
    drawScene(asContext(moving), p, { ...view, tx: view.tx - 50 }, options({ model, cache, hiddenLayers: H, interactive: true }));
    // بعد سحب −50 تبقى اللقطة ممتدة حتى حدّ اللوحة اليمنى (200) فلا شريط فارغ (بلا هامش كانت تنتهي عند 150)
    const [x, , w] = moving.images[0]!;
    expect(x + w).toBeGreaterThanOrEqual(200);
  });

  it('نسبة تكبير خارج النطاق ترجع للرسم الحي', () => {
    const log: FakeContext[] = [];
    const cache = mk(log);
    const p = paperOf(vpRec());
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    const far = new FakeContext();
    drawScene(asContext(far), p, { scale: 10, tx: 0, ty: 100 }, options({ model, cache, hiddenLayers: H, interactive: true }));
    expect(far.images).toHaveLength(0);
  });

  it('dpr غير صحيح: أصل اللقطة على شبكة بكسلات الجهاز وحجمها مقرّب للأعلى', () => {
    const log: FakeContext[] = [];
    const cache = mk(log);
    const p = paperOf(vpRec(10.3, 100.2));
    const ctx = new FakeContext();
    drawScene(asContext(ctx), p, view, options({ model, cache, hiddenLayers: H, dpr: 2.5 }));
    const [x, , w] = ctx.images[0]!;
    expect(Math.abs(x * 2.5 - Math.round(x * 2.5))).toBeLessThan(1e-9);
    expect(Math.abs(w * 2.5 - Math.round(w * 2.5))).toBeLessThan(1e-9);
  });

  it('فشل إنشاء السطح أو غياب cache: رسم مباشر بنفس النتيجة', () => {
    const p = paperOf(vpRec());
    const direct = new FakeContext();
    drawScene(asContext(direct), p, view, options({ model, hiddenLayers: H }));
    const nullMake = new FakeContext();
    drawScene(asContext(nullMake), p, view, options({ model, hiddenLayers: H, cache: new ViewportCache(() => null) }));
    expect(nullMake.lines).toEqual(direct.lines);
    expect(nullMake.images).toHaveLength(0);
  });

  it('استثناء أثناء رسم السطح: يرجع للرسم المباشر دون كسر الإطار', () => {
    const p = paperOf(vpRec());
    const boom = new ViewportCache(() => ({
      canvas: { width: 1, height: 1 } as never,
      ctx: { setTransform() { throw new Error('x'); } } as never,
    }));
    const ctx = new FakeContext();
    drawScene(asContext(ctx), p, view, options({ model, hiddenLayers: H, cache: boom }));
    expect(has(ctx.lines, 110, 50)).toBe(true);
    expect(ctx.depth).toBe(0);
  });

  it('تغيّر الموديل يحرّر اللقطات القديمة (تصغير الأسطح)', () => {
    const log: FakeContext[] = [];
    const surfaces: Array<{ width: number; height: number }> = [];
    const cache = new ViewportCache((w, h) => {
      const canvas = { width: w, height: h };
      surfaces.push(canvas);
      return { canvas: canvas as never, ctx: asContext(new FakeContext()) };
    });
    const p = paperOf(vpRec());
    drawScene(asContext(new FakeContext()), p, view, options({ model, cache, hiddenLayers: H }));
    expect(surfaces[0]!.width).toBeGreaterThan(0);
    drawScene(asContext(new FakeContext()), p, view, options({ model: scene(line('A', 5000, 3000, 6000, 3000)), cache, hiddenLayers: H }));
    expect(surfaces[0]!.width).toBe(0);
    void log;
  });
});

describe('علامات المجسمات الصغيرة', () => {
  const withMark = (size: number) => {
    const sc = scene(line('A', 0, 0, 1, 0));
    sc.batches[0]!.marks = [100, 50, size];
    return sc;
  };
  it('مجسم أصغر من بضعة بكسلات يُرسم نقطة في مركزه', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), withMark(0.2), view, options());
    expect(ctx.rects.some(([x, y]) => x === 98.5 && y === 48.5)).toBe(true); // (100, 100-50) ← مركز النقطة 3×3
  });
  it('عند التكبير (يصير أكبر من 4 بكسل) لا نقطة: الحواف تظهر', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), withMark(0.2), { scale: 40, tx: 0, ty: 4000 }, options({ width: 100000, height: 100000 }));
    expect(ctx.rects.filter(([, , w, hh]) => w === 3 && hh === 3)).toHaveLength(0);
  });
  it('طبقة مخفية: لا نقاط', () => {
    const ctx = new FakeContext();
    drawScene(asContext(ctx), withMark(0.2), view, options({ hiddenLayers: new Set(['A']) }));
    expect(ctx.rects.filter(([, , w, hh]) => w === 3 && hh === 3)).toHaveLength(0);
  });
});
