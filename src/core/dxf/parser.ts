import { decodeAsm, extractAsmChunks, normalizeHandle, type AsmChunks } from '../acis/acds';
import { sabWireframeEx } from '../acis/sab';
import { inferCellAlignments, inferPaperAlignments } from './table-cells';
import { polylinePoints, TAU, type PolylineVertex } from '../geometry/arc';
import { edgesToLoop, filterIslandStyle, type HatchEdge } from '../geometry/hatch';
import { LoadError } from './errors';
import { cleanMText, cleanPlainText } from './text';
import { tokenize, type Tokens } from './tokenizer';
import {
  BYLAYER,
  type DxfBlock,
  type DxfDocument,
  type DxfEntity,
  type DxfLayer,
  type InsertEntity,
  type PolylineEntity,
  type Vec2,
  type Vec3,
  type SolidSample,
  type AcisStats,
  type ViewportEntity,
} from './types';

/** سجل واحد: من رمز المجموعة 0 (نوع الكيان) حتى السجل التالي. */
interface Rec {
  type: string;
  /** فهرس زوج النوع (0, TYPE). */
  start: number;
  /** نهاية غير شاملة. */
  end: number;
}

interface Section {
  name: string;
  start: number;
  end: number;
}

interface Colored {
  layer: string;
  aci: number;
  trueColor?: number;
  paperSpace?: boolean;
  invisible?: boolean;
  annotative?: boolean;
}

const num = (value: string): number => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

const int = (value: string): number => Math.trunc(num(value));

function newExtrusion(): Vec3 {
  return { x: 0, y: 0, z: 1 };
}

function forEachPair(t: Tokens, r: Rec, fn: (code: number, value: string) => void): void {
  for (let i = r.start + 1; i < r.end; i++) fn(t.codes[i] as number, t.values[i] as string);
}

function readCommon(code: number, value: string, e: Colored): void {
  if (code === 8) {
    e.layer = value.trim() || '0';
  } else if (code === 62) {
    const aci = int(value);
    e.aci = aci < 0 || aci > 256 ? BYLAYER : aci;
  } else if (code === 420) {
    e.trueColor = int(value) & 0xffffff;
  } else if (code === 67) {
    if (int(value) === 1) e.paperSpace = true;
  } else if (code === 60) {
    if (int(value) === 1) e.invisible = true;
  } else if (code === 1001) {
    if (value.trim() === 'AcadAnnotative') e.annotative = true;
  }
}

function readExtrusion(code: number, value: string, ext: Vec3): void {
  if (code === 210) ext.x = num(value);
  else if (code === 220) ext.y = num(value);
  else if (code === 230) ext.z = num(value);
}

function splitRecords(t: Tokens, from: number, to: number): Rec[] {
  const records: Rec[] = [];
  let current: Rec | null = null;
  for (let i = from; i < to; i++) {
    if (t.codes[i] === 0) {
      if (current) current.end = i;
      current = { type: (t.values[i] as string).trim().toUpperCase(), start: i, end: to };
      records.push(current);
    }
  }
  return records;
}

function findSections(t: Tokens): Section[] {
  const sections: Section[] = [];
  let i = 0;
  while (i < t.length) {
    const isSection = t.codes[i] === 0 && (t.values[i] as string).trim().toUpperCase() === 'SECTION';
    if (isSection && t.codes[i + 1] === 2) {
      const name = (t.values[i + 1] as string).trim().toUpperCase();
      const start = i + 2;
      let end = start;
      while (
        end < t.length &&
        !(t.codes[end] === 0 && (t.values[end] as string).trim().toUpperCase() === 'ENDSEC')
      ) {
        end++;
      }
      sections.push({ name, start, end });
      i = end + 1;
    } else {
      i++;
    }
  }
  return sections;
}

// ───────────────────────── الكيانات ─────────────────────────

function parseLine(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'LINE' }> = {
    type: 'LINE',
    layer: '0',
    aci: BYLAYER,
    a: { x: 0, y: 0 },
    b: { x: 0, y: 0 },
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.a.x = num(v);
    else if (code === 20) e.a.y = num(v);
    else if (code === 11) e.b.x = num(v);
    else if (code === 21) e.b.y = num(v);
    else readCommon(code, v, e);
  });
  return e;
}

function parseCircle(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'CIRCLE' }> = {
    type: 'CIRCLE',
    layer: '0',
    aci: BYLAYER,
    center: { x: 0, y: 0 },
    radius: 0,
    extrusion: newExtrusion(),
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.center.x = num(v);
    else if (code === 20) e.center.y = num(v);
    else if (code === 40) e.radius = num(v);
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  return e;
}

function parseArc(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'ARC' }> = {
    type: 'ARC',
    layer: '0',
    aci: BYLAYER,
    center: { x: 0, y: 0 },
    radius: 0,
    startAngle: 0,
    endAngle: 360,
    extrusion: newExtrusion(),
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.center.x = num(v);
    else if (code === 20) e.center.y = num(v);
    else if (code === 40) e.radius = num(v);
    else if (code === 50) e.startAngle = num(v);
    else if (code === 51) e.endAngle = num(v);
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  return e;
}

function parseEllipse(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'ELLIPSE' }> = {
    type: 'ELLIPSE',
    layer: '0',
    aci: BYLAYER,
    center: { x: 0, y: 0 },
    majorAxis: { x: 1, y: 0 },
    ratio: 1,
    startParam: 0,
    endParam: TAU,
    extrusion: newExtrusion(),
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.center.x = num(v);
    else if (code === 20) e.center.y = num(v);
    else if (code === 11) e.majorAxis.x = num(v);
    else if (code === 21) e.majorAxis.y = num(v);
    else if (code === 40) e.ratio = num(v);
    else if (code === 41) e.startParam = num(v);
    else if (code === 42) e.endParam = num(v);
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  return e;
}

