import type {
  DxfBlock,
  DxfDocument,
  DxfEntity,
  InsertEntity,
  MTextEntity,
  TextEntity,
} from '../dxf/types';
import { cleanMText, mtextHeightScale } from '../dxf/text';
import {
  DEG,
  arcPoints,
  circlePoints,
  ellipsePoints,
  polylinePoints,
} from '../geometry/arc';
import { emptyBounds, extendBounds, isEmptyBounds } from '../geometry/bounds';
import {
  IDENTITY,
  applyToPoint,
  multiply,
  rotation,
  rotationOf,
  scaling,
  transformFlat,
  translation,
  textScaleOf,
  type Matrix,
} from '../geometry/matrix';
import { patternSegments } from '../geometry/hatch';
import { ocsMatrix } from '../geometry/ocs';
import { splinePoints } from '../geometry/spline';
import { trueColorCode } from '../render/aci';
import { FloatPool } from './pool';
import type { AcisPlacement, AcisPlacementSample, Batch, ViewportPrim, HAlign, LayerInfo, PathPrim, Scene, TextPrim, VAlign } from './scene';

export interface BuildOptions {
  /** حد أقصى لعدد العناصر لحماية الذاكرة. */
  maxPrimitives?: number;
  /** ميزانية زمنية للبناء (مللي ثانية)؛ عند نفادها يُعرض ما أُنجز مع تنبيه بدل فشل الملف. */
  budgetMs?: number;
  /** كيانات بديلة تُبنى بدل كيانات الموديل (مشهد ورقة الرسم). */
  entities?: readonly DxfEntity[];
}

const DEFAULT_MAX_PRIMITIVES = 3_000_000;
const DEFAULT_BUDGET_MS = 45_000;
const MAX_INSERT_DEPTH = 24;
const MAX_ARRAY_INSTANCES = 10_000;
/** حد أقصى لعدد نسخ الكتل المُوسَّعة، لمنع الانفجار الأسي في الكتل المتداخلة. */
const MAX_INSERT_EXPANSIONS = 200_000;

interface Context {
  matrix: Matrix;
  /** طبقة الـ INSERT الحاوي: ترثها كيانات الطبقة "0" داخل الكتلة. */
  insertLayer: string | undefined;
  /** لون الـ INSERT الحاوي: يرثه BYBLOCK. */
  blockColor: number | undefined;
  depth: number;
  /** طبقات كل INSERT حاوٍ (من الخارج للداخل)؛ إخفاء أي منها يخفي المحتوى. */
  chain: readonly string[];
  /** اسم أقرب كتلة حاوية (للتشخيص). */
  block?: string;
}

/** سقف عيّنات مواضع المجسمات المحفوظة للتشخيص. */
/** أقصى علامات مجسمات لكل دفعة (نقاط تعويضية لما يصغر عن بكسل). */
const MAX_ACIS_MARKS = 200_000;
const MAX_ACIS_SAMPLES = 5000;

class SceneBuilder {
  private viewports: ViewportPrim[] = [];
  private acisSamples: AcisPlacementSample[] = [];
  private acisTotal = 0;
  /** سلسلة طبقات الـ INSERT للعنصر الجاري رسمه. */
  private via: readonly string[] = [];
  private readonly layers = new Map<string, LayerInfo>();
  private readonly batches = new Map<string, Batch>();
  private readonly texts: TextPrim[] = [];
  private textSeen = 0;
  private textEmpty = 0;
  private textZeroHeight = 0;
  private readonly textByBlock = new Map<string, number>();
  private readonly bounds = emptyBounds();
  /** حدود حواف المجسمات: منفصلة عن bounds كي لا يشدّ مجسم شارد (عند الأصل مثلًا) ملاءمة العرض. */
  private readonly solidBounds = emptyBounds();
  private inSolid = false;
  private readonly blocksByUpper = new Map<string, DxfBlock>();
  private readonly unsupported: Record<string, number>;
  private readonly maxPrimitives: number;
  private readonly blockStack = new Set<string>();
  private expansions = 0;
  private primitives = 0;
  private truncated = false;
  private readonly deadline: number;
  private tick = 0;
  private readonly pool = new FloatPool();
  private readonly patternCache = new WeakMap<object, Float64Array | null>();
  private timedOut = false;
  private readonly profile = new Map<string, { ms: number; n: number }>();
  private depthNow = 0;

