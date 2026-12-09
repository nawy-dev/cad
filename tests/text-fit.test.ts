import { describe, expect, it } from 'vitest';
import { parseDxf } from '../src/core/dxf/parser';
import { buildScene } from '../src/core/scene/build';
import { entitiesDoc, rec } from './helpers';

const text = (h: number, align: number, x2: number, y2: number) =>
  rec('TEXT', [8, '0'], [10, 0], [20, 0], [40, h], [1, 'F.G.L=6.727 M'], [72, align], [11, x2], [21, y2], [73, 0]);

describe('نص محاذاة/ملاءمة (72 = 3 أو 5)', () => {
  it('aligned: الارتفاع يُعاد حسابه من الطول بين النقطتين والاتجاه يتبعهما', () => {
    const sc = buildScene(parseDxf(entitiesDoc(text(40.98, 3, 0, 20))));
    const t = sc.texts[0]!;
    expect(t.fit).toEqual({ length: 20, mode: 'aligned' });
    expect(t.height).toBeLessThan(5); // لا 40.98
    expect(t.rotation).toBeCloseTo(Math.PI / 2);
  });
  it('fit: الارتفاع كما هو والعرض يُضبط وقت الرسم', () => {
    const sc = buildScene(parseDxf(entitiesDoc(text(2, 5, 30, 0))));
    const t = sc.texts[0]!;
    expect(t.height).toBe(2);
    expect(t.fit).toEqual({ length: 30, mode: 'fit' });
  });
  it('محاذاة عادية بلا fit', () => {
    const sc = buildScene(parseDxf(entitiesDoc(text(2, 0, 0, 0))));
    expect(sc.texts[0]!.fit).toBeUndefined();
  });
});

describe('XDATA توضيحي', () => {
  it('AcadAnnotative يُوسَم على النص', () => {
    const doc = parseDxf(entitiesDoc(rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 5], [1, 'x'], [1001, 'AcadAnnotative'])));
    const sc = buildScene(doc);
    expect(sc.texts[0]!.src?.anno).toBe(true);
    expect(sc.texts[0]!.src?.raw).toBe('x');
  });
});

describe('MTEXT: عرض الحروف الفعلي (42)', () => {
  const mt = (h: number, ew?: number, body = 'F.G.L=6.727 M') =>
    rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, h], [1, body], ...(ew !== undefined ? ([[42, ew]] as [number, number][]) : []));
  it('ارتفاع مخزَّن أكبر بكثير مما يوافق 43: يُستنتج منه ولا يُلائَم بالعرض', () => {
    const t = buildScene(parseDxf(entitiesDoc(rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 34.1], [1, 'F.G.L=6.727 M'], [42, 32], [43, 3])))).texts[0]!;
    expect(t.fit).toBeUndefined();
    expect(t.height).toBeCloseTo(3);
  });
  it('ارتفاع مخزَّن أكبر بكثير مما يوافق العرض الفعلي: يُلائَم للعرض', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt(34.1, 20)))).texts[0]!;
    expect(t.fit).toEqual({ length: 20, mode: 'aligned' });
    expect(t.height).toBeLessThan(5);
  });
  it('ارتفاع متسق مع العرض: لا تغيير في الارتفاع ولا تمديد (الضغط وقت الرسم فقط)', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt(3, 20)))).texts[0]!;
    expect(t.fit).toEqual({ length: 20, mode: 'shrink' });
    expect(t.height).toBe(3);
  });
  it('بلا 42: لا تغيير', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt(34.1)))).texts[0]!;
    expect(t.fit).toBeUndefined();
    expect(t.height).toBeCloseTo(34.1);
  });
  it('أسطر متعددة: يُقاس أطول سطر', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt(34.1, 20, 'a\\PF.G.L=6.727 M')))).texts[0]!;
    expect(t.fit).toEqual({ length: 20, mode: 'aligned' });
    expect(t.lines.length).toBe(2);
    expect(t.height).toBeLessThan(5);
  });
});