function parseLwPolyline(t: Tokens, r: Rec): DxfEntity {
  const e: PolylineEntity = {
    type: 'POLYLINE',
    layer: '0',
    aci: BYLAYER,
    vertices: [],
    closed: false,
    extrusion: newExtrusion(),
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.vertices.push({ x: num(v), y: 0, bulge: 0 });
    else if (code === 20) {
      const last = e.vertices[e.vertices.length - 1];
      if (last) last.y = num(v);
    } else if (code === 42) {
      const last = e.vertices[e.vertices.length - 1];
      if (last) last.bulge = num(v);
    } else if (code === 70) e.closed = (int(v) & 1) === 1;
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  return e;
}

/** POLYLINE القديم مع VERTEX التابعة له. يعيد الفهرس التالي بعد SEQEND. */
function parsePolyline(
  t: Tokens,
  records: Rec[],
  index: number,
  unsupported: Record<string, number>,
): { entity: DxfEntity | null; next: number } {
  const header = records[index] as Rec;
  const e: PolylineEntity = {
    type: 'POLYLINE',
    layer: '0',
    aci: BYLAYER,
    vertices: [],
    closed: false,
    extrusion: newExtrusion(),
  };
  let flags = 0;
  forEachPair(t, header, (code, v) => {
    if (code === 70) flags = int(v);
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  e.closed = (flags & 1) === 1;

  let j = index + 1;
  while (j < records.length && (records[j] as Rec).type === 'VERTEX') {
    let x = 0;
    let y = 0;
    let bulge = 0;
    let vertexFlags = 0;
    forEachPair(t, records[j] as Rec, (code, v) => {
      if (code === 10) x = num(v);
      else if (code === 20) y = num(v);
      else if (code === 42) bulge = num(v);
      else if (code === 70) vertexFlags = int(v);
    });
    // 16 = نقطة تحكم لمنحنى (ليست جزءًا من المسار)، و128 = وجه شبكة
    if ((vertexFlags & 16) === 0 && (vertexFlags & 128) === 0) e.vertices.push({ x, y, bulge });
    j++;
  }
  if (j < records.length && (records[j] as Rec).type === 'SEQEND') j++;

  // 16 = شبكة ثلاثية الأبعاد، 64 = شبكة وجوه
  if ((flags & 16) !== 0 || (flags & 64) !== 0) {
    unsupported['POLYLINE(MESH)'] = (unsupported['POLYLINE(MESH)'] ?? 0) + 1;
    return { entity: null, next: j };
  }
  return { entity: e, next: j };
}

function parsePoint(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'POINT' }> = {
    type: 'POINT',
    layer: '0',
    aci: BYLAYER,
    position: { x: 0, y: 0 },
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.position.x = num(v);
    else if (code === 20) e.position.y = num(v);
    else readCommon(code, v, e);
  });
  return e;
}

/**
 * TEXT، وكذلك ATTRIB (قيمة سمة الكتلة) بنفس البنية مع فروق: المحاذاة العمودية في 74 بدل 73،
 * والرمز 70 أعلامه (1 = سمة مخفية). الوسم (2) لا يُرسم، تُرسم القيمة (1) فقط.
 */
function parseText(t: Tokens, r: Rec, attrib = false): DxfEntity {
  const e: Extract<DxfEntity, { type: 'TEXT' }> = {
    type: 'TEXT',
    layer: '0',
    aci: BYLAYER,
    position: { x: 0, y: 0 },
    alignPoint: { x: 0, y: 0 },
    height: 1,
    text: '',
    rotation: 0,
    widthFactor: 1,
    hAlign: 0,
    vAlign: 0,
    extrusion: newExtrusion(),
  };
  // سمة متعددة الأسطر (R2018+): بعد 101 يأتي MTEXT مضمّن برموز لها معانٍ مختلفة؛ نأخذ نصه فقط
  let embedded = false;
  let embeddedText = '';
  forEachPair(t, r, (code, v) => {
    if (attrib && code === 101) {
      embedded = true;
      return;
    }
    if (embedded) {
      if (code === 1 || code === 3) embeddedText += v;
      return;
    }
    if (code === 10) e.position.x = num(v);
    else if (code === 20) e.position.y = num(v);
    else if (code === 11) e.alignPoint.x = num(v);
    else if (code === 21) e.alignPoint.y = num(v);
    else if (code === 40) e.height = num(v);
    else if (code === 41) e.widthFactor = num(v) || 1;
    else if (code === 50) e.rotation = num(v);
    else if (code === 72) e.hAlign = int(v);
    else if (code === (attrib ? 74 : 73)) e.vAlign = int(v);
    else if (attrib && code === 70) {
      if ((int(v) & 1) !== 0) e.invisible = true;
    } else if (code === 1) e.text = cleanPlainText(v);
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  if (embedded && embeddedText) e.text = cleanMText(embeddedText).replace(/\s*\n\s*/g, ' ').trim();
  // نقطة المحاذاة (11) صالحة فقط عندما تكون المحاذاة غير الافتراضية
  if (e.hAlign === 0 && e.vAlign === 0) e.alignPoint = { ...e.position };
  return e;
}

function parseMText(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'MTEXT' }> = {
    type: 'MTEXT',
    layer: '0',
    aci: BYLAYER,
    position: { x: 0, y: 0 },
    height: 1,
    text: '',
    rotation: 0,
    attachment: 1,
    extrusion: newExtrusion(),
  };
  let chunks = '';
  let tail = '';
  let direction: Vec2 | null = null;
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.position.x = num(v);
    else if (code === 20) e.position.y = num(v);
    else if (code === 40) e.height = num(v);
    else if (code === 71) e.attachment = int(v);
    else if (code === 41) e.refW = num(v);
    else if (code === 42) e.extW = num(v);
    else if (code === 43) e.extH = num(v);
    else if (code === 3) chunks += v;
    else if (code === 1) tail = v;
    else if (code === 50) e.rotation = num(v);
    else if (code === 11) direction = { x: num(v), y: direction?.y ?? 0 };
    else if (code === 21) direction = { x: direction?.x ?? 0, y: num(v) };
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  e.text = chunks + tail;
  // اتجاه النص (11/21) يتقدم على زاوية الدوران (50) عند وجوده
  if (direction) {
    const d = direction as Vec2;
    e.rotation = (Math.atan2(d.y, d.x) * 180) / Math.PI;
  }
  return e;
}

/** SOLID/TRACE (مملوء) و3DFACE (إطار). */
function parseSolid(t: Tokens, r: Rec, filled: boolean): DxfEntity {
  const p: Vec2[] = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  const e: Extract<DxfEntity, { type: 'SOLID' }> = {
    type: 'SOLID',
    layer: '0',
    aci: BYLAYER,
    points: [],
    filled,
    extrusion: newExtrusion(),
  };
  let hasFourth = false;
  forEachPair(t, r, (code, v) => {
    if (code >= 10 && code <= 13) (p[code - 10] as Vec2).x = num(v);
    else if (code >= 20 && code <= 23) {
      (p[code - 20] as Vec2).y = num(v);
      if (code === 23) hasFourth = true;
    } else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  const [p0, p1, p2, p3] = p as [Vec2, Vec2, Vec2, Vec2];
  const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;
  if (!hasFourth || same(p2, p3)) {
    e.points = [p0, p1, p2];
  } else {
    // SOLID يخزّن الرأس الرابع قبل الثالث في ترتيب الرسم
    e.points = filled ? [p0, p1, p3, p2] : [p0, p1, p2, p3];
  }
  return e;
}

function parseSpline(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'SPLINE' }> = {
    type: 'SPLINE',
    layer: '0',
    aci: BYLAYER,
    degree: 3,
    knots: [],
    controlPoints: [],
    weights: [],
    fitPoints: [],
  };
  forEachPair(t, r, (code, v) => {
    if (code === 71) e.degree = int(v);
    else if (code === 40) e.knots.push(num(v));
    else if (code === 41) e.weights.push(num(v));
    else if (code === 10) e.controlPoints.push({ x: num(v), y: 0 });
    else if (code === 20) {
      const last = e.controlPoints[e.controlPoints.length - 1];
      if (last) last.y = num(v);
    } else if (code === 11) e.fitPoints.push({ x: num(v), y: 0 });
    else if (code === 21) {
      const last = e.fitPoints[e.fitPoints.length - 1];
      if (last) last.y = num(v);
    } else readCommon(code, v, e);
  });
  return e;
}

/** حالة حافة قيد القراءة داخل حلقة HATCH. */
interface EdgeDraft {
  type: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r: number;
  ratio: number;
  start: number;
  end: number;
  ccw: boolean;
  degree: number;
  knots: number[];
  weights: number[];
  control: Vec2[];
}

function draftToEdge(d: EdgeDraft): HatchEdge | null {
  switch (d.type) {
    case 1:
      return { kind: 'line', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 };
    case 2:
      return { kind: 'arc', cx: d.x1, cy: d.y1, r: d.r, start: d.start, end: d.end, ccw: d.ccw };
    case 3:
      return { kind: 'ellipse', cx: d.x1, cy: d.y1, mx: d.x2, my: d.y2, ratio: d.ratio, start: d.start, end: d.end, ccw: d.ccw };
    case 4:
      return d.control.length >= 2
        ? { kind: 'spline', degree: d.degree || 3, knots: d.knots, weights: d.weights, control: d.control }
        : null;
    default:
      return null;
  }
}

/**
 * HATCH: نقرأ حلقات الحدود فقط (بوليلاين أو حواف خط/قوس/قطع ناقص/سبلاين).
 * بيانات النمط والبذور بعد الرمز 75 تُتجاهل لأن رموزها تتعارض مع رموز الهندسة.
 */
function parseHatch(t: Tokens, r: Rec): DxfEntity {
  const e: Extract<DxfEntity, { type: 'HATCH' }> = {
    type: 'HATCH',
    layer: '0',
    aci: BYLAYER,
    solid: false,
    loops: [],
    extrusion: newExtrusion(),
  };
  let started = false;
  let done = false;
  let verts: PolylineVertex[] | null = null;
  let polyClosed = true;
  let edges: HatchEdge[] | null = null;
  let draft: EdgeDraft | null = null;

  const newDraft = (type: number): EdgeDraft => ({
    type, x1: 0, y1: 0, x2: 0, y2: 0, r: 0, ratio: 1, start: 0, end: 360, ccw: true,
    degree: 3, knots: [], weights: [], control: [],
  });
  const closeEdge = () => {
    if (draft && edges) {
      const edge = draftToEdge(draft);
      if (edge) edges.push(edge);
    }
    draft = null;
  };
  const closeLoop = () => {
    closeEdge();
    let flat: number[] = [];
    if (verts) flat = polylinePoints(verts, polyClosed);
    else if (edges) flat = edgesToLoop(edges);
    if (flat.length >= 6) e.loops.push(flat);
    verts = null;
    edges = null;
  };

  // بعد 75 تأتي بيانات النمط: كل سطر يبدأ بـ 53 ثم 43/44 (نقطة) و45/46 (إزاحة)، وما بعدها (79/49 شرطات، 98/10/20 بذور) نتجاهله
  type PatLine = { angle: number; bx: number; by: number; ox: number; oy: number };
  let pat = null as PatLine | null;
  const pattern: PatLine[] = [];
  forEachPair(t, r, (code, v) => {
    if (done) {
      if (code === 53) {
        pat = { angle: num(v), bx: 0, by: 0, ox: 0, oy: 0 };
        pattern.push(pat);
      } else if (pat) {
        if (code === 43) pat.bx = num(v);
        else if (code === 44) pat.by = num(v);
        else if (code === 45) pat.ox = num(v);
        else if (code === 46) pat.oy = num(v);
        else if (code === 98 || code === 47) pat = null; // بدأت البذور: انتهى التعريف
      }
      return;
    }
    if (code === 75) {
      closeLoop();
      e.loops = filterIslandStyle(e.loops, int(v));
      done = true;
      return;
    }
    if (code === 70 && !started) {
      e.solid = int(v) === 1;
      return;
    }
    if (code === 91) {
      started = true;
      return;
    }
    if (code === 92) {
      closeLoop();
      if ((int(v) & 2) !== 0) {
        verts = [];
        polyClosed = true;
      } else {
        edges = [];
      }
      return;
    }
    if (verts) {
      if (code === 73) polyClosed = int(v) !== 0;
      else if (code === 10) verts.push({ x: num(v), y: 0, bulge: 0 });
      else if (code === 20) {
        const last = verts[verts.length - 1];
        if (last) last.y = num(v);
      } else if (code === 42) {
        const last = verts[verts.length - 1];
        if (last) last.bulge = num(v);
      }
      return;
    }
    if (edges) {
      if (code === 72) {
        closeEdge();
        draft = newDraft(int(v));
        return;
      }
      if (draft) {
        const d = draft as EdgeDraft;
        if (code === 10) {
          if (d.type === 4) d.control.push({ x: num(v), y: 0 });
          else d.x1 = num(v);
        } else if (code === 20) {
          if (d.type === 4) {
            const last = d.control[d.control.length - 1];
            if (last) last.y = num(v);
          } else d.y1 = num(v);
        } else if (code === 11) d.x2 = num(v);
        else if (code === 21) d.y2 = num(v);
        else if (code === 40) {
          if (d.type === 2) d.r = num(v);
          else if (d.type === 3) d.ratio = num(v);
          else if (d.type === 4) d.knots.push(num(v));
        } else if (code === 42 && d.type === 4) d.weights.push(num(v));
        else if (code === 50) d.start = num(v);
        else if (code === 51) d.end = num(v);
        else if (code === 73 && d.type !== 4) d.ccw = int(v) !== 0;
        else if (code === 94) d.degree = int(v);
        return;
      }
    }
    if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else if (!started) readCommon(code, v, e);
  });
  closeLoop();
  if (!e.solid && pattern.length > 0) e.pattern = pattern;
  return e;
}

function newInsert(block: string): InsertEntity {
  return {
    type: 'INSERT',
    layer: '0',
    aci: BYLAYER,
    block,
    position: { x: 0, y: 0 },
    scale: { x: 1, y: 1 },
    rotation: 0,
    columns: 1,
    rows: 1,
    columnSpacing: 0,
    rowSpacing: 0,
    extrusion: newExtrusion(),
  };
}

function parseInsert(t: Tokens, r: Rec): { entity: InsertEntity; attribsFollow: boolean } {
  const e = newInsert('');
  let attribsFollow = false;
  forEachPair(t, r, (code, v) => {
    if (code === 2) e.block = v.trim();
    else if (code === 10) e.position.x = num(v);
    else if (code === 20) e.position.y = num(v);
    else if (code === 41) e.scale.x = num(v) || 1;
    else if (code === 42) e.scale.y = num(v) || 1;
    else if (code === 50) e.rotation = num(v);
    else if (code === 70) e.columns = Math.max(1, int(v));
    else if (code === 71) e.rows = Math.max(1, int(v));
    else if (code === 44) e.columnSpacing = num(v);
    else if (code === 45) e.rowSpacing = num(v);
    else if (code === 66) attribsFollow = int(v) === 1;
    else if (code >= 210 && code <= 230) readExtrusion(code, v, e.extrusion);
    else readCommon(code, v, e);
  });
  return { entity: e, attribsFollow };
}

/** DIMENSION يرسم كتلته المجهولة (*D1...) فنعامله كـ INSERT بدون تحويل. */
function parseDimension(t: Tokens, r: Rec): InsertEntity {
  const e = newInsert('');
  forEachPair(t, r, (code, v) => {
    if (code === 2) e.block = v.trim();
    else readCommon(code, v, e);
  });
  return e;
}

/** ACAD_TABLE: اسم الكتلة (2) وموضع الإدراج (10/20)؛ باقي بيانات الخلايا غير لازمة للرسم. */
function parseTableRef(t: Tokens, r: Rec): InsertEntity {
  const e = newInsert('');
  let gotX = false;
  let gotY = false;
  forEachPair(t, r, (code, v) => {
    if (code === 2) e.block = v.trim();
    // أول نقطة إدراج فقط: بقية رموز 10/20 في ACAD_TABLE اتجاهات وهوامش لا مواضع
    else if (code === 10 && !gotX) {
      gotX = true;
      e.position.x = num(v);
    } else if (code === 20 && !gotY) {
      gotY = true;
      e.position.y = num(v);
    } else if (code === 10 || code === 20) return;
    else readCommon(code, v, e);
  });
  return e;
}

/**
 * LEADER: خط الإشارة يُرسم كمسار مفتوح من رؤوسه (رؤوس 10/20). رأس السهم والنص المرتبط لا يُقرآن هنا
 * (النص كيان MTEXT/TEXT مستقل في الملف، والسهم صغير). المنحنى (72=1) يُرسم بخطوطه المستقيمة بين الرؤوس.
 */
function parseLeader(t: Tokens, r: Rec): DxfEntity {
  const e: PolylineEntity = {
    type: 'POLYLINE',
    layer: '0',
    aci: BYLAYER,
    vertices: [],
    closed: false,
    extrusion: newExtrusion(),
  };
  forEachPair(t, r, (code, v) => {
    if (code === 10) e.vertices.push({ x: num(v), y: 0, bulge: 0 });
    else if (code === 20) {
      const last = e.vertices[e.vertices.length - 1];
      if (last) last.y = num(v);
    } else readCommon(code, v, e); // رؤوس LEADER بإحداثيات العالم (WCS): لا نقرأ الـ extrusion فلا ينعكس الرسم
  });
  return e;
}

/**
 * MULTILEADER: خطوط الإشارة فقط. كل مجموعة "LEADER_LINE{ ... }" (304 ... 305) تعطي مسارًا من نقاطها 10/20.
 * نص الـ MULTILEADER نفسه (MTEXT داخل CONTEXT_DATA) لا يُرسم، ويُحصى كغير مدعوم بشرح واضح.
 */
function parseMultiLeader(t: Tokens, r: Rec, unsupported: Record<string, number>): DxfEntity[] {
  const base = parseLeaderBase();
  const out: PolylineEntity[] = [];
  let current: PolylineEntity | null = null;
  const mk = (): PolylineEntity => parseLeaderBase();
  const flush = (): void => {
    if (current && current.vertices.length >= 2) out.push(current);
    current = null;
  };
  let text = '';
  let hasText = false;
  let loc: Vec2 | null = null;
  let height = 0;
  let dir: Vec2 | null = null;
  forEachPair(t, r, (code, v) => {
    if (code === 304 && v.trim() === 'LEADER_LINE{') {
      flush();
      current = mk();
    } else if (code === 305 || code === 303 || code === 301) flush(); // 303/301 تحميان من ملف ينقصه 305
    else if (current && code === 10) current.vertices.push({ x: num(v), y: 0, bulge: 0 });
    else if (current && code === 20) {
      const last = current.vertices[current.vertices.length - 1];
      if (last) last.y = num(v);
    } else if (!current && code === 304 && v.trim() !== '') {
      hasText = true;
      text = v;
    } else if (!current && code === 12) loc = { x: num(v), y: loc?.y ?? 0 };
    else if (!current && code === 22) loc = { x: loc?.x ?? 0, y: num(v) };
    else if (!current && code === 41) height = num(v);
    else if (!current && code === 13) dir = { x: num(v), y: dir?.y ?? 0 };
    else if (!current && code === 23) dir = { x: dir?.x ?? 0, y: num(v) };
    else if (!current) readCommon(code, v, base);
  });
  flush();
  const entities: DxfEntity[] = out.map((e) => ({ ...base, vertices: e.vertices, extrusion: e.extrusion }));
  if (hasText) {
    const at = loc as Vec2 | null;
    if (at && height > 0) {
      const d = dir as Vec2 | null;
      const m: Extract<DxfEntity, { type: 'MTEXT' }> = {
        type: 'MTEXT',
        layer: base.layer,
        aci: base.aci,
        position: at,
        height,
        text,
        rotation: d && (d.x !== 0 || d.y !== 0) ? (Math.atan2(d.y, d.x) * 180) / Math.PI : 0,
        attachment: 1,
        extrusion: newExtrusion(),
      };
      if (base.trueColor !== undefined) m.trueColor = base.trueColor;
      if (base.paperSpace) m.paperSpace = true;
      if (base.invisible) m.invisible = true;
      entities.push(m);
    } else unsupported['MULTILEADER(text)'] = (unsupported['MULTILEADER(text)'] ?? 0) + 1;
  }
  return entities;
}

function parseLeaderBase(): PolylineEntity {
  return { type: 'POLYLINE', layer: '0', aci: BYLAYER, vertices: [], closed: false, extrusion: newExtrusion() };
}

interface PendingRef {
  label: Extract<DxfEntity, { type: 'TEXT' }>;
  kind: string;
  handle: string;
}

const UNDERLAYS = new Set(['PDFUNDERLAY', 'DWFUNDERLAY', 'DGNUNDERLAY']);
const REF_DEFS = new Set(['IMAGEDEF', 'PDFDEFINITION', 'DWFDEFINITION', 'DGNDEFINITION']);

/**
 * IMAGE وUNDERLAY (PDF/DWF/DGN) مراجع لملفات خارجية لا نعرض محتواها. نرسم إطارًا في موضعها
 * مع تسمية باسم الملف المرتبط (يُحلّ لاحقًا من قسم OBJECTS)، ليعرف المستخدم أن هنا معلومة ناقصة وأين.
 * الإطار: IMAGE من متجهي البكسل وحجم الصورة؛ UNDERLAY من حدود القص (11/21) إن وُجدت.
 */
function parseExternalRef(t: Tokens, r: Rec, refs: PendingRef[] | undefined): DxfEntity[] {
  const underlay = UNDERLAYS.has(r.type);
  const kind = r.type === 'IMAGE' ? 'IMAGE' : r.type.replace('UNDERLAY', '');
  const frame: PolylineEntity = parseLeaderBase();
  const ins = { x: 0, y: 0 };
  const u = { x: 1, y: 0 };
  const v = { x: 0, y: 1 };
  const px = { w: 0, h: 0 };
  const scale = { x: 1, y: 1 };
  let rot = 0;
  let handle = '';
  const clip: Array<{ x: number; y: number }> = [];
  forEachPair(t, r, (code, val) => {
    switch (code) {
      case 10: ins.x = num(val); break;
      case 20: ins.y = num(val); break;
      case 11: if (underlay) clip.push({ x: num(val), y: 0 }); else u.x = num(val); break;
      case 21: if (underlay) { const c = clip[clip.length - 1]; if (c) c.y = num(val); } else u.y = num(val); break;
      case 12: v.x = num(val); break;
      case 22: v.y = num(val); break;
      case 13: px.w = num(val); break;
      case 23: px.h = num(val); break;
      case 41: scale.x = num(val) || 1; break;
      case 42: scale.y = num(val) || 1; break;
      case 50: rot = num(val); break;
      case 340: handle = val.trim().toUpperCase(); break;
      default: readCommon(code, val, frame);
    }
  });

  const corners: Array<{ x: number; y: number }> = [];
  if (!underlay) {
    if (px.w > 0 && px.h > 0) {
      for (const [a, b] of [[0, 0], [px.w, 0], [px.w, px.h], [0, px.h]] as const) {
        corners.push({ x: ins.x + u.x * a + v.x * b, y: ins.y + u.y * a + v.y * b });
      }
    }
  } else if (clip.length >= 2) {
    const pts =
      clip.length === 2
        ? [
            { x: clip[0]!.x, y: clip[0]!.y },
            { x: clip[1]!.x, y: clip[0]!.y },
            { x: clip[1]!.x, y: clip[1]!.y },
            { x: clip[0]!.x, y: clip[1]!.y },
          ]
        : clip;
    const rad = (rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (const c of pts) {
      const x = c.x * scale.x;
      const y = c.y * scale.y;
      corners.push({ x: ins.x + x * cos - y * sin, y: ins.y + x * sin + y * cos });
    }
  }

  const out: DxfEntity[] = [];
  let anchor = ins;
  let height = 1;
  if (corners.length >= 3) {
    out.push({ ...frame, closed: true, vertices: corners.map((c) => ({ x: c.x, y: c.y, bulge: 0 })) });
    anchor = corners[corners.length - 1] as { x: number; y: number }; // أعلى اليسار تقريبًا
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const short = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (short > 0) height = short / 25;
  }
  const label: Extract<DxfEntity, { type: 'TEXT' }> = {
    type: 'TEXT',
    layer: frame.layer,
    aci: frame.aci,
    position: { x: anchor.x, y: anchor.y },
    alignPoint: { x: anchor.x, y: anchor.y },
    height,
    text: kind,
    rotation: 0,
    widthFactor: 1,
    hAlign: 0,
    vAlign: 3,
    extrusion: newExtrusion(),
  };
  if (frame.trueColor !== undefined) label.trueColor = frame.trueColor;
  if (frame.paperSpace) label.paperSpace = true;
  if (frame.invisible) label.invisible = true;
  out.push(label);
  refs?.push({ label, kind, handle });
  return out;
}

/**
 * VIEWPORT: نافذة على الموديل في ورقة الرسم. محتواها غير معروض، فنرسم إطارها مع مقياسها
 * (ارتفاع الورق ÷ ارتفاع العرض في الموديل) كي يعرف المستخدم مكانها والمقياس.
 */
function parseViewport(t: Tokens, r: Rec): { out: DxfEntity[]; live: boolean; approx: boolean } {
  const frame: PolylineEntity = parseLeaderBase();
  let cx = 0, cy = 0, w = 0, h = 0, viewH = 0, id = -1;
  // مركز العرض (DCS) وهدفه (WCS) واتجاه النظر والدوران: المركز في الموديل = الهدف + المركز (منظر علوي بلا دوران)
  let vcx = 0, vcy = 0, tgx = 0, tgy = 0, dx = 0, dy = 0, dz = 1, twist = 0, frozen = 0, status = 1, flags = 0;
  forEachPair(t, r, (code, val) => {
    switch (code) {
      case 10: cx = num(val); break;
      case 20: cy = num(val); break;
      case 40: w = num(val); break;
      case 41: h = num(val); break;
      case 45: viewH = num(val); break;
      case 12: vcx = num(val); break;
      case 22: vcy = num(val); break;
      case 17: tgx = num(val); break; // نقطة الهدف (وليس 13/23 فهي نقطة الالتقاط)
      case 27: tgy = num(val); break;
      case 16: dx = num(val); break;
      case 26: dy = num(val); break;
      case 36: dz = num(val); break;
      case 51: twist = num(val); break;
      case 331: frozen++; break;
      case 68: status = int(val); break;
      case 90: flags = int(val); break;
      case 69: id = int(val); break;
      default: readCommon(code, val, frame);
    }
  });
  if (id === 1 || !(w > 0) || !(h > 0)) return { out: [], live: true, approx: false }; // النافذة الأولى هي الورقة نفسها
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const out: DxfEntity[] = [{ ...frame, closed: true, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x: x as number, y: y as number, bulge: 0 })) }];
  const ratio = viewH > 0 ? h / viewH : 0;
  const scaleText = ratio > 0 ? (ratio >= 1 ? `${Number(ratio.toPrecision(3))}:1` : `1:${Number((1 / ratio).toPrecision(3))}`) : '';
  const label: Extract<DxfEntity, { type: 'TEXT' }> = {
    type: 'TEXT', layer: frame.layer, aci: frame.aci,
    position: { x: x0 + w * 0.02, y: y1 - h * 0.02 }, alignPoint: { x: x0 + w * 0.02, y: y1 - h * 0.02 },
    height: Math.max(Math.min(w, h) / 25, 1e-9), text: scaleText ? `VIEWPORT ${scaleText}` : 'VIEWPORT',
    rotation: 0, widthFactor: 1, hAlign: 0, vAlign: 3, extrusion: newExtrusion(),
  };
  if (frame.trueColor !== undefined) label.trueColor = frame.trueColor;
  if (frame.paperSpace) label.paperSpace = true;
  if (frame.invisible) label.invisible = true;
  out.push(label);
  // محتوى النافذة يُرسم فقط للمنظر العلوي بلا دوران وبارتفاع عرض صالح؛ غير ذلك يبقى في «لم تُرسم»
  const top = Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && dz > 0.999999;
  const k = h / viewH;
  // status ≤ 0: نافذة مطفأة (0) أو غير نشطة: لا يُرسم محتواها
  const live = top && viewH > 0 && Number.isFinite(k) && k > 0 && [vcx, vcy, tgx, tgy, twist].every(Number.isFinite);
  // ما لا نطبّقه بعد: طبقات مجمّدة في النافذة، قصّ غير مستطيل (16384)، منظور (1): يُرسم تقريبيًا ويبقى التنبيه
  // الدوران (51، درجات): يدور الموديل بزاوية +twist (كما في ezdxf)؛ إشارته غير محقَّقة على AutoCAD فنعدّه تقريبيًا
  const tw = twist % 360; // مضاعفات 360° = بلا دوران
  const rot = Math.abs(tw) < 1e-9 || Math.abs(Math.abs(tw) - 360) < 1e-9 ? 0 : (tw * Math.PI) / 180;
  const approx = live && status > 0 && (frozen > 0 || (flags & 16384) !== 0 || (flags & 1) !== 0 || rot !== 0);
  if (vpSamples.length < 16) {
    const f = (v: number): string => String(Number(v.toPrecision(6)));
    vpSamples.push(
      `{id=${id} ${live ? (status > 0 ? (approx ? 'approx' : 'live') : 'off') : 'NOT-LIVE'} c=(${f(cx)},${f(cy)}) ${f(w)}x${f(h)} viewH=${f(viewH)} vc=(${f(vcx)},${f(vcy)}) tgt=(${f(tgx)},${f(tgy)}) dir=(${f(dx)},${f(dy)},${f(dz)}) twist=${f(twist)} st=${status} fl=${flags} frozen=${frozen} layer=${frame.layer.slice(0, 30)}}`,
    );
  }
  if (live && status <= 0) return { out, live: true, approx: false };
  if (live) {
    const vp: ViewportEntity = {
      type: 'VIEWPORT', layer: frame.layer, aci: frame.aci,
      x0, y0, x1, y1, k,
      // مركز العرض في الموديل: الهدف + المركز (DCS) مدوَّرًا بـ −twist ليتّسق مع دوران المحتوى +twist
      vcx: tgx + vcx * Math.cos(rot) + vcy * Math.sin(rot), vcy: tgy - vcx * Math.sin(rot) + vcy * Math.cos(rot),
      rot, frozen,
    };
    if (frame.paperSpace) vp.paperSpace = true;
    if (frame.invisible) vp.invisible = true;
    out.push(vp);
  }
  return { out, live, approx };
}

/** OBJECTS: يطابق مقبض كل تعريف صورة/Underlay بمسار ملفه (الكود 1). */
function parseRefDefinitions(t: Tokens, records: Rec[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of records) {
    if (!REF_DEFS.has(r.type)) continue;
    let handle = '';
    let path = '';
    forEachPair(t, r, (code, val) => {
      if (code === 5) handle = val.trim().toUpperCase();
      else if (code === 1 && path === '') path = val.trim();
    });
    if (handle && path) map.set(handle, path);
  }
  return map;
}

let censusSink: Record<string, number> | null = null;
let solidSink: SolidSample[] | null = null;
let solidWhere: Record<string, number> | null = null;
let solidContainer = '(model)';
const SOLID_TYPES = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'ACAD_PROXY_ENTITY', 'MESH']);

