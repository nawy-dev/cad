import type { Bounds } from '../geometry/bounds';
import type { Scene, TextPrim, ViewportPrim } from '../scene/scene';
import { visibleWorldRect, type View } from '../view/viewport';
import { colorToCss, type Theme } from './aci';

export interface DrawOptions {
  /** أبعاد منطقة الرسم بوحدات CSS. */
  width: number;
  height: number;
  /** نسبة بكسلات الجهاز (devicePixelRatio). */
  dpr: number;
  theme: Theme;
  background: string;
  hiddenLayers: ReadonlySet<string>;
  /** أثناء اللمس/السحب: تخطّي النصوص لسرعة أعلى. */
  interactive?: boolean;
  /** مشهد الموديل: يُرسم داخل نوافذ العرض (scene.viewports) عند عرض ورقة الرسم. */
  model?: Scene | null;
  /** لقطات نوافذ العرض (تسرّع الحركة في ورقة الرسم). */
  cache?: ViewportCache;
}

/** أصغر ارتفاع نص (بكسل) يستحق الرسم. */
const MIN_TEXT_PX = 4;
/** أصغر من هذا لا يُرسم حتى كشريط (أقل من بكسل تقريبًا). */
const MIN_GREEK_PX = 1.2;
const MAX_TEXTS_INTERACTIVE = 800;
/** حد أقصى للنصوص المرسومة في الإطار الواحد. */
const MAX_TEXTS_PER_FRAME = 4000;
/** المسارات الأصغر من هذا (بكسل) لا تُرى فنتخطاها. */
const MIN_PATH_PX = 0.25;
/** مجسم أصغر من هذا (بكسل) يُرسم نقطة بدل حوافه. */
const MARK_MAX_PX = 4;
/** خطوة تبسيط الرؤوس (بكسل CSS): أدق في الرسم الكامل وأخشن أثناء الحركة. */
const STEP_IDLE_PX = 0.4;
const STEP_INTERACTIVE_PX = 1.2;

/** مخفي إن كانت طبقته أو طبقة أي INSERT حاوٍ مخفية. */
export function isHidden(hidden: ReadonlySet<string>, layer: string, via?: readonly string[]): boolean {
  if (hidden.has(layer)) return true;
  if (via) for (const name of via) if (hidden.has(name)) return true;
  return false;
}

function overlaps(rect: Bounds, minX: number, minY: number, maxX: number, maxY: number): boolean {
  return minX <= rect.maxX && maxX >= rect.minX && minY <= rect.maxY && maxY >= rect.minY;
}

/** مقاطع منفصلة (x1,y1,x2,y2 متتالية): كل مقطع moveTo/lineTo مستقل، دون ضم نهاية مقطع لبداية التالي. */
function traceSegments(ctx: CanvasRenderingContext2D, pts: Float64Array, scale: number, tx: number, ty: number): void {
  for (let i = 0; i + 3 < pts.length; i += 4) {
    ctx.moveTo((pts[i] as number) * scale + tx, ty - (pts[i + 1] as number) * scale);
    ctx.lineTo((pts[i + 2] as number) * scale + tx, ty - (pts[i + 3] as number) * scale);
  }
}

/**
 * يرسم مسارًا مع إسقاط الرؤوس الأقرب من minStep بكسل إلى آخر رأس مرسوم (آخر رأس يُرسم دائمًا).
 * في المنظر الكامل يحوي المسار الواحد عشرات الرؤوس داخل بكسل واحد، فلا فائدة من إرسالها للـ Canvas.
 */
function tracePath(
  ctx: CanvasRenderingContext2D,
  pts: Float64Array,
  closed: boolean,
  scale: number,
  tx: number,
  ty: number,
  minStep = 0,
): void {
  let lx = (pts[0] as number) * scale + tx;
  let ly = ty - (pts[1] as number) * scale;
  ctx.moveTo(lx, ly);
  const n = pts.length;
  for (let i = 2; i + 1 < n; i += 2) {
    const x = (pts[i] as number) * scale + tx;
    const y = ty - (pts[i + 1] as number) * scale;
    if (minStep > 0 && i + 3 < n && Math.abs(x - lx) < minStep && Math.abs(y - ly) < minStep) continue;
    ctx.lineTo(x, y);
    lx = x;
    ly = y;
  }
  if (closed) ctx.closePath();
}

