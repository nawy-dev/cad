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

/** يرسم الموديل داخل إطار نافذة العرض فقط: تحويل منتظم ورقة←موديل مع قصّ بالإطار. */
function drawViewportContent(
  ctx: CanvasRenderingContext2D,
  model: Scene,
  vp: ViewportPrim,
  view: View,
  options: DrawOptions,
): void {
  if (isHidden(options.hiddenLayers, vp.layer, vp.via)) return;
  const { scale, tx, ty } = view;
  // إطار النافذة على الشاشة (y مقلوب)، مقصوصًا بحدود اللوحة
  const sx0 = Math.max(0, Math.min(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const sx1 = Math.min(options.width, Math.max(vp.x0 * scale + tx, vp.x1 * scale + tx));
  const sy0 = Math.max(0, Math.min(ty - vp.y0 * scale, ty - vp.y1 * scale));
  const sy1 = Math.min(options.height, Math.max(ty - vp.y0 * scale, ty - vp.y1 * scale));
  if (!(sx1 > sx0) || !(sy1 > sy0)) return;
  if (sx1 - sx0 < 4 || sy1 - sy0 < 4) return; // أصغر من بضع بكسلات: لا يستحق مسح الموديل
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
  if (!(sub.scale > 0) || !Number.isFinite(sub.scale)) return;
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
  ctx.save();
  try {
    ctx.beginPath();
    ctx.rect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    ctx.clip();
    if (rot !== 0) {
      ctx.translate(s0x, s0y);
      ctx.rotate(-rot);
    }
    drawContent(ctx, model, sub, options, rect);
  } finally {
    ctx.restore();
  }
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