// مجسمات ACIS: هندستها في قسم ACDSDATA (لا في الكيان) فنفكّها عند أول حاجة ثم نرسم حوافها سلكيًا
const ACIS_TYPES = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE']);
/** سقوف الميزانية على الملف كله (حماية الذاكرة خصوصًا على الجوال): نقاط وحواف. */
export const ACIS_LIMITS = { points: 1_500_000, wires: 300_000 };
let acdsText: string | null = null;
let asmMap: AsmChunks | null = null;
let acisPoints = 0;
let acisWires = 0;
let acisStats: AcisStats | null = null;

/** عيّنات تشخيص نوافذ العرض (حتى 16) تظهر في تقرير التشخيص. */
let vpSamples: string[] = [];
function resetAcis(): void {
  vpSamples = [];
  acdsText = null;
  asmMap = null;
  acisPoints = 0;
  acisWires = 0;
  acisStats = null;
}

/** مفتاح مستقل عن اتجاه المسار (طرفاه مرتبان + مجموع الإحداثيات) لحذف الحواف المتطابقة في المسقط. */
function wireKey(flat: number[]): string {
  const r = (v: number): number => Math.round(v * 1e6);
  const n = flat.length;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 2) {
    sx += flat[i] as number;
    sy += flat[i + 1] as number;
  }
  const f = `${r(flat[0] as number)},${r(flat[1] as number)}`;
  const l = `${r(flat[n - 2] as number)},${r(flat[n - 1] as number)}`;
  const sums = `${Math.round(sx * 1e4)},${Math.round(sy * 1e4)}`;
  return f <= l ? `${n}|${f}|${l}|${sums}` : `${n}|${l}|${f}|${sums}`;
}

