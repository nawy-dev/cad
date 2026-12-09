import type { ErrorCode } from '../loader/openDrawing';

export type Lang = 'ar' | 'en';

export const isLang = (value: string): value is Lang => value === 'ar' || value === 'en';

export interface Strings {
  appName: string;
  tagline: string;
  open: string;
  openSample: string;
  recent: string;
  recentTitle: string;
  recentEmpty: string;
  recentClear: string;
  remove: string;
  layers: string;
  layersEmpty: string;
  showAll: string;
  hideAll: string;
  searchLayers: string;
  searchTitle: string;
  paperView: string;
  modelView: string;
  paperHint: string;
  searchTextsPlaceholder: string;
  searchHint: string;
  searchNone: string;
  searchHidden: (n: string) => string;
  searchTruncated: string;
  searchMore: (shown: string, total: string) => string;
  measure: string;
  measureFirst: string;
  measureSecond: string;
  measureDistance: string;
  measureAngle: string;
  measureUnitsUnknown: string;
  measureClear: string;
  measureDone: string;
  copy: string;
  copied: string;
  reportCopy: string;
  reportManual: string;
  zoomIn: string;
  zoomOut: string;
  fitView: string;
  close: string;
  toLight: string;
  toDark: string;
  switchLang: string;
  loading: string;
  stageConvert: string;
  stageParse: string;
  stageBuild: string;
  dropHint: string;
  formatsHint: string;
  formatsHintDxfOnly: string;
  online: string;
  offline: string;
  dismiss: string;
  noGeometry: string;
  truncated: string;
  items: (n: string) => string;
  /** عنوان قائمة العناصر غير المرسومة. */
  missingTitle: string;
  /** نص الشارة الدائمة بعد إغلاق التنبيه: عدد الأنواع الناقصة. */
  missingChip: (types: string) => string;
  errors: Record<ErrorCode, (detail?: string) => string>;
}

const ar: Strings = {
  appName: 'CAD-VIEW',
  tagline: 'عارض الرسومات الهندسية',
  open: 'فتح ملف',
  openSample: 'جرّب ملفًا نموذجيًا',
  recent: 'الأخيرة',
  recentTitle: 'الملفات الأخيرة',
  recentEmpty: 'لا توجد ملفات أخيرة بعد. الملفات التي تفتحها تُحفظ هنا على جهازك فقط.',
  recentClear: 'مسح الكل',
  remove: 'حذف',
  layers: 'الطبقات',
  layersEmpty: 'لا توجد طبقات في هذا الرسم',
  showAll: 'إظهار الكل',
  hideAll: 'إخفاء الكل',
  searchLayers: 'بحث في الطبقات…',
  searchTitle: 'بحث في النصوص',
  paperView: 'ورقة الرسم',
  modelView: 'الموديل',
  paperHint: 'إطار اللوحة وجدول العنوان والملاحظات (ويظهر الموديل داخل نوافذ العرض)',
  searchTextsPlaceholder: 'رقم غرفة، وسم، اسم…',
  searchHint: 'ابحث في كل نصوص الرسم (أرقام، وسوم، أسماء) ثم اضغط النتيجة للانتقال إليها.',
  searchNone: 'لا نتائج.',
  searchHidden: (n) => `${n} نتيجة إضافية في طبقات مخفية. أظهر الطبقة لتراها.`,
  searchTruncated: 'الرسم كبير فاقتُطع جزء منه، فقد توجد نصوص لم تُفهرس. لا تعتمد على "لا نتائج".',
  searchMore: (shown, total) => `عُرض ${shown} من ${total} نتيجة. دقّق البحث لتضييقها.`,
  measure: 'قياس',
  measureFirst: 'اضغط النقطة الأولى (تلتصق بأقرب رأس).',
  measureSecond: 'اضغط النقطة الثانية.',
  measureDistance: 'المسافة',
  measureAngle: 'الزاوية',
  measureUnitsUnknown: 'وحدة الرسم غير محددة في الملف؛ القيمة بوحدات الرسم نفسها.',
  measureClear: 'مسح',
  measureDone: 'إنهاء',
  copy: 'نسخ',
  copied: 'تم النسخ',
  reportCopy: 'نسخ تقرير التشخيص',
  reportManual: 'انسخ التقرير يدويًا:',
  zoomIn: 'تكبير',
  zoomOut: 'تصغير',
  fitView: 'ملاءمة الشاشة',
  close: 'إغلاق',
  toLight: 'الوضع الفاتح',
  toDark: 'الوضع الداكن',
  switchLang: 'English',
  loading: 'جارٍ فتح الملف…',
  stageConvert: 'جارٍ تحويل DWG…',
  stageParse: 'جارٍ قراءة الملف…',
  stageBuild: 'جارٍ تجهيز الرسم…',
  dropHint: 'اسحب ملف DXF وأفلته هنا، أو اضغط «فتح ملف»',
  formatsHint: 'يدعم ملفات DXF وDWG ويعمل بدون إنترنت.',
  formatsHintDxfOnly: 'يدعم ملفات DXF ويعمل بدون إنترنت.',
  online: 'متصل',
  offline: 'بدون إنترنت — التطبيق يعمل محليًا',
  dismiss: 'إخفاء',
  noGeometry: 'لا يحتوي الملف على عناصر قابلة للعرض.',
  truncated: 'الرسم كبير جدًا فعُرض جزء منه فقط.',
  items: (n) => `${n} عنصر`,
  missingTitle: 'تنبيه: في الملف عناصر لم تُرسم هنا، فقد تنقصك معلومات منها:',
  missingChip: (n) => `⚠ ${n} نوعًا من العناصر لم تُرسم — تفاصيل`,
  errors: {
    EMPTY: () => 'الملف فارغ.',
    NOT_DXF: () => 'هذا الملف ليس بصيغة DXF صالحة.',
    BINARY_DXF: () => 'ملفات DXF الثنائية غير مدعومة بعد. صدّر الملف بصيغة DXF نصية (ASCII).',
    DWG_UNSUPPORTED: (detail) =>
      `ملفات DWG غير مدعومة في هذه النسخة${detail ? ` (الإصدار: ${detail})` : ''}. صدّر الرسم بصيغة DXF من AutoCAD أو من أي محوّل، ثم افتحه هنا.`,
    DWG_ENGINE: () => 'تعذّر تحميل محرك قراءة DWG. أعد تحميل التطبيق وحاول مجددًا، أو افتح الرسم بصيغة DXF.',
    TOO_LARGE: () => 'الملف أكبر من الحد المسموح (150 ميجابايت).',
    PARSE: (detail) => `تعذّر تحليل الملف، وقد يكون تالفًا.${detail ? ` (السبب: ${detail.slice(0, 120)})` : ''}`,
    READ: () => 'تعذّرت قراءة الملف.',
    UNKNOWN: () => 'حدث خطأ غير متوقع أثناء فتح الملف.',
  },
};