  constructor(
    private readonly doc: DxfDocument,
    private readonly options: BuildOptions,
  ) {
    this.maxPrimitives = options.maxPrimitives ?? DEFAULT_MAX_PRIMITIVES;
    this.deadline = performance.now() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
    this.unsupported = { ...doc.unsupported };
    for (const block of doc.blocks.values()) this.blocksByUpper.set(block.name.toUpperCase(), block);
    for (const l of doc.layers) {
      this.layers.set(l.name.toUpperCase(), {
        name: l.name,
        color: l.trueColor !== undefined ? trueColorCode(l.trueColor) : l.aci,
        hiddenByDefault: l.off || l.frozen,
        count: 0,
      });
    }
  }

  build(): Scene {
    this.emitAll(this.options.entities ?? this.doc.entities, {
      matrix: IDENTITY,
      insertLayer: undefined,
      blockColor: undefined,
      depth: 0,
      chain: [],
    });
    // رسم كله مجسمات: لا حدود غيرها، فنستعملها كي لا يفرغ العرض
    const onlySolids = isEmptyBounds(this.bounds) && !isEmptyBounds(this.solidBounds);
    return {
      batches: [...this.batches.values()],
      texts: this.texts,
      layers: [...this.layers.values()],
      bounds: onlySolids ? this.solidBounds : this.bounds,
      ...(this.viewports.length > 0 ? { viewports: this.viewports } : {}),
      stats: {
        primitives: this.primitives,
        truncated: this.truncated,
        ...(this.timedOut ? { timedOut: true } : {}),
        buildProfile: [...this.profile.entries()]
          .sort((a, b) => b[1].ms - a[1].ms)
          .slice(0, 6)
          .map(([type, r]) => ({ type, ms: Math.round(r.ms), n: r.n })),
        unsupported: this.unsupported,
        ...(isEmptyBounds(this.solidBounds) ? {} : { solidBounds: this.solidBounds }),
        ...(this.acisTotal > 0 ? { acisPlacement: this.acisPlacement() } : {}),
        textCensus: {
          seen: this.textSeen,
          empty: this.textEmpty,
          zeroHeight: this.textZeroHeight,
          blocks: [...this.textByBlock.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
        },
      },
    };
  }

  private layer(name: string): LayerInfo {
    const key = name.toUpperCase();
    let info = this.layers.get(key);
    if (!info) {
      info = { name, color: 7, hiddenByDefault: false, count: 0 };
      this.layers.set(key, info);
    }
    return info;
  }

  /** تبدأ مخفية إن كانت طبقتها أو طبقة أي INSERT حاوٍ مخفية افتراضيًا. */
  private startsHidden(layer: LayerInfo): boolean {
    return layer.hiddenByDefault || this.via.some((name) => this.layer(name).hiddenByDefault);
  }

  private bump(type: string): void {
    this.unsupported[type] = (this.unsupported[type] ?? 0) + 1;
  }

  private resolveLayer(e: DxfEntity, ctx: Context): LayerInfo {
    const name = e.layer === '0' && ctx.insertLayer !== undefined ? ctx.insertLayer : e.layer;
    return this.layer(name);
  }

  private resolveColor(e: DxfEntity, layer: LayerInfo, ctx: Context): number {
    if (e.trueColor !== undefined) return trueColorCode(e.trueColor);
    if (e.aci === 0) return ctx.blockColor ?? layer.color;
    if (e.aci >= 1 && e.aci <= 255) return e.aci;
    return layer.color;
  }

  private batch(layer: LayerInfo, color: number): Batch {
    // طبقة الـ INSERT نفسها لا تضيف شيئًا: إخفاؤها يخفي الدفعة أصلًا، فتُدمج الدفعات
    const via = this.via.filter((name) => name !== layer.name);
    const key = `${layer.name}\u0000${color}\u0000${via.join('\u0001')}`;
    let b = this.batches.get(key);
    if (!b) {
      b = { layer: layer.name, color, paths: [], fills: [], hatches: [], points: [] };
      if (via.length > 0) b.via = via;
      this.batches.set(key, b);
    }
    return b;
  }

  private tooMany(): boolean {
    if (this.primitives >= this.maxPrimitives) {
      this.truncated = true;
      return true;
    }
    return false;
  }

  private addPath(
    layer: LayerInfo,
    color: number,
    pts: number[],
    closed: boolean,
    fill: boolean,
    disjoint = false,
  ): void {
    if (pts.length < 4 || this.tooMany()) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i] as number;
      const y = pts[i + 1] as number;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return; // نتجاهل المسار التالف
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const prim: PathPrim = { pts: this.pool.alloc(pts), closed, minX, minY, maxX, maxY };
    if (disjoint) prim.disjoint = true;
    const b = this.batch(layer, color);
    (fill ? b.fills : b.paths).push(prim);
    if (!this.startsHidden(layer)) {
      const tgt = this.inSolid ? this.solidBounds : this.bounds;
      extendBounds(tgt, minX, minY);
      extendBounds(tgt, maxX, maxY);
    }
    layer.count++;
    // مقاطع التهشير الكثيرة تُحتسب بوزنها كي يعمل حد العناصر
    this.primitives += disjoint ? 1 + Math.floor(pts.length / 256) : 1;
  }