const FONT_FAMILY = 'system-ui, "Segoe UI", Tahoma, sans-serif';
/** حجم مرجعي ثابت للقياس: عند الأحجام الصغيرة يتقرّب تقدّم الحروف فلا يكون العرض خطيًا في الحجم. */
const MEASURE_PX = 64;
/** عرض النص الطبيعي بوحدة em لكل نص ضغط (shrink): يُقاس مرة واحدة بحجم مرجعي بدل كل إطار. */
const shrinkEm = new WeakMap<TextPrim, number>();

function drawText(ctx: CanvasRenderingContext2D, t: TextPrim, view: View, px: number): void {
  const sx = t.x * view.scale + view.tx;
  const sy = view.ty - t.y * view.scale;
  const lineHeight = px * 1.4;
  const count = t.lines.length;

  // موضع السطر الأول بالنسبة للمرساة
  let firstBaseline: number;
  if (t.vAlign === 'top') firstBaseline = px;
  else if (t.vAlign === 'middle') firstBaseline = px - ((count - 1) * lineHeight + px) / 2;
  else if (t.vAlign === 'bottom') firstBaseline = -(count - 1) * lineHeight;
  else firstBaseline = 0;

  ctx.save();
  ctx.translate(sx, sy);
  if (t.rotation !== 0) ctx.rotate(-t.rotation);
  // الطول المستهدف يخص أطول سطر
  let widest = t.lines[0] as string;
  for (const l of t.lines) if (l.length > widest.length) widest = l;
  let natural = 0;
  if (t.fit && typeof ctx.measureText === 'function') {
    if (t.fit.mode === 'shrink' && px > 0) {
      let em = shrinkEm.get(t);
      if (em === undefined) {
        const prev = ctx.font;
        ctx.font = `${MEASURE_PX}px ${FONT_FAMILY}`;
        em = ctx.measureText(widest).width / MEASURE_PX;
        ctx.font = prev;
        shrinkEm.set(t, em);
      }
      natural = em * Number(px.toFixed(1));
    } else natural = ctx.measureText(widest).width;
  }
  if (t.fit && natural > 0) {
    const k = (t.fit.length * view.scale) / natural;
    if (t.fit.mode === 'aligned') ctx.scale(k, k);
    else if (t.fit.mode === 'shrink') {
      // خط الملف أضيق من خطنا: نضغط أفقيًا فقط عند الحاجة (لا نمدّ أبدًا)
      const kk = k / (t.widthFactor || 1);
      ctx.scale(t.widthFactor, 1);
      if (kk < 1) ctx.scale(kk, 1);
    } else ctx.scale(k, 1);
  } else if (t.widthFactor !== 1) ctx.scale(t.widthFactor, 1);
  ctx.textAlign = t.hAlign;
  ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < count; i++) {
    ctx.fillText(t.lines[i] as string, 0, firstBaseline + i * lineHeight);
  }
  ctx.restore();
}

/** يرسم المشهد على Canvas. الإحداثيات تُحوَّل يدويًا لإبقاء سماكة الخط ثابتة (1 بكسل). */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  view: View,
  options: DrawOptions,
): void {
  const { width, height, dpr } = options;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = options.background;
  ctx.fillRect(0, 0, width, height);
  // الموديل داخل نوافذ العرض أولًا، ثم الورقة فوقه (الإطارات وختم اللوحة)
  if (options.model && scene.viewports) {
    for (const vp of scene.viewports) drawViewportContent(ctx, options.model, vp, view, options);
  }
  drawContent(ctx, scene, view, options, visibleWorldRect(view, width, height));
}