/**
 * يقرأ حواف مجسم من بيانات ASM المخزنة باسم مقبضه. يعيد null إن لم توجد هندسة قابلة للرسم
 * (فيُحصى الكيان «غير مرسوم» كما كان). الكيان المخفي يعاد بلا حواف ليُحصى في (invisible) لا كمجسم.
 */
function parseAcis(t: Tokens, r: Rec): DxfEntity | null {
  const st = acisStats;
  if (acdsText === null) {
    if (st) st.noAcds++;
    return null;
  }
  const e: Extract<DxfEntity, { type: 'ACIS' }> = { type: 'ACIS', kind: r.type, handle: '', xf: 0, layer: '0', aci: BYLAYER, wires: [] };
  let handle = '';
  forEachPair(t, r, (code, v) => {
    if (code === 5 && handle === '') handle = normalizeHandle(v);
    else readCommon(code, v, e);
  });
  e.handle = handle;
  if (e.invisible) return e;
  if (handle === '') {
    if (st) st.noHandle++;
    return null;
  }
  // السقف مستنفد: لا نفكّ شيئًا بعد الآن (يبقى «غير مرسوم» ويُعدّ في budget)
  if (acisPoints >= ACIS_LIMITS.points || acisWires >= ACIS_LIMITS.wires) {
    if (st) st.budget++;
    return null;
  }
  if (asmMap === null) {
    asmMap = extractAsmChunks(acdsText);
    if (st) st.records = asmMap.size;
  }
  const entry = asmMap.get(handle);
  if (!entry) {
    if (st) {
      st.missing++;
      if (st.missingSamples.length < 5) st.missingSamples.push(handle);
    }
    return null;
  }
  const bytes = decodeAsm(entry);
  const res = bytes ? sabWireframeEx(bytes) : null;
  if (!res) {
    if (st) st.failed++;
    return null;
  }
  e.xf = (res.hasTransform ? 1 : 0) + res.bodies * 2;
  // إسقاط على XY مع حذف النقاط المتكررة (حافة رأسية ← نقطة) والحواف المتطابقة (سفلية فوق علوية)
  const seen = new Set<string>();
  let cut = false;
  for (const w of res.wires) {
    const flat: number[] = [];
    for (let i = 0; i + 2 < w.length; i += 3) {
      const x = w[i] as number;
      const y = w[i + 1] as number;
      const n = flat.length;
      if (n >= 2) {
        const eps = 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
        if (Math.abs((flat[n - 2] as number) - x) <= eps && Math.abs((flat[n - 1] as number) - y) <= eps) continue;
      }
      flat.push(x, y);
    }
    if (flat.length < 4) continue;
    // إحداثيات خارج المعقول (قراءة خاطئة لحقل): نُسقط الحافة ونُعلن النقص بدل تخريب العرض
    if (flat.some((v) => !(Math.abs(v) <= 1e9))) {
      cut = true;
      continue;
    }
    const key = wireKey(flat);
    if (seen.has(key)) continue;
    seen.add(key);
    if (acisPoints + flat.length / 2 > ACIS_LIMITS.points || acisWires >= ACIS_LIMITS.wires) {
      cut = true;
      break;
    }
    acisPoints += flat.length / 2;
    acisWires++;
    e.wires.push(flat);
  }
  if (e.wires.length === 0) {
    if (st) st.empty++;
    return null;
  }
  if (st) {
    st.resolved++;
    st.wires += e.wires.length;
    // مقتطع (تلف/سقف) أو تقريبي (منحنيات معقدة/أجسام متعددة): نعدّه صراحةً كي لا يُظن كاملًا
    if (res.partial || cut) st.partial++;
    if (res.approx) st.approx++;
  }
  return e;
}

