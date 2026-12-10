export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 extends Vec2 {
  z: number;
}

/** رقم اللون: 0 = BYBLOCK، 256 = BYLAYER، 1–255 = جدول ACI. */
export const BYBLOCK = 0;
export const BYLAYER = 256;

interface EntityBase {
  /** اسم الطبقة كما ورد في الملف. */
  layer: string;
  /** لون ACI للكيان (62). */
  aci: number;
  /** لون حقيقي 24-بت (420) إن وُجد. */
  trueColor?: number;
  /** الكيان في فضاء الورق (67=1) فلا يُرسم في فضاء النموذج. */
  paperSpace?: boolean;
  /** كيان غير مرئي (60=1). */
  invisible?: boolean;
  /** كيان توضيحي (annotative): XDATA باسم AcadAnnotative. */
  annotative?: boolean;
}

export interface LineEntity extends EntityBase {
  type: 'LINE';
  a: Vec2;
  b: Vec2;
}

export interface CircleEntity extends EntityBase {
  type: 'CIRCLE';
  center: Vec2;
  radius: number;
  extrusion: Vec3;
}

export interface ArcEntity extends EntityBase {
  type: 'ARC';
  center: Vec2;
  radius: number;
  /** بالدرجات. */
  startAngle: number;
  endAngle: number;
  extrusion: Vec3;
}

export interface EllipseEntity extends EntityBase {
  type: 'ELLIPSE';
  center: Vec2;
  /** نهاية المحور الرئيسي نسبةً إلى المركز. */
  majorAxis: Vec2;
  ratio: number;
  /** معاملات البداية والنهاية بالراديان. */
  startParam: number;
  endParam: number;
  extrusion: Vec3;
}

export interface PolylineVertexData {
  x: number;
  y: number;
  bulge: number;
}

/** يغطي LWPOLYLINE و POLYLINE ثنائي/ثلاثي الأبعاد. */
export interface PolylineEntity extends EntityBase {
  type: 'POLYLINE';
  vertices: PolylineVertexData[];
  closed: boolean;
  extrusion: Vec3;
}

export interface PointEntity extends EntityBase {
  type: 'POINT';
  position: Vec2;
}

export interface TextEntity extends EntityBase {
  type: 'TEXT';
  position: Vec2;
  alignPoint: Vec2;
  height: number;
  text: string;
  /** بالدرجات. */
  rotation: number;
  widthFactor: number;
  /** 72: 0 يسار، 1 وسط، 2 يمين، 3 محاذاة، 4 منتصف، 5 ملاءمة. */
  hAlign: number;
  /** 73: 0 خط الأساس، 1 أسفل، 2 منتصف، 3 أعلى. */
  vAlign: number;
  extrusion: Vec3;
}

export interface MTextEntity extends EntityBase {
  type: 'MTEXT';
  position: Vec2;
  height: number;
  /** النص الخام بتنسيق MTEXT. */
  text: string;
  /** بالدرجات. */
  rotation: number;
  /** 1–9: صف علوي/أوسط/سفلي × عمود أيسر/أوسط/أيمن. */
  attachment: number;
  /** 42/43: أبعاد الحروف الفعلية كما حسبها AutoCAD (عرض/ارتفاع) إن وُجدت. */
  extW?: number;
  extH?: number;
  /** 41: عرض مستطيل النص المرجعي. */
  refW?: number;
  /** المحاذاة استُنتجت من موضع النص في الخانة (الأصلية غير صالحة). */
  attInferred?: boolean;
  extrusion: Vec3;
}

/** مضلع مملوء (SOLID/TRACE) أو إطار وجه ثلاثي الأبعاد (3DFACE)، النقاط بترتيب الرسم. */
export interface SolidEntity extends EntityBase {
  type: 'SOLID';
  points: Vec2[];
  filled: boolean;
  extrusion: Vec3;
}

/** HATCH: حلقات الحدود كنقاط مسطحة (OCS). solid=false (نمط) يُرسم حدوده فقط. */
export interface HatchEntity extends EntityBase {
  type: 'HATCH';
  solid: boolean;
  loops: number[][];
  /** سطور تعريف النمط للتهشير غير الصلب، إن قُرئت. */
  pattern?: Array<{ angle: number; bx: number; by: number; ox: number; oy: number }>;
  extrusion: Vec3;
}

export interface SplineEntity extends EntityBase {
  type: 'SPLINE';
  degree: number;
  knots: number[];
  controlPoints: Vec2[];
  weights: number[];
  fitPoints: Vec2[];
}

/**
 * مجسم ACIS (3DSOLID/REGION/BODY) مرسوم كهيكل سلكي: حوافه مسقطة على المستوى XY.
 * الأسطح غير مرسومة: ترى الشكل العام وأماكن الفيتنج لا التظليل.
 */
export interface AcisEntity extends EntityBase {
  type: 'ACIS';
  /** نوع الكيان الأصلي في الملف (3DSOLID…). */
  kind: string;
  /** مقبض الكيان (للتشخيص). */
  handle: string;
  /** للتشخيص: 1 = طُبّق تحويل جسم، وعدد الأجسام في البيانات بعد ذلك (xf = flag + bodies*2). */
  xf: number;
  /** كل حافة مسار: x0,y0,x1,y1,… بإحداثيات الكيان. */
  wires: number[][];
}