describe('MTEXT بارتفاع صفر (خانات الجداول)', () => {
  const mt = (extra: Array<[number, number]>, body = 'Northing') =>
    rec('MTEXT', [8, '0'], [10, 5], [20, 5], [40, 0], [1, body], ...extra);
  it('يُرسم من العرض الفعلي 42 عند غياب 43', () => {
    const sc = buildScene(parseDxf(entitiesDoc(mt([[42, 8]]))));
    const t = sc.texts[0]!;
    expect(t.fit).toEqual({ length: 8, mode: 'aligned' });
    expect(t.height).toBeGreaterThan(0.5);
    expect(t.height).toBeLessThan(5);
    expect(sc.stats.textCensus?.zeroHeight).toBe(0);
  });
  it('مع 43 يُستعمل ارتفاعه حتى لو وُجد 42 (قد يكون عرض الخانة)', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[42, 32], [43, 3]])))).texts[0]!;
    expect(t.fit).toBeUndefined();
    expect(t.height).toBeCloseTo(3);
  });
  it('بلا أبعاد: لا يُرسم ويُذكر صراحةً', () => {
    const sc = buildScene(parseDxf(entitiesDoc(mt([]))));
    expect(sc.texts.length).toBe(0);
    expect(sc.stats.unsupported['MTEXT(zero height)']).toBe(1);
  });
});

describe('نقطة محاذاة MTEXT غير صالحة', () => {
  it('71=0 (خانات الجداول) تعني وسط×وسط', () => {
    const t = buildScene(parseDxf(entitiesDoc(rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 3], [1, 'x'], [71, 0])))).texts[0]!;
    expect(t.hAlign).toBe('center');
    expect(t.vAlign).toBe('middle');
  });
  it('71=1 يبقى أعلى اليسار', () => {
    const t = buildScene(parseDxf(entitiesDoc(rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 3], [1, 'x'], [71, 1])))).texts[0]!;
    expect(t.hAlign).toBe('left');
    expect(t.vAlign).toBe('top');
  });
});

describe('ميزانية البناء الزمنية', () => {
  it('نفادها يعرض ما أُنجز ويضع التنبيه ولا يرمي خطأ', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => rec('LINE', [8, '0'], [10, i], [20, 0], [11, i + 1], [21, 1]));
    const sc = buildScene(parseDxf(entitiesDoc(...lines)), { budgetMs: -1 });
    expect(sc.stats.truncated).toBe(true);
    expect(sc.stats.timedOut).toBe(true);
    expect(sc.stats.primitives).toBeLessThan(5000);
  });
  it('الجرد الزمني يذكر النوع', () => {
    const sc = buildScene(parseDxf(entitiesDoc(rec('LINE', [8, '0'], [10, 0], [20, 0], [11, 1], [21, 1]))));
    expect(sc.stats.buildProfile?.[0]?.type).toBe('LINE');
  });
});

describe('ورقة الرسم (Layout)', () => {
  it('كيانات 67=1 تُحفظ في paperEntities ولا تدخل الموديل', () => {
    const doc = parseDxf(
      entitiesDoc(
        rec('LINE', [8, '0'], [10, 0], [20, 0], [11, 1], [21, 1]),
        rec('LINE', [8, '0'], [67, 1], [10, 0], [20, 0], [11, 5], [21, 5]),
      ),
    );
    expect(doc.entities.length).toBe(1);
    expect(doc.paperEntities?.length).toBe(1);
    const sc = buildScene(doc, { entities: doc.paperEntities! });
    expect(sc.stats.primitives).toBe(1);
  });
  it('VIEWPORT يرسم إطارًا مع مقياسه، والنافذة الأولى (الورقة نفسها) تُتجاهل', () => {
    const vp = (id: number) =>
      rec('VIEWPORT', [8, '0'], [67, 1], [10, 100], [20, 50], [40, 200], [41, 100], [45, 20000], [69, id]);
    const doc = parseDxf(entitiesDoc(vp(1), vp(2)));
    const paper = doc.paperEntities ?? [];
    expect(paper.length).toBe(3); // إطار + نص + نافذة حيّة للنافذة الثانية فقط
    expect(doc.unsupported['VIEWPORT']).toBeUndefined(); // محتواها صار يُرسم
    const t = paper.find((e) => e.type === 'TEXT');
    expect(t && 'text' in t ? t.text : '').toBe('VIEWPORT 1:200');
  });
});