/** نحتفظ بعيّنتين لكل نوع كيان صلب/وكيل لا نرسمه، لنعرف في التقرير شكل بياناته. */
function sampleSolid(t: Tokens, r: Rec): void {
  if (!solidSink || !SOLID_TYPES.has(r.type)) return;
  if (solidWhere) {
    // أين تقع هذه الكيانات: داخل أي كتلة (لها نقطة إدراج تحدد موضعها) أم في الموديل مباشرة
    const key = `${r.type}@${solidContainer.slice(0, 40)}`;
    if (key in solidWhere || Object.keys(solidWhere).length < 60) solidWhere[key] = (solidWhere[key] ?? 0) + 1;
  }
  if (solidSink.filter((x) => x.type === r.type).length >= 3) return;
  const codes: Record<string, number> = {};
  const head: string[] = [];
  let chars = 0;
  let layer = '0';
  for (let i = r.start + 1; i < r.end; i++) {
    const c = t.codes[i] as number;
    const v = t.values[i] as string;
    if (c in codes || Object.keys(codes).length < 40) codes[c] = (codes[c] ?? 0) + 1;
    if (c === 8) layer = v.trim().slice(0, 40);
    if (c === 1 || c === 3) {
      chars += v.length;
      if (head.length < 6) head.push(v.slice(0, 80));
    }
  }
  solidSink.push({ type: r.type, layer, codes, head, chars });
}