/**
 * نافذة عرض في ورقة الرسم تُظهر الموديل (منظر علوي بلا دوران): الإطار بإحداثيات الورقة،
 * وk = مقياس الورقة ÷ الموديل، و(vcx,vcy) مركز العرض في الموديل.
 */
export interface ViewportEntity extends EntityBase {
  type: 'VIEWPORT';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  k: number;
  vcx: number;
  vcy: number;
  /** دوران محتوى النافذة بالراديان (عكس عقارب الساعة)، حول مركز العرض. */
  rot: number;
  /** عدد الطبقات المجمّدة في هذه النافذة (لا تُطبَّق بعد: تظهر طبقاتها). */
  frozen: number;
}

export interface InsertEntity extends EntityBase {
  type: 'INSERT';
  block: string;
  position: Vec2;
  scale: Vec2;
  /** بالدرجات. */
  rotation: number;
  columns: number;
  rows: number;
  columnSpacing: number;
  rowSpacing: number;
  extrusion: Vec3;
}

export type DxfEntity =
  | LineEntity
  | CircleEntity
  | ArcEntity
  | EllipseEntity
  | PolylineEntity
  | PointEntity
  | TextEntity
  | MTextEntity
  | SolidEntity
  | SplineEntity
  | HatchEntity
  | AcisEntity
  | ViewportEntity
  | InsertEntity;

export interface DxfLayer {
  name: string;
  /** لون ACI للطبقة (موجب دائمًا). */
  aci: number;
  trueColor?: number;
  /** الطبقة مطفأة (لون سالب). */
  off: boolean;
  /** الطبقة مجمّدة. */
  frozen: boolean;
}

export interface DxfBlock {
  name: string;
  basePoint: Vec2;
  entities: DxfEntity[];
}

/** حصيلة فك مجسمات ACIS: ما نجح وما فشل ولماذا (للتقرير التشخيصي). */
export interface AcisStats {
  /** حجم نص ACDSDATA بالأحرف (0 = لا قسم). */
  acdsChars: number;
  /** عدد سجلات ASM_Data المستخرجة (يُملأ عند أول مجسم). */
  records: number;
  /** مجسمات رُسمت حوافها. */
  resolved: number;
  /** مجموع الحواف المرسومة. */
  wires: number;
  /** مجسمات رُسمت لكن قراءتها مقتطعة (بيانات تالفة/مبتورة/سقف): قد تنقص حواف. */
  partial: number;
  /** مجسمات رُسمت تقريبًا (منحنيات معقدة وترًا، أجسام متعددة، حواف متعذرة). */
  approx: number;
  /** مجسمات تُركت لاستنفاد ميزانية الحواف/النقاط. */
  budget: number;
  /** لا قسم ACDSDATA أصلًا. */
  noAcds: number;
  /** الكيان بلا مقبض (رمز 5). */
  noHandle: number;
  /** مقبض غير موجود بين سجلات ASM. */
  missing: number;
  /** فشل فك السداسي أو تنسيق SAB. */
  failed: number;
  /** فُكّ لكن بلا حواف قابلة للرسم (مثل كرة أو سطح بلا حواف). */
  empty: number;
  /** أول مقابض مفقودة (للمقارنة). */
  missingSamples: string[];
}

/** عيّنة من كيان لا نرسمه (3DSOLID/REGION/وكيل...): تكشف شكل بياناته لتقرير ما يمكن استخراجه منه. */
export interface SolidSample {
  type: string;
  layer: string;
  /** عدد ورود كل رمز مجموعة (مثلًا {"1":12,"3":40,"70":1}) */
  codes: Record<string, number>;
  /** أول قيم الرمزين 1/3 (بيانات ACIS) مقطوعة */
  head: string[];
  /** مجموع أحرف قيم الرمزين 1/3 */
  chars: number;
}

export interface DxfDocument {
  /** قيمة $ACADVER مثل AC1027، إن وُجدت. */
  version?: string;
  /** $INSUNITS: وحدة الرسم (1 بوصة، 2 قدم، 4 مم، 5 سم، 6 م...). */
  units?: number;
  /** معلومات تشخيصية عن القراءة (لا تؤثر على الرسم). */
  parseInfo?: { census?: Record<string, number>; acis?: AcisStats; viewports?: string[]; solids?: SolidSample[]; solidWhere?: Record<string, number>; tokens: number; tokenizeMs: number; sections: Record<string, number>; blocks: number };
  layers: DxfLayer[];
  blocks: Map<string, DxfBlock>;
  entities: DxfEntity[];
  /** كيانات ورقة الرسم النشطة (Layout): تُبنى في مشهد مستقل يُعرض بزر «ورقة الرسم». */
  paperEntities?: DxfEntity[];
  /** عدد الكيانات غير المدعومة حسب نوعها (HATCH مثلًا). */
  unsupported: Record<string, number>;
}