describe('ACAD_TABLE', () => {
  const blockDoc = (entity: string) =>
    '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\n*T1\n70\n0\n10\n0\n20\n0\n30\n0\n' +
    '0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n0\n0\nENDBLK\n8\n0\n0\nENDSEC\n' +
    '0\nSECTION\n2\nENTITIES\n' + entity + '0\nENDSEC\n0\nEOF\n';
  it('تُرسم من كتلتها عند موضع الجدول', () => {
    const doc = parseDxf(blockDoc(rec('ACAD_TABLE', [8, '0'], [2, '*T1'], [10, 100], [20, 50])));
    expect(doc.unsupported['ACAD_TABLE']).toBeUndefined();
    const sc = buildScene(doc);
    expect(sc.stats.primitives).toBe(1);
    expect(sc.bounds.minX).toBeCloseTo(100);
    expect(sc.bounds.minY).toBeCloseTo(50);
  });
  it('بلا كتلة معروفة تبقى في التنبيه', () => {
    const doc = parseDxf(blockDoc(rec('ACAD_TABLE', [8, '0'], [2, '*T9'], [10, 0], [20, 0])));
    expect(doc.unsupported['ACAD_TABLE']).toBe(1);
  });
});

describe('^J سطر جديد في MTEXT', () => {
  it('يتحول إلى سطرين', () => {
    const t = buildScene(parseDxf(entitiesDoc(rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 2], [1, 'A^JB'])))).texts[0]!;
    expect(t.lines).toEqual(['A', 'B']);
  });
});

describe('reviewer fixes', () => {
  it('ACAD_TABLE يأخذ أول نقطة إدراج فقط', () => {
    const dxf = [
      '0','SECTION','2','BLOCKS','0','BLOCK','2','*T1','8','0','10','0','20','0','0','ENDBLK','0','ENDSEC',
      '0','SECTION','2','ENTITIES',
      '0','ACAD_TABLE','8','0','2','*T1','10','5','20','6','11','1','21','0','10','99','20','99',
      '0','ENDSEC','0','EOF',
    ].join('\n');
    const doc = parseDxf(dxf);
    const ins = doc.entities.find((e) => e.type === 'INSERT');
    expect(ins && ins.type === 'INSERT' ? [ins.position.x, ins.position.y] : null).toEqual([5, 6]);
  });
});

describe('نص ملتفّ بارتفاع صفر', () => {
  it('الارتفاع المستنتج من 43 لا يتجاوز ما يتّسع في العرض المرجعي', () => {
    // سطر واحد مقروء لكن 43 يعكس عدة أسطر ملتفّة فتتضخّم القيمة بلا حدّ
    const e = rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 0], [41, 20], [43, 60], [1, 'abcdefghij']);
    const t = buildScene(parseDxf(entitiesDoc(e))).texts[0]!;
    expect(t.height).toBeLessThanOrEqual(20 / (0.55 * 10) + 1e-9);
  });
});

describe('خط ضيّق: ضغط أفقي حسب عرض الحروف 42', () => {
  const mt = (extra: Array<[number, number]>, body = 'PROJECT NO.') =>
    rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 3], [1, body], [71, 1], ...extra);
  it('عرض فعلي أصغر بوضوح من التقدير ولا عرض مرجعي: يُضغط (shrink)', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[42, 10]])))).texts[0]!;
    expect(t.fit).toEqual({ length: 10, mode: 'shrink' });
    expect(t.height).toBeCloseTo(3, 6);
  });
  it('عرض قريب من التقدير (ضمن البوابة): shrink بنفس الطول، والرسم هو من يقرّر الضغط', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[42, 17]])))).texts[0]!;
    expect(t.fit).toEqual({ length: 17, mode: 'shrink' });
  });
  it('عرض أكبر بكثير من التقدير (عرض الخانة مثلًا): لا ضغط', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[42, 40]])))).texts[0]!;
    expect(t.fit).toBeUndefined();
  });
  it('عرض شاذّ الصغر: لا ضغط', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[42, 1], [43, 3]])))).texts[0]!;
    expect(t.fit).toBeUndefined();
  });
  it('مع عرض مرجعي (قد يلتفّ): لا ضغط', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt([[41, 50], [42, 10]])))).texts[0]!;
    expect(t.fit).toBeUndefined();
  });
});