function parseEntities(
  t: Tokens,
  records: Rec[],
  unsupported: Record<string, number>,
  refs?: PendingRef[],
  blockNames?: ReadonlySet<string>,
): DxfEntity[] {
  const out: DxfEntity[] = [];
  for (let i = 0; i < records.length; i++) {
    const r = records[i] as Rec;
    if (censusSink) censusSink[r.type] = (censusSink[r.type] ?? 0) + 1;
    switch (r.type) {
      case 'LINE':
        out.push(parseLine(t, r));
        break;
      case 'CIRCLE':
        out.push(parseCircle(t, r));
        break;
      case 'ARC':
        out.push(parseArc(t, r));
        break;
      case 'ELLIPSE':
        out.push(parseEllipse(t, r));
        break;
      case 'LWPOLYLINE':
        out.push(parseLwPolyline(t, r));
        break;
      case 'POLYLINE': {
        const { entity, next } = parsePolyline(t, records, i, unsupported);
        if (entity) out.push(entity);
        i = next - 1;
        break;
      }
      case 'POINT':
        out.push(parsePoint(t, r));
        break;
      case 'TEXT':
        out.push(parseText(t, r));
        break;
      case 'MTEXT':
        out.push(parseMText(t, r));
        break;
      case 'SOLID':
      case 'TRACE':
        out.push(parseSolid(t, r, true));
        break;
      case '3DFACE':
        out.push(parseSolid(t, r, false));
        break;
      case 'SPLINE':
        out.push(parseSpline(t, r));
        break;
      case 'HATCH':
        out.push(parseHatch(t, r));
        break;
      case 'LEADER':
        out.push(parseLeader(t, r));
        break;
      case 'MULTILEADER':
        out.push(...parseMultiLeader(t, r, unsupported));
        break;
      case 'INSERT': {
        const { entity, attribsFollow } = parseInsert(t, r);
        out.push(entity);
        if (attribsFollow) {
          let j = i + 1;
          while (j < records.length && (records[j] as Rec).type === 'ATTRIB') {
            out.push(parseText(t, records[j] as Rec, true)); // قيم السمات تظهر كنصوص
            j++;
          }
          if (j < records.length && (records[j] as Rec).type === 'SEQEND') j++;
          i = j - 1;
        }
        break;
      }
      case 'DIMENSION': {
        const dim = parseDimension(t, r);
        if (dim.block) out.push(dim);
        else unsupported['DIMENSION'] = (unsupported['DIMENSION'] ?? 0) + 1;
        break;
      }
      case 'ACAD_TABLE': {
        // الجدول يحمل كتلة مجهولة (*T...) فيها خطوطه ونصوصه الجاهزة: تُرسم كـ INSERT في موضع الجدول
        const tbl = parseTableRef(t, r);
        if (tbl.block && (!blockNames || blockNames.has(tbl.block.toUpperCase()))) out.push(tbl);
        else unsupported['ACAD_TABLE'] = (unsupported['ACAD_TABLE'] ?? 0) + 1;
        break;
      }
      case 'SEQEND':
      case 'VERTEX':
      case 'ATTRIB':
      case 'ATTDEF':
        break;
      case 'IMAGE':
      case 'PDFUNDERLAY':
      case 'DWFUNDERLAY':
      case 'DGNUNDERLAY':
        out.push(...parseExternalRef(t, r, refs));
        unsupported[r.type] = (unsupported[r.type] ?? 0) + 1; // محتواها غير معروض: يبقى في التنبيه
        break;
      case 'VIEWPORT':
      {
        const vp = parseViewport(t, r);
        out.push(...vp.out);
        if (!vp.live) unsupported[r.type] = (unsupported[r.type] ?? 0) + 1; // محتواها غير معروض: يبقى في التنبيه
        else if (vp.approx) unsupported['VIEWPORT(approx)'] = (unsupported['VIEWPORT(approx)'] ?? 0) + 1; // يُرسم لكن دون التجميد/القصّ/المنظور
        break;
      }
      default: {
        sampleSolid(t, r);
        const acis = ACIS_TYPES.has(r.type) ? parseAcis(t, r) : null;
        if (acis?.invisible) out.push(acis); // مخفي أصلًا: يُحصى في (invisible) فقط
        else if (acis) {
          out.push(acis);
          // مرسوم سلكيًا فقط: يُذكر في التنبيه كي لا يُظن أنه كامل (أسطحه وتظليله غير مرسومة)
          const k = `${r.type}(wireframe)`;
          unsupported[k] = (unsupported[k] ?? 0) + 1;
        } else unsupported[r.type] = (unsupported[r.type] ?? 0) + 1;
      }
    }
  }
  // العناصر الخفية (60=1) مخفية أصلًا في AutoCAD نفسه، فإسقاطها مطابق لما يراه من فتح الملف الأصلي (مقصود)
  const visible = out.filter((e) => !e.invisible);
  if (censusSink && visible.length !== out.length) censusSink['(invisible)'] = (censusSink['(invisible)'] ?? 0) + out.length - visible.length;
  return visible;
}

