/** وصف مفهوم لأنواع العناصر التي لم تُرسم، كي لا يفاجأ المستخدم بمعلومات ناقصة. نقي بلا React. */

export type Lang = 'ar' | 'en';

interface Entry {
  ar: [label: string, hint: string];
  en: [label: string, hint: string];
}

const SOLID_HINT = {
  ar: 'بيانات ثلاثية الأبعاد مغلقة لا يمكن عرضها هنا. افتح الملف في AutoCAD أو صدّره بصيغة أخرى.',
  en: 'Closed 3D data that cannot be shown here. Open the file in AutoCAD or export it differently.',
};

const WIRE_HINT = {
  ar: 'تُرسم حوافها خطوطًا فقط (هيكل سلكي من الأعلى): ترى الشكل والمكان لكن بلا أسطح أو تظليل أو ارتفاع، والحواف المنحنية المعقدة تُرسم مستقيمة.',
  en: 'Only their edges are drawn (a top-down wireframe): you see shape and place, but no surfaces, shading or height; complex curved edges are drawn straight.',
};

const KNOWN: Record<string, Entry> = {
  '3DSOLID(wireframe)': { ar: ['مجسمات ثلاثية الأبعاد (هيكل سلكي)', WIRE_HINT.ar], en: ['3D solids (wireframe)', WIRE_HINT.en] },
  'BODY(wireframe)': { ar: ['مجسمات (BODY) هيكل سلكي', WIRE_HINT.ar], en: ['Solids (BODY) wireframe', WIRE_HINT.en] },
  'REGION(wireframe)': { ar: ['مناطق (REGION) هيكل سلكي', WIRE_HINT.ar], en: ['Regions (REGION) wireframe', WIRE_HINT.en] },
  'SURFACE(wireframe)': { ar: ['أسطح (SURFACE) هيكل سلكي', WIRE_HINT.ar], en: ['Surfaces (SURFACE) wireframe', WIRE_HINT.en] },
  '3DSOLID': { ar: ['مجسمات ثلاثية الأبعاد (3DSOLID)', SOLID_HINT.ar], en: ['3D solids (3DSOLID)', SOLID_HINT.en] },
  BODY: { ar: ['مجسمات (BODY)', SOLID_HINT.ar], en: ['Solids (BODY)', SOLID_HINT.en] },
  REGION: { ar: ['مناطق (REGION)', SOLID_HINT.ar], en: ['Regions (REGION)', SOLID_HINT.en] },
  SURFACE: { ar: ['أسطح (SURFACE)', SOLID_HINT.ar], en: ['Surfaces (SURFACE)', SOLID_HINT.en] },
  ACAD_PROXY_ENTITY: {
    ar: ['كائنات من برنامج إضافي (Proxy)', 'تحتاج البرنامج الذي أنشأها. في AutoCAD يمكن تفجيرها (EXPLODE) أو تصديرها.'],
    en: ['Third-party objects (Proxy)', 'They need the application that created them. In AutoCAD, EXPLODE or export them.'],
  },
  WIPEOUT: {
    ar: ['أقنعة تغطية (WIPEOUT)', 'تُخفي في الأصل ما تحتها؛ قد ترى هنا خطوطًا كانت مغطّاة.'],
    en: ['Cover masks (WIPEOUT)', 'They hide what is beneath in the original; you may see lines that were covered.'],
  },
  IMAGE: {
    ar: ['صور مرتبطة (IMAGE)', 'محتوى الصورة غير معروض. يظهر إطار بمكانها مع اسم ملفها لتعرف ما الناقص.'],
    en: ['Linked images (IMAGE)', 'The image itself is not shown. A frame marks its place with the file name.'],
  },
  PDFUNDERLAY: {
    ar: ['ملفات PDF مرتبطة', 'محتوى الملف غير معروض. يظهر إطار بمكانها (إن وُجد قص) مع اسم الملف.'],
    en: ['Linked PDF files', 'The file content is not shown. A frame marks its place (if clipped) with the file name.'],
  },
  DWFUNDERLAY: {
    ar: ['ملفات DWF مرتبطة', 'محتوى الملف غير معروض. يظهر إطار بمكانها (إن وُجد قص) مع اسم الملف.'],
    en: ['Linked DWF files', 'The file content is not shown. A frame marks its place (if clipped) with the file name.'],
  },
  DGNUNDERLAY: {
    ar: ['ملفات DGN مرتبطة', 'محتوى الملف غير معروض. يظهر إطار بمكانها (إن وُجد قص) مع اسم الملف.'],
    en: ['Linked DGN files', 'The file content is not shown. A frame marks its place (if clipped) with the file name.'],
  },
  OLE2FRAME: {
    ar: ['كائنات مضمَّنة (OLE)', 'جداول أو صور مضمَّنة من برامج أخرى غير معروضة.'],
    en: ['Embedded objects (OLE)', 'Tables or pictures embedded from other programs are not shown.'],
  },
  ACAD_TABLE: {
    ar: ['جداول (TABLE)', 'محتوى الجدول (النصوص والأرقام) لا يظهر. تحقق منه في البرنامج الأصلي.'],
    en: ['Tables (TABLE)', 'Table contents (text and numbers) are not shown. Check them in the original program.'],
  },
  TABLE: {
    ar: ['جداول (TABLE)', 'محتوى الجدول (النصوص والأرقام) لا يظهر. تحقق منه في البرنامج الأصلي.'],
    en: ['Tables (TABLE)', 'Table contents (text and numbers) are not shown. Check them in the original program.'],
  },
  MLINE: {
    ar: ['خطوط متعددة (MLINE)', 'الخطوط المتوازية المتعددة لم تُرسم.'],
    en: ['Multilines (MLINE)', 'Parallel multi-lines are not drawn.'],
  },
  DIMENSION: {
    ar: ['أبعاد (DIMENSION)', 'أبعاد بلا رسم مرفق؛ قيمها لا تظهر.'],
    en: ['Dimensions (DIMENSION)', 'Dimensions without an attached drawing; their values are not shown.'],
  },
  VIEWPORT: {
    ar: ['نوافذ عرض (VIEWPORT)', 'نوافذ بمنظر مائل أو بارتفاع عرض غير صالح: يظهر إطارها ومقياسها في «ورقة الرسم» دون محتواها.'],
    en: ['Viewports (VIEWPORT)', 'Viewports with an oblique view or an invalid view height: the frame and scale appear in the Layout view without the content.'],
  },
  'VIEWPORT(approx)': {
    ar: ['نوافذ عرض تقريبية', 'محتوى النافذة مرسوم، لكن الطبقات المجمّدة داخلها أو القصّ غير المستطيل أو المنظور غير مطبّقة، واتجاه الدوران غير محقَّق على AutoCAD، فقد تظهر عناصر زائدة.'],
    en: ['Approximate viewports', 'The viewport content is drawn, but per-viewport frozen layers, non-rectangular clipping and perspective are not applied, and the twist direction is unverified against AutoCAD, so extra items may appear.'],
  },
  PAPERSPACE: {
    ar: ['عناصر ورقة الرسم (Layout)', 'إطار الرسم وجدول البيانات وملاحظات الطباعة تقع غالبًا هنا. افتحها بزر «ورقة الرسم» في الشريط العلوي.'],
    en: ['Layout (paper space) items', 'The title block, data table and print notes usually live here. Open them with the Layout button in the toolbar.'],
  },
  'MTEXT(zero height)': {
    ar: ['نصوص بلا ارتفاع', 'نصوص ارتفاعها صفر في الملف ولا أبعاد محفوظة لها، فلم تُرسم.'],
    en: ['Texts with no height', 'Texts stored with zero height and no stored size were not drawn.'],
  },
  'HATCH(pattern)': {
    ar: ['تهشير بنمط', 'الحدود مرسومة؛ النمط الداخلي لم يُرسم (بياناته غير متاحة أو شديد الكثافة).'],
    en: ['Pattern hatches', 'Only the boundary is drawn, not the inner pattern.'],
  },
  'MULTILEADER(text)': {
    ar: ['نص خطوط إشارة متعددة', 'خطوطها مرسومة لكن نصها لم يُقرأ.'],
    en: ['Multileader text', 'Their lines are drawn but their text could not be read.'],
  },
  'POLYLINE(MESH)': {
    ar: ['شبكات ثلاثية الأبعاد', 'لم تُرسم.'],
    en: ['3D meshes', 'Not drawn.'],
  },
  'INSERT(missing block)': {
    ar: ['كتل ناقصة التعريف', 'رمز مستخدم في الرسم لكن تعريفه غير موجود في الملف، فلم يظهر.'],
    en: ['Blocks with missing definition', 'A symbol is used but its definition is not in the file, so it is not shown.'],
  },
  'INSERT(array too large)': {
    ar: ['مصفوفات كتل ضخمة', 'تكرار كتلة بعدد كبير جدًا؛ رُسمت أول نسخها فقط والباقي لم يُرسم.'],
    en: ['Very large block arrays', 'A block repeated an extreme number of times; only the first copies were drawn.'],
  },
  'INSERT(depth)': {
    ar: ['كتل متداخلة بعمق مفرط', 'لم تُرسم.'],
    en: ['Excessively nested blocks', 'Not drawn.'],
  },
  'INSERT(cycle)': {
    ar: ['كتل تشير إلى نفسها', 'لم تُرسم.'],
    en: ['Self-referencing blocks', 'Not drawn.'],
  },
};

export interface MissingItem {
  type: string;
  count: number;
  label: string;
  hint: string;
}

/** يحوّل عدّاد الأنواع غير المرسومة إلى عناصر مفهومة مرتبة بالأكثر، بلا اقتطاع. */
export function describeUnsupported(unsupported: Readonly<Record<string, number>>, lang: Lang): MissingItem[] {
  return Object.entries(unsupported)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, count]) => {
      const known = KNOWN[type];
      if (known) {
        const [label, hint] = known[lang];
        return { type, count, label, hint };
      }
      return {
        type,
        count,
        label: type,
        hint: lang === 'ar' ? 'نوع لا يدعمه العارض بعد.' : 'A type the viewer does not support yet.',
      };
    });
}