/** سطح رسم خارج الشاشة لتخزين محتوى نافذة (يُحقن في الاختبارات). */
export interface OffscreenSurface {
  canvas: CanvasImageSource & { width: number; height: number };
  ctx: CanvasRenderingContext2D;
}

/** أكبر مساحة (بكسل جهاز) نخزّنها لنافذة واحدة؛ الأكبر يُرسم مباشرة دون تخزين. */
const MAX_CACHE_PIXELS = 12_000_000;

function defaultSurface(w: number, h: number): OffscreenSurface | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d');
      return ctx ? { canvas: c, ctx: ctx as unknown as CanvasRenderingContext2D } : null;
    }
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      return ctx ? { canvas: c, ctx } : null;
    }
  } catch {
    /* لا دعم: نرسم مباشرة */
  }
  return null;
}

interface CacheEntry {
  surface: OffscreenSurface;
  /** موضع اللقطة وحجمها على الشاشة (CSS) عند التخزين. */
  x: number;
  y: number;
  w: number;
  h: number;
  view: View;
  model: Scene;
  hidden: ReadonlySet<string>;
  theme: Theme;
  dpr: number;
}

/** مجموع بكسلات اللقطات المخزّنة معًا (≈128MB)؛ الأقدم يُخلى عند التجاوز. */
const MAX_TOTAL_CACHE_PIXELS = 32_000_000;
/** خارج هذا النطاق من نسبة التكبير تُهمل اللقطة ونرجع للرسم الحي (صورة مكبّرة جدًا تبدو مشوّهة). */
const CACHE_MIN_RATIO = 0.25;
const CACHE_MAX_RATIO = 4;

function pixelsOf(e: CacheEntry): number {
  return e.surface.canvas.width * e.surface.canvas.height;
}

/**
 * لقطات نوافذ العرض: الرسم الكامل (عند السكون) يُخزَّن، وأثناء السحب/التكبير نعرض اللقطة مُزاحة/مُكبَّرة
 * بدل مسح الموديل (ملايين المسارات) لكل نافذة في كل إطار. تُعاد صياغتها عند أول رسم كامل بعد الحركة.
 */
export class ViewportCache {
  private entries = new Map<ViewportPrim, CacheEntry>();
  private owner: Scene | null = null;
  private total = 0;
  constructor(readonly make: (w: number, h: number) => OffscreenSurface | null = defaultSurface) {}

  /** يُستدعى في بداية كل رسم: تغيّر الموديل يحرّر كل اللقطات القديمة. */
  begin(model: Scene): void {
    if (this.owner !== model) {
      this.clear();
      this.owner = model;
    }
  }
  clear(): void {
    for (const e of this.entries.values()) this.release(e);
    this.entries.clear();
    this.total = 0;
  }
  private release(e: CacheEntry): void {
    // تصغير السطح يعيد ذاكرته فورًا (Safari يتأخر في تحريرها)
    try {
      e.surface.canvas.width = 0;
      e.surface.canvas.height = 0;
    } catch {
      /* سطح غير قابل للتعديل */
    }
  }
  get(vp: ViewportPrim, model: Scene, options: DrawOptions): CacheEntry | undefined {
    const e = this.entries.get(vp);
    if (!e) return undefined;
    return e.model === model && e.hidden === options.hiddenLayers && e.theme === options.theme && e.dpr === options.dpr ? e : undefined;
  }
  /** سطح بالحجم المطلوب: يُعاد استعمال سطح النافذة السابق إن طابقه، وإلا يُحرَّر ويُنشأ جديد. */
  acquire(vp: ViewportPrim, w: number, h: number): OffscreenSurface | null {
    const old = this.entries.get(vp);
    if (old && old.surface.canvas.width === w && old.surface.canvas.height === h) {
      this.entries.delete(vp);
      this.total -= pixelsOf(old);
      old.surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
      old.surface.ctx.clearRect(0, 0, w, h);
      return old.surface;
    }
    this.drop(vp);
    return this.make(w, h);
  }
  drop(vp: ViewportPrim): void {
    const old = this.entries.get(vp);
    if (!old) return;
    this.entries.delete(vp);
    this.total -= pixelsOf(old);
    this.release(old);
  }
  set(vp: ViewportPrim, e: CacheEntry): void {
    this.drop(vp);
    this.entries.set(vp, e);
    this.total += pixelsOf(e);
    // الأقدم أولًا (ترتيب الإدراج) حتى نعود تحت الميزانية، ولا نُخلي ما أضفناه الآن
    for (const [k, v] of this.entries) {
      if (this.total <= MAX_TOTAL_CACHE_PIXELS || k === vp) break;
      this.drop(k);
      void v;
    }
  }
}