// ───────────────────────── الأقسام ─────────────────────────

function parseHeader(t: Tokens, s: Section): { version?: string; units?: number } {
  const out: { version?: string; units?: number } = {};
  for (let i = s.start; i + 1 < s.end; i++) {
    if (t.codes[i] !== 9) continue;
    const name = (t.values[i] as string).trim();
    if (name === '$ACADVER') out.version = (t.values[i + 1] as string).trim();
    else if (name === '$INSUNITS') {
      const u = int(t.values[i + 1] as string);
      if (Number.isFinite(u)) out.units = u;
    }
  }
  return out;
}

function parseLayers(t: Tokens, s: Section): DxfLayer[] {
  const layers: DxfLayer[] = [];
  for (const r of splitRecords(t, s.start, s.end)) {
    if (r.type !== 'LAYER') continue;
    const layer: DxfLayer = { name: '0', aci: 7, off: false, frozen: false };
    forEachPair(t, r, (code, v) => {
      if (code === 2) layer.name = v.trim();
      else if (code === 70) layer.frozen = (int(v) & 1) === 1;
      else if (code === 62) {
        const aci = int(v);
        if (aci < 0) layer.off = true;
        layer.aci = Math.min(255, Math.max(1, Math.abs(aci))) || 7;
      } else if (code === 420) layer.trueColor = int(v) & 0xffffff;
    });
    layers.push(layer);
  }
  return layers;
}