describe('سطر واحد غير مُدار: 43 هو الارتفاع الحقيقي', () => {
  const mt1 = (extra: Array<[number, number | string]>) =>
    rec('MTEXT', [8, '0'], [10, 0], [20, 0], [1, '1'], [71, 1], ...extra);
  it('ارتفاع مخزَّن 0.56 من الفعلي (أرقام ترقيم الملاحظات): يُستعمل 43', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt1([[40, 0.8939], [43, 1.593], [42, 0.7426]])))).texts[0]!;
    expect(t.height).toBeCloseTo(1.593, 6);
  });
  it('ارتفاع مخزَّن أكبر بنسبة 20% من 43: يُستعمل 43', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt1([[40, 1.596], [43, 1.327]])))).texts[0]!;
    expect(t.height).toBeCloseTo(1.327, 6);
  });
  it('نص مُدار: لا يُستبدل الارتفاع المخزَّن', () => {
    const t = buildScene(parseDxf(entitiesDoc(mt1([[40, 2], [43, 3.3], [50, 57]])))).texts[0]!;
    expect(t.height).toBeCloseTo(2, 6);
  });
  it('نص فيه \\H: لا يُستبدل', () => {
    const r = rec('MTEXT', [8, '0'], [10, 0], [20, 0], [40, 2], [43, 3.3], [1, '\\H0.5x;ab'], [71, 1]);
    const t = buildScene(parseDxf(entitiesDoc(r))).texts[0]!;
    expect(t.height).toBeCloseTo(1, 6);
  });
});

describe('عيّنات الكيانات الصلبة في التقرير', () => {
  it('3DSOLID تُسجَّل عيّنتها (رموز وبداية بيانات ACIS) ولا تُرسم', () => {
    const body = rec('3DSOLID', [8, 'PIPE'], [70, 1], [1, 'ACIS BINARY'], [3, 'abcdef'], [3, 'ghi']);
    const d = parseDxf(entitiesDoc(body));
    expect(d.unsupported['3DSOLID']).toBe(1);
    const s = d.parseInfo!.solids![0]!;
    expect(s.layer).toBe('PIPE');
    expect(s.codes['3']).toBe(2);
    expect(s.head[0]).toBe('ACIS BINARY');
    expect(s.chars).toBe(11 + 6 + 3);
  });
});

describe('سقف قاعدة السطر الواحد', () => {
  const one = (s: string, extra: Array<[number, number | string]>) =>
    rec('MTEXT', [8, '0'], [10, 0], [20, 0], [1, s], [71, 1], ...extra);
  it('43 أكبر من ضعف المخزَّن: يبقى المخزَّن (شاذّ أو مسافة سطر)', () => {
    const t = buildScene(parseDxf(entitiesDoc(one('Hello', [[40, 2.5], [43, 1000000]])))).texts[0]!;
    expect(t.height).toBeLessThan(1000);
  });
  it('نص فيه كسر مكدّس \\S: لا يُستبدل الارتفاع', () => {
    const t = buildScene(parseDxf(entitiesDoc(one('\\S1/2;', [[40, 2.5], [43, 5]])))).texts[0]!;
    expect(t.height).toBeCloseTo(2.5, 6);
  });
});

describe('مكان الكيانات الصلبة', () => {
  it('تُحصى حسب الحاوية: كتلة أو الموديل', () => {
    const blocks =
      '0\nSECTION\n2\nBLOCKS\n' +
      rec('BLOCK', [2, 'FIT1'], [10, 0], [20, 0]) +
      rec('3DSOLID', [8, '0']) +
      rec('ENDBLK') +
      '0\nENDSEC\n';
    const ents = '0\nSECTION\n2\nENTITIES\n' + rec('3DSOLID', [8, '0']) + '0\nENDSEC\n0\nEOF\n';
    const d = parseDxf(blocks + ents);
    expect(d.parseInfo!.solidWhere).toEqual({ '3DSOLID@FIT1': 1, '3DSOLID@(model)': 1 });
  });
});
