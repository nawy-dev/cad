import type { DxfBlock, DxfEntity } from './types';

/**
 * نصوص خانات الجداول (بلوكات *T…) تُحفظ بنقطة محاذاة 0 غير صالحة، مع أن بعضها وسط الخانة (القيم)
 * وبعضها أعلى اليسار (التسميات). الفرق الوحيد موضع النقطة داخل الخانة التي ترسمها خطوط البلوك نفسه،
 * فنستنتج المحاذاة من موضعها: قريبة من اليسار/اليمين/الأعلى/الأسفل أو في الوسط.
 */
interface VSeg { x: number; y0: number; y1: number }
interface HSeg { y: number; x0: number; x1: number }

function collectSegments(entities: readonly DxfEntity[], tol: number): { v: VSeg[]; h: HSeg[] } {
  const v: VSeg[] = [];
  const h: HSeg[] = [];
  const add = (ax: number, ay: number, bx: number, by: number): void => {
    if (Math.abs(ax - bx) <= tol && Math.abs(ay - by) > tol) v.push({ x: ax, y0: Math.min(ay, by), y1: Math.max(ay, by) });
    else if (Math.abs(ay - by) <= tol && Math.abs(ax - bx) > tol) h.push({ y: ay, x0: Math.min(ax, bx), x1: Math.max(ax, bx) });
  };
  for (const e of entities) {
    if (e.type === 'LINE') add(e.a.x, e.a.y, e.b.x, e.b.y);
    else if (e.type === 'POLYLINE') {
      const p = e.vertices;
      for (let i = 0; i + 1 < p.length; i++) add((p[i] as { x: number }).x, (p[i] as { y: number }).y, (p[i + 1] as { x: number }).x, (p[i + 1] as { y: number }).y);
      if (e.closed && p.length > 2) {
        const a = p[p.length - 1] as { x: number; y: number };
        const b = p[0] as { x: number; y: number };
        add(a.x, a.y, b.x, b.y);
      }
    }
  }
  return { v, h };
}

/** يعدّل attachment لنصوص MTEXT غير الصالحة داخل كتلة جدول. يعيد عدد ما عُدِّل. */
export function inferCellAlignments(block: DxfBlock): number {
  if (!block.name.startsWith('*T') && !block.name.startsWith('*t')) return 0;
  return inferInEntities(block.entities, false);
}

/**
 * نفس الاستنتاج لكيانات ورقة الرسم (إطار العنوان يُرسم هناك خطوطًا ونصوصًا بنقطة محاذاة 0).
 * هنا نقبل الخانة فقط إن كانت بحجم معقول مقارنةً بالنص، فلا نُحاذي نصًا طليقًا بإطار الورقة كله.
 */
export function inferPaperAlignments(entities: readonly DxfEntity[]): number {
  return inferInEntities(entities, true);
}

function inferInEntities(entities: readonly DxfEntity[], paper: boolean): number {
  const texts = entities.filter((e) => e.type === 'MTEXT' && !(e.attachment >= 1 && e.attachment <= 9));
  if (texts.length === 0) return 0;
  let span = 1;
  for (const e of entities) {
    if (e.type === 'LINE') span = Math.max(span, Math.abs(e.a.x), Math.abs(e.a.y), Math.abs(e.b.x), Math.abs(e.b.y));
  }
  const tol = span * 1e-6;
  // الحماية تُفحص قبل بناء المقاطع كي لا نخصّص مئات الآلاف من الكائنات ثم نرميها
  if (texts.length * entities.length * 4 > 30_000_000) return 0; // حماية من كتل ضخمة جدًا
  const { v, h } = collectSegments(entities, tol);
  if (v.length < 2 || h.length < 2) return 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  if (paper) {
    for (const s of v) {
      minX = Math.min(minX, s.x);
      maxX = Math.max(maxX, s.x);
    }
    for (const s of h) {
      minY = Math.min(minY, s.y);
      maxY = Math.max(maxY, s.y);
    }
  }
  let changed = 0;
  const hits: StackHit[] = [];
  const unresolved: MText[] = [];
  for (const e of texts) {
    if (e.type !== 'MTEXT') continue;
    // النص المُدار: الصف/العمود هنا بإحداثيات العالم بينما المحاذاة في إطار النص، فلا نخمّن
    if (paper && Math.abs(e.rotation) > 1e-9) continue;
    const { x, y } = e.position;
    let left = -Infinity;
    let right = Infinity;
    for (const s of v) {
      if (y < s.y0 - tol || y > s.y1 + tol) continue;
      if (s.x <= x + tol && s.x > left) left = s.x;
      if (s.x > x + tol && s.x < right) right = s.x;
    }
    let bottom = -Infinity;
    let top = Infinity;
    for (const s of h) {
      if (x < s.x0 - tol || x > s.x1 + tol) continue;
      if (s.y <= y + tol && s.y > bottom) bottom = s.y;
      if (s.y > y + tol && s.y < top) top = s.y;
    }
    if (!Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(bottom) || !Number.isFinite(top)) {
      if (paper) unresolved.push(e);
      continue;
    }
    if (paper) {
      const ch = e.height > 0 ? e.height : (e.extH ?? 0);
      if (ch === 0 || top - bottom > ch * 20 || right - left > ch * 400) {
        unresolved.push(e);
        continue;
      }
      // خانة تغطّي معظم الإطار ليست خانة جدول (عنوان كبير داخل حدود الورقة مثلًا)
      if (top - bottom > 0.5 * (maxY - minY) || right - left > 0.5 * (maxX - minX)) continue;
    }
    const dx = (x - left) / (right - left);
    const dyTop = (top - y) / (top - bottom);
    const col = dx < 0.25 ? 0 : dx > 0.75 ? 2 : 1;
    const row = dyTop < 0.25 ? 0 : dyTop > 0.75 ? 2 : 1;
    e.attachment = 1 + row * 3 + col;
    e.attInferred = true;
    changed++;
    if (paper) hits.push({ e, x, y, hh: (e.extH ?? 0) > 0 ? (e.extH as number) : e.height, col, row, top, bottom });
  }
  if (paper && hits.length > 0 && hits.length < 20000) {
    changed += harmonizeStacks(hits);
    changed += adoptColumn(hits, unresolved);
  }
  return changed;
}

