import type { Bounds } from '../geometry/bounds';

/** مسار مرسوم: نقاط مسطحة بإحداثيات عالمية. */
export interface PathPrim {
  pts: Float64Array;
  closed: boolean;
  /** مقاطع منفصلة: كل زوج نقطتين (x1,y1,x2,y2) خط مستقل (خطوط تهشير النمط). */
  disjoint?: boolean;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface HatchPrim {
  loops: Float64Array[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** مجموعة عناصر لها نفس الطبقة واللون، لتقليل استدعاءات الرسم. */
export interface Batch {
  layer: string;
  /** طبقات الـ INSERT الحاوية؛ إخفاء أي منها يخفي الدفعة. */
  via?: string[];
  color: number;
  paths: PathPrim[];
  fills: PathPrim[];
  /** تعبئات HATCH: عدة حلقات تُملأ معًا بقاعدة even-odd لتظهر الثقوب. */
  hatches: HatchPrim[];
  /** نقاط POINT مسطحة. */
  points: number[];
  /**
   * علامات المجسمات الصغيرة: ثلاثيات [x, y, حجم]. المجسم الأصغر من بضعة بكسلات يُرسم نقطة
   * (كما يفعل AutoCAD بكل ما يقل عن بكسل) كي لا تختفي القطع الصغيرة عند التصغير.
   */
  marks?: number[];
}

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom' | 'baseline';

export interface TextPrim {
  layer: string;
  via?: string[];
  color: number;
  x: number;
  y: number;
  height: number;
  /** راديان، عكس عقارب الساعة. */
  rotation: number;
  lines: string[];
  hAlign: HAlign;
  vAlign: VAlign;
  widthFactor: number;
  /** نص محاذاة (aligned) أو ملاءمة (fit): يُمدَّد/يُضغط ليملأ هذا الطول (وحدات العالم)؛ 'shrink' يُضغط أفقيًا فقط إن زاد عرضه عنه (خطوط ضيقة). */
  fit?: { length: number; mode: 'aligned' | 'fit' | 'shrink' };
  /** أصل النص (للتشخيص): النوع، الارتفاع الأصلي، المحاذاة، واسم البلوك الحاوي. */
  src?: { k: 'T' | 'M'; h0: number; a: number; blk: string; raw?: string; anno?: boolean; ew?: number; eh?: number; rw?: number; inf?: boolean };
}

export interface LayerInfo {
  name: string;
  /** لون الطبقة بترميز المشهد (انظر aci.ts). */
  color: number;
  /** الطبقة مطفأة أو مجمّدة في الملف، فتبدأ مخفية. */
  hiddenByDefault: boolean;
  /** عدد العناصر المرسومة على الطبقة. */
  count: number;
}

export interface AcisPlacementSample {
  kind: string;
  handle: string;
  block: string;
  xf: number;
  /** حدود الحواف قبل تحويل الإدراج وبعده: [minX,minY,maxX,maxY]. */
  local: [number, number, number, number];
  world: [number, number, number, number];
  /** مصفوفة الإدراج [a,b,c,d,e,f]. */
  m: [number, number, number, number, number, number];
}

export interface AcisPlacement {
  total: number;
  inside: number;
  outside: number;
  far: AcisPlacementSample[];
  near: AcisPlacementSample[];
}

/** نافذة عرض في ورقة الرسم تُرسم داخلها مشهد الموديل: الإطار (ورقة) ومقياس وتحويل المركز. */
export interface ViewportPrim {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** ورقة ÷ موديل. */
  k: number;
  /** مركز العرض في الموديل. */
  vcx: number;
  vcy: number;
  /** دوران المحتوى (راديان) حول مركز العرض (لا يتأثر بدوران INSERT الحاوي: نادر). */
  rot: number;
  frozen: number;
  /** طبقة إطار النافذة: إخفاؤها يخفي المحتوى أيضًا. */
  layer: string;
  via?: readonly string[];
}

export interface SceneStats {
  /** عدد المسارات والنقاط والنصوص. */
  primitives: number;
  /** تجاوز الحد الأقصى للعناصر فتوقف البناء. */
  truncated: boolean;
  /** توقف البناء لنفاد الميزانية الزمنية. */
  timedOut?: boolean;
  /** أكثر أنواع الكيانات زمنًا في البناء (للتشخيص). */
  buildProfile?: Array<{ type: string; ms: number; n: number }>;
  unsupported: Record<string, number>;
  /** حدود حواف المجسمات (لا تدخل في حدود ملاءمة العرض كي لا يُبعدها مجسم شارد). */
  solidBounds?: Bounds;
  /** مواضع المجسمات بعد التحويل مقارنةً بحدود الرسم (تشخيص أماكنها الخاطئة). */
  acisPlacement?: AcisPlacement;
  /** جرد النصوص للتشخيص: كم رُئي وكم أُسقط ولماذا، وأي البلوكات تحمل أكثرها. */
  textCensus?: { seen: number; empty: number; zeroHeight: number; blocks: Array<[string, number]> };
}

export interface Scene {
  batches: Batch[];
  texts: TextPrim[];
  layers: LayerInfo[];
  /** حدود الرسم؛ فارغة (Infinity) إذا لم يوجد شيء مرسوم. */
  bounds: Bounds;
  stats: SceneStats;
  /** نوافذ عرض الموديل في ورقة الرسم (إن وُجدت). */
  viewports?: ViewportPrim[];
}