interface ViewportGeometry {
  sx0: number;
  sy0: number;
  sx1: number;
  sy1: number;
  s0x: number;
  s0y: number;
  rot: number;
  sub: View;
  rect: Bounds;
}

/** هندسة رسم نافذة على الشاشة الحالية، أو null إن لم يكن هناك ما يُرسم. */
function viewportGeometry(model: Scene, vp: ViewportPrim, view: View, options: DrawOptions, margin = 0): ViewportGeometry | null {
  const { scale, tx, ty } = view;
  // إطار النافذة على الشاشة (y مقلوب)، مقصوصًا بحدود اللوحة (وهامش اختياري لتغطية الحركة)
  const mx = options.width * margin, my = options.height * margin;
  const sx0 = Math.max(-mx, Math.min(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const sx1 = Math.min(options.width + mx, Math.max(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const sy0 = Math.max(-my, Math.min(ty - vp.y0 * scale, ty - vp.y1 * scale));
  const sy1 = Math.min(options.height + my, Math.max(ty - vp.y0 * scale, ty - vp.y1 * scale));
  if (!(sx1 > sx0) || !(sy1 > sy0)) return null;
  if (sx1 - sx0 < 4 || sy1 - sy0 < 4) return null; // أصغر من بضع بكسلات: لا يستحق مسح الموديل
  // x_شاشة = (x_ورقة)·s + tx مع x_ورقة = vpC + k·(x − vc): نطوي ذلك في عرض جديد للموديل
  const cxPaper = (vp.x0 + vp.x1) / 2;
  const cyPaper = (vp.y0 + vp.y1) / 2;
  const rot = vp.rot || 0;
  // بلا دوران: عرض مباشر. معه: نُدير اللوحة حول مركز النافذة (مبدأ إحداثيات محلي) ثم نرسم بعرض محلي
  // x_محلي = sk·(x − vcx)، y_محلي = −sk·(y − vcy)، والدوران α = −rot على اللوحة (y لأسفل).
  const sk = vp.k * scale;
  const s0x = cxPaper * scale + tx;
  const s0y = ty - cyPaper * scale;
  const sub: View = rot === 0
    ? { scale: sk, tx: tx + (cxPaper - vp.k * vp.vcx) * scale, ty: ty - (cyPaper - vp.k * vp.vcy) * scale }
    : { scale: sk, tx: -sk * vp.vcx, ty: sk * vp.vcy };
  if (!(sub.scale > 0) || !Number.isFinite(sub.scale)) return null;
  let rect: Bounds;
  if (rot === 0) {
    rect = visibleWorldRect({ scale: sub.scale, tx: sub.tx - sx0, ty: sub.ty - sy0 }, sx1 - sx0, sy1 - sy0);
  } else {
    // المنطقة المرئية = غلاف زوايا مستطيل القصّ بعد تدويرها عكسيًا إلى الإحداثيات المحلية ثم إلى الموديل
    const c = Math.cos(rot), s = Math.sin(rot);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of [[sx0, sy0], [sx1, sy0], [sx1, sy1], [sx0, sy1]] as const) {
      const dx = px - s0x, dy = py - s0y;
      const lx = dx * c - dy * s; // محلي = Rot(+rot)·(شاشة − مركز النافذة)، عكس rotate(−rot) المطبّق على اللوحة
      const ly = dx * s + dy * c;
      const mx = (lx - sub.tx) / sub.scale;
      const my = (sub.ty - ly) / sub.scale;
      minX = Math.min(minX, mx); maxX = Math.max(maxX, mx);
      minY = Math.min(minY, my); maxY = Math.max(maxY, my);
    }
    rect = { minX, minY, maxX, maxY };
  }
  // نافذة تطلّ على منطقة لا يوجد فيها شيء من الموديل (مثلًا مرجع بعيد): لا داعي لمسح ملايين المسارات
  // (الحدود لا تشمل طبقات مخفية افتراضيًا؛ فإن أُظهرت إحداها نتخطى هذا الاستبعاد حتى لا نُسقط هندستها)
  const hiddenStillHidden = model.layers.every((l) => !l.hiddenByDefault || options.hiddenLayers.has(l.name));
  if (hiddenStillHidden) {
    const hit = (b: Bounds | undefined): boolean => !!b && overlaps(rect, b.minX, b.minY, b.maxX, b.maxY);
    if (!hit(model.bounds) && !hit(model.stats.solidBounds)) return null;
  }
  return { sx0, sy0, sx1, sy1, s0x, s0y, rot, sub, rect };
}

function paintViewport(ctx: CanvasRenderingContext2D, model: Scene, g: ViewportGeometry, options: DrawOptions): void {
  ctx.save();
  try {
    ctx.beginPath();
    ctx.rect(g.sx0, g.sy0, g.sx1 - g.sx0, g.sy1 - g.sy0);
    ctx.clip();
    if (g.rot !== 0) {
      ctx.translate(g.s0x, g.s0y);
      ctx.rotate(-g.rot);
    }
    drawContent(ctx, model, g.sub, options, g.rect);
  } finally {
    ctx.restore();
  }
}

/** يرسم الموديل داخل إطار نافذة العرض فقط: تحويل منتظم ورقة←موديل مع قصّ بالإطار. */
function drawViewportContent(
  ctx: CanvasRenderingContext2D,
  model: Scene,
  vp: ViewportPrim,
  view: View,
  options: DrawOptions,
): void {
  if (isHidden(options.hiddenLayers, vp.layer, vp.via)) return;
  const cache = options.cache;
  cache?.begin(model);
  const cached = cache?.get(vp, model, options);
  // أثناء الحركة: اللقطة المخزّنة مُزاحة ومُكبَّرة (أو كما هي إن لم يتغير العرض) بدل إعادة المسح
  if (cache && cached) {
    const r = view.scale / cached.view.scale;
    const usable = options.interactive ? r >= CACHE_MIN_RATIO && r <= CACHE_MAX_RATIO : sameView(cached.view, view);
    if (usable) {
      const clip = viewportFrame(vp, view, options);
      if (!clip) return;
      const dw = (cached.surface.canvas.width / cached.dpr) * r;
      const dh = (cached.surface.canvas.height / cached.dpr) * r;
      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]);
        ctx.clip();
        ctx.drawImage(cached.surface.canvas, r * cached.x + view.tx - r * cached.view.tx, r * cached.y + view.ty - r * cached.view.ty, dw, dh);
      } finally {
        ctx.restore();
      }
      return;
    }
  }
  if (cache && !options.interactive) {
    // لقطة تمتد خارج اللوحة بنصف أبعادها لتغطية السحب؛ تتراجع للوحة وحدها إن كبرت عن الميزانية
    for (const margin of [0.5, 0]) {
      const g = viewportGeometry(model, vp, view, options, margin);
      if (!g) break;
      // أصل السطح على شبكة بكسلات الجهاز: لا إعادة أخذ عينات (تمويه) عند النسخ
      const ox = Math.floor(g.sx0 * options.dpr) / options.dpr;
      const oy = Math.floor(g.sy0 * options.dpr) / options.dpr;
      const pw = Math.ceil((g.sx1 - ox) * options.dpr), ph = Math.ceil((g.sy1 - oy) * options.dpr);
      if (pw * ph > MAX_CACHE_PIXELS) continue;
      try {
        const surf = cache.acquire(vp, pw, ph);
        if (!surf) break;
        surf.ctx.setTransform(options.dpr, 0, 0, options.dpr, -ox * options.dpr, -oy * options.dpr);
        paintViewport(surf.ctx, model, g, options);
        ctx.drawImage(surf.canvas, ox, oy, pw / options.dpr, ph / options.dpr);
        cache.set(vp, { surface: surf, x: ox, y: oy, w: g.sx1 - ox, h: g.sy1 - oy, view: { ...view }, model, hidden: options.hiddenLayers, theme: options.theme, dpr: options.dpr });
        return;
      } catch {
        cache.drop(vp); // فشل السطح (ذاكرة/سياق): نرسم مباشرة
        break;
      }
    }
    cache.drop(vp);
  }
  const g = viewportGeometry(model, vp, view, options);
  if (!g) return;
  paintViewport(ctx, model, g, options);
}