const en: Strings = {
  appName: 'CAD-VIEW',
  tagline: 'Engineering drawing viewer',
  open: 'Open file',
  openSample: 'Try a sample file',
  recent: 'Recent',
  recentTitle: 'Recent files',
  recentEmpty: 'No recent files yet. Files you open are kept here, on your device only.',
  recentClear: 'Clear all',
  remove: 'Remove',
  layers: 'Layers',
  layersEmpty: 'This drawing has no layers',
  showAll: 'Show all',
  hideAll: 'Hide all',
  searchLayers: 'Search layers…',
  searchTitle: 'Search text',
  paperView: 'Layout',
  modelView: 'Model',
  paperHint: 'Sheet frame, title block and notes (the model is drawn inside viewports)',
  searchTextsPlaceholder: 'Room number, tag, name…',
  searchHint: 'Search all text in the drawing (numbers, tags, names), then tap a result to jump to it.',
  searchNone: 'No results.',
  searchHidden: (n) => `${n} more matches are on hidden layers. Show the layer to see them.`,
  searchTruncated: 'The drawing was too large and part of it was cut, so some text may not be indexed. Do not rely on "no results".',
  searchMore: (shown, total) => `Showing ${shown} of ${total} results. Refine your search to narrow them.`,
  measure: 'Measure',
  measureFirst: 'Tap the first point (it snaps to the nearest vertex).',
  measureSecond: 'Tap the second point.',
  measureDistance: 'Distance',
  measureAngle: 'Angle',
  measureUnitsUnknown: 'The drawing does not specify its units; the value is in drawing units.',
  measureClear: 'Clear',
  measureDone: 'Done',
  copy: 'Copy',
  copied: 'Copied',
  reportCopy: 'Copy diagnostic report',
  reportManual: 'Copy the report manually:',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fitView: 'Fit to screen',
  close: 'Close',
  toLight: 'Light mode',
  toDark: 'Dark mode',
  switchLang: 'العربية',
  loading: 'Opening file…',
  stageConvert: 'Converting DWG…',
  stageParse: 'Reading file…',
  stageBuild: 'Preparing drawing…',
  dropHint: 'Drop a DXF file here, or press “Open file”',
  formatsHint: 'Opens DXF and DWG files, fully offline.',
  formatsHintDxfOnly: 'Opens DXF files, fully offline.',
  online: 'Online',
  offline: 'Offline — the app runs locally',
  dismiss: 'Dismiss',
  noGeometry: 'This file has no drawable entities.',
  truncated: 'The drawing is very large, so only part of it is shown.',
  items: (n) => `${n} items`,
  missingTitle: 'Heads up: this file has items that are not drawn here, so some information may be missing:',
  missingChip: (n) => `⚠ ${n} item types not drawn — details`,
  errors: {
    EMPTY: () => 'The file is empty.',
    NOT_DXF: () => 'This is not a valid DXF file.',
    BINARY_DXF: () => 'Binary DXF files are not supported yet. Export the file as ASCII DXF.',
    DWG_UNSUPPORTED: (detail) =>
      `DWG files are not supported yet${detail ? ` (version: ${detail})` : ''}. Export the drawing as DXF from AutoCAD or any converter, then open it here.`,
    DWG_ENGINE: () => 'The DWG engine failed to load. Reload the app and try again, or open the drawing as DXF.',
    TOO_LARGE: () => 'The file is larger than the allowed limit (150 MB).',
    PARSE: (detail) => `The file could not be parsed. It may be corrupted.${detail ? ` (Reason: ${detail.slice(0, 120)})` : ''}`,
    READ: () => 'The file could not be read.',
    UNKNOWN: () => 'An unexpected error occurred while opening the file.',
  },
};

export const strings: Record<Lang, Strings> = { ar, en };