function parseBlocks(t: Tokens, s: Section, unsupported: Record<string, number>): Map<string, DxfBlock> {
  const blocks = new Map<string, DxfBlock>();
  const records = splitRecords(t, s.start, s.end);
  for (let i = 0; i < records.length; i++) {
    const r = records[i] as Rec;
    if (r.type !== 'BLOCK') continue;
    const block: DxfBlock = { name: '', basePoint: { x: 0, y: 0 }, entities: [] };
    forEachPair(t, r, (code, v) => {
      if (code === 2) block.name = v.trim();
      else if (code === 10) block.basePoint.x = num(v);
      else if (code === 20) block.basePoint.y = num(v);
    });
    const body: Rec[] = [];
    let j = i + 1;
    while (j < records.length && (records[j] as Rec).type !== 'ENDBLK') {
      body.push(records[j] as Rec);
      j++;
    }
    solidContainer = block.name || '(unnamed)';
    block.entities = parseEntities(t, body, unsupported);
    solidContainer = '(model)';
    inferCellAlignments(block);
    if (block.name) blocks.set(block.name, block);
    i = j;
  }
  return blocks;
}

/**
 * يحلّل نص DXF (صيغة نصية) إلى مستند: طبقات وكتل وكيانات.
 * يرمي LoadError عند عدم صلاحية الملف.
 */
export function parseDxf(text: string): DxfDocument {
  try {
    return parseDxfInner(text);
  } finally {
    solidSink = null;
    solidWhere = null;
    solidContainer = '(model)';
    resetAcis();
    censusSink = null; // لا نُبقي مرجعًا للإحصاء بعد الانتهاء أو عند الخطأ
  }
}

function parseDxfInner(text: string): DxfDocument {
  const tokStart = performance.now();
  const t = tokenize(text);
  const tokenizeMs = performance.now() - tokStart;
  resetAcis();
  if (t.acds !== undefined) acdsText = t.acds;
  acisStats = { acdsChars: t.acds?.length ?? 0, records: 0, resolved: 0, wires: 0, partial: 0, approx: 0, budget: 0, noAcds: 0, noHandle: 0, missing: 0, failed: 0, empty: 0, missingSamples: [] };
  if (t.length === 0) {
    throw text.trim() === ''
      ? new LoadError('EMPTY', 'الملف فارغ')
      : new LoadError('NOT_DXF', 'الملف ليس بصيغة DXF');
  }

  const sections = findSections(t);
  if (sections.length === 0) {
    throw new LoadError('NOT_DXF', 'لا يحتوي الملف على أقسام DXF (SECTION)');
  }

  const doc: DxfDocument = { layers: [], blocks: new Map(), entities: [], unsupported: {} };
  const census: Record<string, number> = {};
  censusSink = census;
  const solids: SolidSample[] = [];
  solidSink = solids;
  const where: Record<string, number> = {};
  solidWhere = where;
  doc.parseInfo = {
    census,
    ...(acisStats ? { acis: acisStats } : {}),
    viewports: vpSamples,
    solids,
    solidWhere: where,
    tokens: t.length,
    tokenizeMs,
    sections: Object.fromEntries(sections.map((s) => [s.name, s.end - s.start])),
    blocks: 0,
  };
  const refs: PendingRef[] = [];
  let refDefs = new Map<string, string>();
  for (const s of sections) {
    if (s.name === 'HEADER') {
      const header = parseHeader(t, s);
      if (header.version !== undefined) doc.version = header.version;
      if (header.units !== undefined) doc.units = header.units;
    } else if (s.name === 'TABLES') {
      doc.layers = parseLayers(t, s);
    } else if (s.name === 'BLOCKS') {
      doc.blocks = parseBlocks(t, s, doc.unsupported);
      if (doc.parseInfo) doc.parseInfo.blocks = doc.blocks.size;
    } else if (s.name === 'ENTITIES') {
      const all = parseEntities(t, splitRecords(t, s.start, s.end), doc.unsupported, refs, new Set([...doc.blocks.keys()].map((k) => k.toUpperCase())));
      // عناصر ورقة الرسم (Layout) بإحداثيات الورقة لا الموديل: لا تُعرض مع الموديل، لكن تُحصى كي لا تضيع بصمت
      const paper = all.filter((e) => e.paperSpace);
      if (paper.length > 0) {
        doc.unsupported['PAPERSPACE'] = paper.length;
        doc.paperEntities = paper;
        inferPaperAlignments(paper);
      }
      doc.entities = all.filter((e) => !e.paperSpace);
    } else if (s.name === 'OBJECTS') {
      refDefs = parseRefDefinitions(t, splitRecords(t, s.start, s.end));
    }
  }
  for (const ref of refs) {
    const path = refDefs.get(ref.handle);
    const file = path ? (path.split(/[\\/]/).pop() ?? path) : '';
    ref.label.text = file ? `${ref.kind}: ${file}` : `${ref.kind} (?)`;
  }
  return doc;
}