function sameView(a: View, b: View): boolean {
  return a.scale === b.scale && a.tx === b.tx && a.ty === b.ty;
}

/** مستطيل إطار النافذة على الشاشة الحالية مقصوصًا بحدود اللوحة: [x0, y0, x1, y1]. */
function viewportFrame(vp: ViewportPrim, view: View, options: DrawOptions): [number, number, number, number] | null {
  const { scale, tx, ty } = view;
  const x0 = Math.max(0, Math.min(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const x1 = Math.min(options.width, Math.max(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const y0 = Math.max(0, Math.min(ty - vp.y0 * scale, ty - vp.y1 * scale));
  const y1 = Math.min(options.height, Math.max(ty - vp.y0 * scale, ty - vp.y1 * scale));
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

/** رسم محتوى مشهد (مسارات ونصوص) دون مسح الخلفية؛ rect = المنطقة المرئية بإحداثيات المشهد. */
function drawContent(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  view: View,
  options: DrawOptions,
  rect: Bounds,
): void {
  const { theme, hiddenLayers } = options;
  const { scale, tx, ty } = view;

  const minWorldSize = (options.interactive ? MIN_PATH_PX * 4 : MIN_PATH_PX) / scale;
  const step = options.interactive ? STEP_INTERACTIVE_PX : STEP_IDLE_PX;

  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const batch of scene.batches) {
    if (isHidden(hiddenLayers, batch.layer, batch.via)) continue;
    const css = colorToCss(batch.color, theme);

    if (batch.fills.length > 0) {
      ctx.fillStyle = css;
      ctx.beginPath();
      for (const p of batch.fills) {
        if (!overlaps(rect, p.minX, p.minY, p.maxX, p.maxY)) continue;
        tracePath(ctx, p.pts, true, scale, tx, ty, step);
      }
      ctx.fill();
    }

    if (batch.hatches.length > 0) {
      ctx.fillStyle = css;
      for (const h of batch.hatches) {
        if (!overlaps(rect, h.minX, h.minY, h.maxX, h.maxY)) continue;
        ctx.beginPath();
        for (const loop of h.loops) tracePath(ctx, loop, true, scale, tx, ty);
        ctx.fill('evenodd');
      }
    }

    if (batch.paths.length > 0 || batch.fills.length > 0 || batch.hatches.length > 0) {
      ctx.strokeStyle = css;
      ctx.beginPath();
      for (const p of batch.paths) {
        if (!overlaps(rect, p.minX, p.minY, p.maxX, p.maxY)) continue;
        if (p.maxX - p.minX < minWorldSize && p.maxY - p.minY < minWorldSize) continue;
        if (p.disjoint) traceSegments(ctx, p.pts, scale, tx, ty);
        else tracePath(ctx, p.pts, p.closed, scale, tx, ty, step);
      }
      for (const p of batch.fills) {
        if (!overlaps(rect, p.minX, p.minY, p.maxX, p.maxY)) continue;
        tracePath(ctx, p.pts, true, scale, tx, ty, step);
      }
      for (const h of batch.hatches) {
        if (!overlaps(rect, h.minX, h.minY, h.maxX, h.maxY)) continue;
        for (const loop of h.loops) tracePath(ctx, loop, true, scale, tx, ty);
      }
      ctx.stroke();
    }

    if (batch.points.length > 0) {
      ctx.fillStyle = css;
      for (let i = 0; i + 1 < batch.points.length; i += 2) {
        const x = batch.points[i] as number;
        const y = batch.points[i + 1] as number;
        if (x < rect.minX || x > rect.maxX || y < rect.minY || y > rect.maxY) continue;
        ctx.fillRect(x * scale + tx - 1.5, ty - y * scale - 1.5, 3, 3);
      }
    }

    // مجسم أصغر من بضعة بكسلات: حوافه شبه غير مرئية، فنضع نقطة في مركزه (تختفي حين يكبر فتظهر الحواف)
    const marks = batch.marks;
    if (marks && marks.length > 0) {
      ctx.fillStyle = css;
      const maxWorld = MARK_MAX_PX / scale;
      for (let i = 0; i + 2 < marks.length; i += 3) {
        if ((marks[i + 2] as number) > maxWorld) continue;
        const x = marks[i] as number;
        const y = marks[i + 1] as number;
        if (x < rect.minX || x > rect.maxX || y < rect.minY || y > rect.maxY) continue;
        ctx.fillRect(x * scale + tx - 1.5, ty - y * scale - 1.5, 3, 3);
      }
    }
  }

  if (scene.texts.length === 0) return;

  ctx.direction = 'ltr';
  let drawn = 0;
  let currentColor = '';
  // أثناء الحركة نرسم عددًا محدودًا من النصوص بدل إخفائها كلها (يختفي المحتوى ثم يعود فيربك القارئ)
  const maxTexts = options.interactive ? MAX_TEXTS_INTERACTIVE : MAX_TEXTS_PER_FRAME;
  for (const t of scene.texts) {
    if (isHidden(hiddenLayers, t.layer, t.via)) continue;
    const px = t.height * scale;
    if (px < MIN_GREEK_PX) continue;
    // استبعاد النصوص البعيدة عن المنطقة المرئية (بهامش بحجم النص)
    const margin = Math.max(t.height * (t.lines.length + 2) * 4, t.fit ? t.fit.length : 0);
    if (!overlaps(rect, t.x - margin, t.y - margin, t.x + margin, t.y + margin)) continue;

    const css = colorToCss(t.color, theme);
    if (css !== currentColor) {
      ctx.fillStyle = css;
      currentColor = css;
    }
    if (px < MIN_TEXT_PX) {
      drawGreeked(ctx, t, view, px);
    } else {
      ctx.font = `${px.toFixed(1)}px ${FONT_FAMILY}`;
      drawText(ctx, t, view, px);
    }
    if (++drawn >= maxTexts) break;
  }
}

/**
 * نص أصغر من أن يُقرأ: شريط رفيع بطوله التقريبي في موضعه (كما تفعل برامج CAD)،
 * كي يعرف المستخدم أن هنا نصًا ويكبّر إليه بدل أن يظن أنه غير موجود.
 */
function drawGreeked(ctx: CanvasRenderingContext2D, t: TextPrim, view: View, px: number): void {
  const longest = t.lines.reduce((n, l) => Math.max(n, l.length), 0);
  const w = Math.max(2, longest * px * 0.55 * t.widthFactor);
  const h = Math.max(1, px * 0.6);
  const sx = t.x * view.scale + view.tx;
  const sy = view.ty - t.y * view.scale;
  const x0 = t.hAlign === 'center' ? -w / 2 : t.hAlign === 'right' ? -w : 0;
  ctx.save();
  ctx.globalAlpha = 0.7;
  ctx.translate(sx, sy);
  if (t.rotation !== 0) ctx.rotate(-t.rotation);
  ctx.fillRect(x0, -h, w, h);
  ctx.restore();
}