  /** تعبئة HATCH صلبة بعدة حلقات (الثقوب تظهر بقاعدة even-odd عند الرسم). */
  private addHatch(layer: LayerInfo, color: number, loops: number[][]): void {
    if (this.tooMany()) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pts of loops) {
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const x = pts[i] as number;
        const y = pts[i + 1] as number;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (minX > maxX) return;
    this.batch(layer, color).hatches.push({ loops: loops.map((l) => this.pool.alloc(l)), minX, minY, maxX, maxY });
    if (!this.startsHidden(layer)) {
      extendBounds(this.bounds, minX, minY);
      extendBounds(this.bounds, maxX, maxY);
    }
    layer.count++;
    // HATCH ضخم بنقاط كثيرة يُحتسب بوزنه كي يعمل حد العناصر
    this.primitives += 1 + Math.floor(loops.reduce((n, l) => n + l.length, 0) / 128);
  }

  private addPoint(layer: LayerInfo, color: number, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || this.tooMany()) return;
    this.batch(layer, color).points.push(x, y);
    if (!this.startsHidden(layer)) extendBounds(this.bounds, x, y);
    layer.count++;
    this.primitives++;
  }

  private addText(prim: TextPrim): void {
    if (!Number.isFinite(prim.x) || !Number.isFinite(prim.y) || this.tooMany()) return;
    let last = '';
    for (const name of this.blockStack) last = name;
    if (prim.src) prim.src.blk = last;
    const bk = last || '(model)';
    this.textByBlock.set(bk, (this.textByBlock.get(bk) ?? 0) + 1);
    const textVia = this.via.filter((name) => name !== prim.layer);
    if (textVia.length > 0) prim.via = textVia;
    this.texts.push(prim);
    if (!this.startsHidden(this.layer(prim.layer))) extendBounds(this.bounds, prim.x, prim.y);
    this.layer(prim.layer).count++;
    this.primitives++;
  }

  /** أين وقعت المجسمات بالنسبة لحدود الرسم الرئيسية: أبعدها وأقربها (لتشخيص التحويل الخاطئ). */
  private acisPlacement(): AcisPlacement {
    const b = this.bounds;
    const has = !isEmptyBounds(b);
    const padX = has ? (b.maxX - b.minX) * 0.1 : 0;
    const padY = has ? (b.maxY - b.minY) * 0.1 : 0;
    const cx = has ? (b.minX + b.maxX) / 2 : 0;
    const cy = has ? (b.minY + b.maxY) / 2 : 0;
    const inside: AcisPlacementSample[] = [];
    const outside: AcisPlacementSample[] = [];
    for (const s of this.acisSamples) {
      const w = s.world;
      const hit = has && w[2] >= b.minX - padX && w[0] <= b.maxX + padX && w[3] >= b.minY - padY && w[1] <= b.maxY + padY;
      (hit ? inside : outside).push(s);
    }
    const dist = (s: AcisPlacementSample): number => Math.hypot((s.world[0] + s.world[2]) / 2 - cx, (s.world[1] + s.world[3]) / 2 - cy);
    outside.sort((x, y) => dist(y) - dist(x));
    return { total: this.acisTotal, inside: inside.length, outside: outside.length, far: outside.slice(0, 6), near: inside.slice(0, 4) };
  }

  private emitAll(entities: readonly DxfEntity[], ctx: Context): void {
    for (const e of entities) {
      if (this.truncated) return;
      // نفاد الميزانية الزمنية: نتوقف ونعرض ما أُنجز (يُفحص كل 32 كيانًا لتكون الكلفة ضئيلة)
      if ((++this.tick & 31) === 0 && performance.now() > this.deadline) {
        this.truncated = true;
        this.timedOut = true;
        return;
      }
      if (this.depthNow === 0) {
        const t0 = performance.now();
        this.depthNow++;
        try {
          this.emit(e, ctx);
        } finally {
          this.depthNow--;
        }
        const rec = this.profile.get(e.type) ?? { ms: 0, n: 0 };
        rec.ms += performance.now() - t0;
        rec.n++;
        this.profile.set(e.type, rec);
      } else {
        this.depthNow++;
        try {
          this.emit(e, ctx);
        } finally {
          this.depthNow--;
        }
      }
    }
  }

  private emit(e: DxfEntity, ctx: Context): void {
    this.via = ctx.chain;
    if (e.type === 'INSERT') {
      this.emitInsert(e, ctx);
      return;
    }
    const layer = this.resolveLayer(e, ctx);
    const color = this.resolveColor(e, layer, ctx);
    const m = ctx.matrix;

    switch (e.type) {
      case 'LINE': {
        const pts = [e.a.x, e.a.y, e.b.x, e.b.y];
        transformFlat(m, pts);
        this.addPath(layer, color, pts, false, false);
        break;
      }
      case 'CIRCLE': {
        if (!(e.radius > 0)) break;
        const pts = circlePoints(e.center.x, e.center.y, e.radius);
        transformFlat(multiply(m, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z)), pts);
        this.addPath(layer, color, pts, true, false);
        break;
      }
      case 'ARC': {
        if (!(e.radius > 0)) break;
        const pts = arcPoints(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle);
        transformFlat(multiply(m, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z)), pts);
        this.addPath(layer, color, pts, false, false);
        break;
      }
      case 'ELLIPSE': {
        const minorSign = e.extrusion.z < 0 ? -1 : 1;
        const result = ellipsePoints(
          e.center.x,
          e.center.y,
          e.majorAxis.x,
          e.majorAxis.y,
          e.ratio,
          e.startParam,
          e.endParam,
          minorSign,
        );
        transformFlat(m, result.points);
        this.addPath(layer, color, result.points, result.closed, false);
        break;
      }
      case 'POLYLINE': {
        const pts = polylinePoints(e.vertices, e.closed);
        transformFlat(multiply(m, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z)), pts);
        this.addPath(layer, color, pts, e.closed, false);
        break;
      }
      case 'POINT': {
        const [x, y] = applyToPoint(m, e.position.x, e.position.y);
        this.addPoint(layer, color, x, y);
        break;
      }
      case 'SOLID': {
        const pts = e.points.flatMap((p) => [p.x, p.y]);
        transformFlat(multiply(m, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z)), pts);
        this.addPath(layer, color, pts, true, e.filled);
        break;
      }
      case 'VIEWPORT': {
        const x = applyToPoint(m, e.x0, e.y0);
        const y = applyToPoint(m, e.x1, e.y1);
        this.viewports.push({ x0: Math.min(x[0], y[0]), y0: Math.min(x[1], y[1]), x1: Math.max(x[0], y[0]), y1: Math.max(x[1], y[1]), k: e.k * Math.hypot(m[0], m[1]), vcx: e.vcx, vcy: e.vcy, rot: e.rot, frozen: e.frozen, layer: layer.name, ...(this.via?.length ? { via: this.via } : {}) });
        break;
      }
      case 'ACIS': {
        // مجسم: حوافه سلكيًا (الأسطح غير مرسومة)
        this.inSolid = true;
        let lb: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        let wb: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        try {
          for (const w of e.wires) {
            const pts = [...w];
            for (let i = 0; i + 1 < w.length; i += 2) {
              lb = [Math.min(lb[0], w[i] as number), Math.min(lb[1], w[i + 1] as number), Math.max(lb[2], w[i] as number), Math.max(lb[3], w[i + 1] as number)];
            }
            transformFlat(m, pts);
            for (let i = 0; i + 1 < pts.length; i += 2) {
              wb = [Math.min(wb[0], pts[i] as number), Math.min(wb[1], pts[i + 1] as number), Math.max(wb[2], pts[i] as number), Math.max(wb[3], pts[i + 1] as number)];
            }
            this.addPath(layer, color, pts, false, false);
          }
        } finally {
          this.inSolid = false;
        }
        this.acisTotal++;
        if (Number.isFinite(wb[0]) && Number.isFinite(wb[2])) {
          const marks = (this.batch(layer, color).marks ??= []);
          if (marks.length < MAX_ACIS_MARKS * 3) marks.push((wb[0] + wb[2]) / 2, (wb[1] + wb[3]) / 2, Math.max(wb[2] - wb[0], wb[3] - wb[1]));
        }
        if (this.acisSamples.length < MAX_ACIS_SAMPLES) {
          this.acisSamples.push({ kind: e.kind, handle: e.handle, block: ctx.block ?? '(model)', xf: e.xf, local: lb, world: wb, m: [...m] as AcisPlacementSample['m'] });
        }
        break;
      }
      case 'SPLINE': {
        const pts = splinePoints(e);
        transformFlat(m, pts);
        this.addPath(layer, color, pts, false, false);
        break;
      }
      case 'HATCH': {
        const hm = multiply(m, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z));
        const loops = e.loops.map((l) => {
          const p = [...l];
          transformFlat(hm, p);
          return p;
        });
        if (e.solid) this.addHatch(layer, color, loops);
        else {
          // خطوط النمط تُحسب في إحداثيات الكيان ثم تُحوَّل مع باقي الهندسة؛ الحدود ترسم دائمًا
          // نفس التهشير داخل كتلة مُدرَجة آلاف المرات: يُحسب مرة واحدة ويُعاد استعماله
          let seg: Float64Array | null | undefined = this.patternCache.get(e);
          if (seg === undefined) {
            seg = e.pattern ? patternSegments(e.loops, e.pattern) : null;
            this.patternCache.set(e, seg);
          }
          if (seg) {
            const flat = Array.from(seg);
            transformFlat(hm, flat);
            this.addPath(layer, color, flat, false, false, true);
          } else this.bump('HATCH(pattern)'); // لا بيانات نمط أو نمط أكثف من الحد: حدود فقط
          for (const loop of loops) this.addPath(layer, color, loop, true, false);
        }
        break;
      }
      case 'TEXT':
        this.emitText(e, layer, color, ctx);
        break;
      case 'MTEXT':
        this.emitMText(e, layer, color, ctx);
        break;
    }
  }

  private emitText(e: TextEntity, layer: LayerInfo, color: number, ctx: Context): void {
    this.textSeen++;
    if (!e.text.trim()) {
      this.textEmpty++;
      return;
    }
    if (!(e.height > 0)) {
      this.textZeroHeight++;
      this.bump('MTEXT(zero height)');
      return;
    }
    const m = multiply(ctx.matrix, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z));

    // محاذاة 3 (aligned) و5 (fit) تبدأ من نقطة الإدراج؛ نقطة 11 فيهما هي النهاية فقط
    const isFit = e.hAlign === 3 || e.hAlign === 5;
    const aligned = [1, 2, 4].includes(e.hAlign) || (e.vAlign !== 0 && !isFit);
    const anchor = aligned ? e.alignPoint : e.position;
    const [x, y] = applyToPoint(m, anchor.x, anchor.y);

    // 72: 0 يسار، 1 وسط، 2 يمين، 3 محاذاة، 4 منتصف، 5 ملاءمة
    let hAlign: HAlign = 'left';
    if (e.hAlign === 1 || e.hAlign === 4) hAlign = 'center';
    else if (e.hAlign === 2) hAlign = 'right';
    // 73: 0 خط الأساس، 1 أسفل، 2 منتصف، 3 أعلى
    let vAlign: VAlign = 'baseline';
    if (e.vAlign === 1) vAlign = 'bottom';
    else if (e.vAlign === 2 || e.hAlign === 4) vAlign = 'middle';
    else if (e.vAlign === 3) vAlign = 'top';

    const ts = textScaleOf(m);
    let height = e.height * ts.height;
    let rotationRad = e.rotation * DEG + rotationOf(m);
    let fit: TextPrim['fit'];
    if (isFit) {
      // النقطتان (10 و11) تحددان الطول والاتجاه؛ aligned يعدّل الارتفاع ليلائم، وfit يضغط العرض فقط
      const [x2, y2] = applyToPoint(m, e.alignPoint.x, e.alignPoint.y);
      const length = Math.hypot(x2 - x, y2 - y);
      if (length > 0 && Number.isFinite(length)) {
        rotationRad = Math.atan2(y2 - y, x2 - x);
        const mode = e.hAlign === 3 ? 'aligned' : 'fit';
        fit = { length, mode };
        if (mode === 'aligned') {
          // تقدير للارتفاع الفعلي (يُستعمل للاستبعاد والإحصاءات؛ الرسم يقيس بدقة)
          const natural = Math.max(1, e.text.length) * 0.55 * height * e.widthFactor * ts.widthFactor;
          height = height * (length / natural);
        }
        hAlign = 'left';
      }
    }

    this.addText({
      layer: layer.name,
      color,
      x,
      y,
      height,
      rotation: rotationRad,
      lines: [e.text],
      hAlign,
      vAlign,
      widthFactor: e.widthFactor * ts.widthFactor,
      ...(fit ? { fit } : {}),
      src: { k: 'T', h0: e.height, a: e.hAlign, blk: '', ...(e.annotative ? { anno: true } : {}) },
    });
  }

  private emitMText(e: MTextEntity, layer: LayerInfo, color: number, ctx: Context): void {
    const lines = cleanMText(e.text).split('\n');
    this.textSeen++;
    if (lines.every((l) => !l.trim())) {
      this.textEmpty++;
      return;
    }
    // ارتفاع مخزَّن صفر (شائع في نصوص خانات الجداول): الحجم الحقيقي من أبعاد الحروف 42/43 التي يحفظها AutoCAD
    const longestLen = lines.reduce((n, l) => Math.max(n, l.trim().length), 0);
    const hasExtW = e.extW !== undefined && e.extW > 0;
    const hasExtH = e.extH !== undefined && e.extH > 0;
    const zeroHeight = !(e.height > 0);
    if (zeroHeight && !hasExtW && !hasExtH) {
      this.textZeroHeight++;
      this.bump('MTEXT(zero height)');
      return;
    }
    const baseHeight = !zeroHeight ? e.height : 1;
    const m = multiply(ctx.matrix, ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z));
    const [x, y] = applyToPoint(m, e.position.x, e.position.y);

    // نقطة محاذاة غير صالحة (0 في نصوص خانات الجداول): الإحداثي هو مركز الخانة، فالمحاذاة وسط×وسط
    const attachment = e.attachment >= 1 && e.attachment <= 9 ? e.attachment : 5;
    const column = (attachment - 1) % 3;
    const row = Math.floor((attachment - 1) / 3);
    const hAlign: HAlign = column === 1 ? 'center' : column === 2 ? 'right' : 'left';
    const vAlign: VAlign = row === 1 ? 'middle' : row === 2 ? 'bottom' : 'top';

    const ts = textScaleOf(m);
    let height = baseHeight * (zeroHeight ? 1 : mtextHeightScale(e.text, baseHeight)) * ts.height;
    let fit: TextPrim['fit'];
    // AutoCAD يحفظ أبعاد الحروف الفعلية: ارتفاع الكتلة (43) هو الأوثق (أما 42 فقد يكون عرض الخانة لا الحروف).
    // إن كان الارتفاع المخزَّن صفرًا أو يكبر عن المستنتج من 43 بأكثر من الضعف فالمخزَّن غير ممثِّل لما يُعرض.
    const effHeight = zeroHeight ? 0 : height / ts.height;
    let hFromExtH = hasExtH ? (e.extH as number) / (1 + (lines.length - 1) * 1.4) : 0;
    // نص ملتفّ داخل عرض مرجعي: عدد الأسطر المقروء أقل من الفعلي فيتضخّم الارتفاع المستنتج.
    // نحدّه بما يتّسع لأطول سطر في العرض المرجعي (الأصغر أأمن من تراكب عملاق).
    if (hasExtH && zeroHeight && e.refW !== undefined && e.refW > 0 && longestLen > 0) {
      hFromExtH = Math.min(hFromExtH, e.refW / (0.55 * longestLen));
    }
    // سطر واحد غير مُدار ولا يلتفّ ولا يحمل \H: ارتفاع الحروف المحفوظ (43) هو الحقيقي حتى لو اختلف عن المخزَّن
    // بأقل من الضعف (أرقام ترقيم الملاحظات مخزَّنة بـ0.56 من حجمها الفعلي). النص المُدار يُحسب 43 فيه على إطار العالم.
    const plainSingle =
      hasExtH &&
      !zeroHeight &&
      lines.length === 1 &&
      !(e.refW !== undefined && e.refW > 0) &&
      Math.abs(e.rotation) < 1e-9 &&
      Math.abs(rotationOf(m)) < 1e-9 &&
      !/\\[HhSs]/.test(e.text) &&
      hFromExtH <= 2 * effHeight; // سقف التكبير: 43 أكبر بكثير يعني غالبًا قيمة شاذّة أو مسافة سطر لا ارتفاع حروف
    if (hasExtH && (zeroHeight || effHeight > 2 * hFromExtH)) {
      height = hFromExtH * ts.height;
    } else if (plainSingle && Math.abs(effHeight - hFromExtH) > 0.05 * hFromExtH) {
      height = hFromExtH * ts.height;
    } else if (!hasExtH && hasExtW) {
      // بلا 43: عرض الحروف (42) لأطول سطر
      const natural = Math.max(1, longestLen) * 0.55 * baseHeight;
      const k = (e.extW as number) / natural;
      if (zeroHeight || k < 0.45) {
        const sx = Math.hypot(m[0], m[1]);
        fit = { length: (e.extW as number) * sx, mode: 'aligned' };
        height = height * k;
      }
    }

    // عرض الحروف الفعلي 42 مخزَّن بخط الملف (غالبًا أضيق من خطنا: Arial Narrow مثلًا) ولا عرض مرجعي يلتفّ
    // عنده النص: نضغط أفقيًا إن زاد عرضنا المقيس عنه (ولا نمدّ أبدًا؛ القرار وقت الرسم بقياس فعلي).
    // الارتفاع يبقى كما هو.
    if (!fit && hasExtW && !(e.refW !== undefined && e.refW > 0) && longestLen > 0) {
      const ew = e.extW as number;
      const est = longestLen * 0.55 * (height / ts.height);
      if (ew < 1.25 * est && ew > 0.3 * est) fit = { length: ew * Math.hypot(m[0], m[1]), mode: 'shrink' };
    }

    this.addText({
      layer: layer.name,
      color,
      x,
      y,
      height,
      rotation: e.rotation * DEG + rotationOf(m),
      lines,
      hAlign,
      vAlign,
      widthFactor: ts.widthFactor,
      ...(fit ? { fit } : {}),
      src: {
        k: 'M',
        h0: e.height,
        a: e.attachment,
        blk: '',
        raw: e.text.slice(0, 120),
        ...(e.annotative ? { anno: true } : {}),
        ...(e.extW !== undefined ? { ew: e.extW } : {}),
        ...(e.extH !== undefined ? { eh: e.extH } : {}),
        ...(e.refW !== undefined ? { rw: e.refW } : {}),
        ...(e.attInferred ? { inf: true } : {}),
      },
    });
  }

  private emitInsert(e: InsertEntity, ctx: Context): void {
    if (ctx.depth >= MAX_INSERT_DEPTH) {
      this.bump('INSERT(depth)');
      return;
    }
    const block = this.doc.blocks.get(e.block) ?? this.blocksByUpper.get(e.block.toUpperCase());
    if (!block) {
      this.bump('INSERT(missing block)');
      return;
    }
    if (this.blockStack.has(block.name)) {
      this.bump('INSERT(cycle)');
      return;
    }
    const layer = this.resolveLayer(e, ctx);
    const color = this.resolveColor(e, layer, ctx);
    const ocs = ocsMatrix(e.extrusion.x, e.extrusion.y, e.extrusion.z);
    const angle = e.rotation * DEG;

    let columns = Math.max(1, e.columns);
    let rows = Math.max(1, e.rows);
    if (columns * rows > MAX_ARRAY_INSTANCES) {
      this.bump('INSERT(array too large)');
      columns = Math.min(columns, MAX_ARRAY_INSTANCES);
      rows = Math.max(1, Math.floor(MAX_ARRAY_INSTANCES / columns));
    }

    const toBase = translation(-block.basePoint.x, -block.basePoint.y);
    const scale = scaling(e.scale.x, e.scale.y);
    const place = multiply(translation(e.position.x, e.position.y), rotation(angle));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        if (this.truncated) return;
        if (++this.expansions > MAX_INSERT_EXPANSIONS) {
          this.truncated = true;
          return;
        }
        const offset = translation(c * e.columnSpacing, r * e.rowSpacing);
        const local = multiply(place, multiply(offset, multiply(scale, toBase)));
        this.blockStack.add(block.name);
        this.emitAll(block.entities, {
          matrix: multiply(ctx.matrix, multiply(ocs, local)),
          insertLayer: layer.name,
          blockColor: color,
          depth: ctx.depth + 1,
          chain: ctx.chain.includes(layer.name) ? ctx.chain : [...ctx.chain, layer.name],
          block: block.name,
        });
        this.blockStack.delete(block.name);
      }
    }
  }
}

/** يحوّل مستند DXF إلى مشهد مسطّح جاهز للرسم (الكتل محلولة والألوان محسومة). */
export function buildScene(doc: DxfDocument, options: BuildOptions = {}): Scene {
  return new SceneBuilder(doc, options).build();
}