type MText = Extract<DxfEntity, { type: 'MTEXT' }>;
interface StackHit { e: MText; x: number; y: number; hh: number; col: number; row: number; top: number; bottom: number }

/**
 * أسطر متراصّة بنفس x وارتفاع النص (قائمة ملاحظات، كل سطر MTEXT مستقل) يجب أن تتّفق في الصف:
 * تصنيف كل سطر بمفرده في خانة كبيرة يخلط أعلى/وسط فيتراكب سطران. نعتمد صف أعلى سطر في السلسلة.
 */
function harmonizeStacks(hits: StackHit[]): number {
  const sorted = [...hits].sort((a, b) => a.col - b.col || a.x - b.x || b.y - a.y);
  let fixed = 0;
  let i = 0;
  while (i < sorted.length) {
    const first = sorted[i] as StackHit;
    const chain: StackHit[] = [first];
    let j = i + 1;
    let prev = first;
    while (j < sorted.length) {
      const c = sorted[j] as StackHit;
      // نقارن بالسطر السابق مباشرةً (لا بالأول) وبنفس الخانة، وبتباعد رأسي بحجم تباعد أسطر MTEXT
      const sameCol = c.col === first.col && Math.abs(c.x - prev.x) <= 0.3 * first.hh;
      const sameSize = Math.abs(c.hh - first.hh) <= 0.1 * first.hh;
      const sameCell = Math.abs(c.top - first.top) <= 1e-9 * (1 + Math.abs(first.top)) && Math.abs(c.bottom - first.bottom) <= 1e-9 * (1 + Math.abs(first.bottom));
      const gap = prev.y - c.y;
      if (!sameCol || !sameSize || !sameCell || gap <= 0 || gap > 1.8 * first.hh) break;
      chain.push(c);
      prev = c;
      j++;
    }
    if (chain.length > 1) {
      for (const c of chain) {
        if (c.row !== first.row) {
          c.e.attachment = 1 + first.row * 3 + c.col;
          c.row = first.row;
          fixed++;
        }
      }
    }
    i = j;
  }
  return fixed;
}

/** نص لم نجد له خانة مغلقة لكنه على نفس عمود تسميات استُنتجت يسارية: يأخذ محاذاة أقرب تسمية في العمود. */
function adoptColumn(hits: StackHit[], unresolved: MText[]): number {
  const left = hits.filter((h) => h.col === 0);
  if (left.length === 0) return 0;
  let n = 0;
  for (const e of unresolved) {
    const hh = (e.extH ?? 0) > 0 ? (e.extH as number) : e.height;
    if (!(hh > 0)) continue;
    let best: StackHit | null = null;
    let bestDy = Infinity;
    for (const c of left) {
      if (Math.abs(c.x - e.position.x) > 1.5 * hh) continue;
      const dy = Math.abs(c.y - e.position.y);
      if (dy < bestDy) {
        bestDy = dy;
        best = c;
      }
    }
    if (best && bestDy < 40 * hh) {
      e.attachment = 1 + best.row * 3;
      e.attInferred = true;
      n++;
    }
  }
  return n;
}
