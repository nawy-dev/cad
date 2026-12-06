import { describe, expect, it } from 'vitest';
import { parseDxf } from '../src/core/dxf/parser';
import { buildScene } from '../src/core/scene/build';
import { rec } from './helpers';

const cell = (x0: number, y0: number, x1: number, y1: number) =>
  rec('LINE', [8, '0'], [10, x0], [20, y0], [11, x1], [21, y0]) +
  rec('LINE', [8, '0'], [10, x1], [20, y0], [11, x1], [21, y1]) +
  rec('LINE', [8, '0'], [10, x1], [20, y1], [11, x0], [21, y1]) +
  rec('LINE', [8, '0'], [10, x0], [20, y1], [11, x0], [21, y0]);
const mt = (x: number, y: number, s: string) => rec('MTEXT', [8, '0'], [10, x], [20, y], [40, 2], [1, s], [71, 0]);

describe('محاذاة نصوص خانات الجداول', () => {
  const doc = (body: string) =>
    parseDxf(
      '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\n*T7\n70\n0\n10\n0\n20\n0\n30\n0\n' +
        body +
        '0\nENDBLK\n8\n0\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n',
    );
  it('نقطة في مركز الخانة: وسط×وسط (5)', () => {
    const d = doc(cell(0, 0, 100, 50) + mt(50, 25, 'VALUE'));
    const m = d.blocks.get('*T7')!.entities.find((e) => e.type === 'MTEXT');
    expect(m && m.type === 'MTEXT' ? m.attachment : 0).toBe(5);
  });
  it('نقطة قرب الزاوية العليا اليسرى: أعلى اليسار (1)', () => {
    const d = doc(cell(0, 0, 100, 50) + mt(3, 45, 'LABEL'));
    const m = d.blocks.get('*T7')!.entities.find((e) => e.type === 'MTEXT');
    expect(m && m.type === 'MTEXT' ? m.attachment : 0).toBe(1);
  });
  it('بلوك غير جدول لا يُمَس، والنص يبقى 0 فيُعامل وسطًا', () => {
    const d = parseDxf(
      '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\nPLAIN\n70\n0\n10\n0\n20\n0\n30\n0\n' + cell(0, 0, 100, 50) + mt(3, 45, 'X') + '0\nENDBLK\n8\n0\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n',
    );
    const m = d.blocks.get('PLAIN')!.entities.find((e) => e.type === 'MTEXT');
    expect(m && m.type === 'MTEXT' ? m.attachment : -1).toBe(0);
    expect(buildScene(d).texts.length).toBe(0);
  });
});

describe('محاذاة نصوص إطار العنوان في ورقة الرسم', () => {
  const paperLine = (x0: number, y0: number, x1: number, y1: number) =>
    rec('LINE', [8, '0'], [67, 1], [10, x0], [20, y0], [11, x1], [21, y1]);
  const paperCell = (x0: number, y0: number, x1: number, y1: number) =>
    paperLine(x0, y0, x1, y0) + paperLine(x1, y0, x1, y1) + paperLine(x1, y1, x0, y1) + paperLine(x0, y1, x0, y0);
  const pmt = (x: number, y: number, s: string, h = 2) =>
    rec('MTEXT', [8, '0'], [67, 1], [10, x], [20, y], [40, h], [1, s], [71, 0]);
  const att = (d: ReturnType<typeof parseDxf>, text: string) => {
    const m = d.paperEntities!.find((e) => e.type === 'MTEXT' && e.text === text);
    return m && m.type === 'MTEXT' ? m.attachment : -1;
  };
  const doc = (body: string) => parseDxf('0\nSECTION\n2\nENTITIES\n' + body + '0\nENDSEC\n0\nEOF\n');
  it('تسمية عند أعلى يسار الخانة: 1، وقيمة في مركزها: 5', () => {
    const d = doc(paperCell(0, 0, 100, 20) + pmt(1, 19, 'PROJECT NAME') + paperCell(100, 0, 200, 20) + pmt(150, 10, 'VALUE') + paperCell(200, 0, 400, 20) + paperCell(0, 20, 400, 100));
    expect(att(d, 'PROJECT NAME')).toBe(1);
    expect(att(d, 'VALUE')).toBe(5);
  });
  it('نص طليق داخل خانة ضخمة لا يُمَس', () => {
    const d = doc(paperCell(0, 0, 10000, 5000) + pmt(1, 4999, 'NOTE'));
    expect(att(d, 'NOTE')).toBe(0);
  });
});

describe('حدود استنتاج الورقة', () => {
  const L = (x0: number, y0: number, x1: number, y1: number) =>
    rec('LINE', [8, '0'], [67, 1], [10, x0], [20, y0], [11, x1], [21, y1]);
  const box = (x0: number, y0: number, x1: number, y1: number) => L(x0, y0, x1, y0) + L(x1, y0, x1, y1) + L(x1, y1, x0, y1) + L(x0, y1, x0, y0);
  const run = (body: string) => parseDxf('0\nSECTION\n2\nENTITIES\n' + body + '0\nENDSEC\n0\nEOF\n').paperEntities!.find((e) => e.type === 'MTEXT');
  it('عنوان كبير داخل إطار الورقة لا يتغيّر', () => {
    const m = run(box(0, 0, 841, 594) + box(0, 0, 100, 100) + rec('MTEXT', [8, '0'], [67, 1], [10, 100], [20, 300], [40, 30], [1, 'TITLE'], [71, 0]));
    expect(m && m.type === 'MTEXT' ? m.attachment : -1).toBe(0);
  });
  it('نص مُدار لا يُستنتج له', () => {
    const m = run(box(0, 0, 10, 40) + box(10, 0, 200, 40) + rec('MTEXT', [8, '0'], [67, 1], [10, 5], [20, 2], [40, 2], [50, 90], [1, 'ROT'], [71, 0]));
    expect(m && m.type === 'MTEXT' ? m.attachment : -1).toBe(0);
  });
});

describe('تناسق أسطر الملاحظات وأعمدة التسميات', () => {
  const L = (x0: number, y0: number, x1: number, y1: number) =>
    rec('LINE', [8, '0'], [67, 1], [10, x0], [20, y0], [11, x1], [21, y1]);
  const box = (x0: number, y0: number, x1: number, y1: number) => L(x0, y0, x1, y0) + L(x1, y0, x1, y1) + L(x1, y1, x0, y1) + L(x0, y1, x0, y0);
  const t = (x: number, y: number, s: string) =>
    rec('MTEXT', [8, '0'], [67, 1], [10, x], [20, y], [40, 2], [43, 2], [1, s], [71, 0]);
  const run = (body: string) =>
    parseDxf('0\nSECTION\n2\nENTITIES\n' + body + '0\nENDSEC\n0\nEOF\n').paperEntities!.filter((e) => e.type === 'MTEXT');
  it('أسطر متراصّة بنفس x تأخذ صف أعلى سطر', () => {
    // خانة بارتفاع 40 (≤ 20×2): السطور تقع عند حدود الصفوف فتُصنَّف مختلفة لو تُرك كل سطر لحاله
    const m = run(box(0, 0, 400, 40) + box(0, 40, 400, 200) + box(400, 0, 800, 200) + t(1, 14, 'LINE A') + t(1, 11.7, 'LINE B') + t(1, 9.4, 'LINE C'));
    const a = m.map((e) => (e.type === 'MTEXT' ? e.attachment : -1));
    expect(new Set(a).size).toBe(1);
  });
  it('نص بلا خانة مغلقة على عمود تسميات يسارية يأخذ محاذاتها', () => {
    const grid = box(0, 0, 100, 20) + box(0, 20, 100, 40) + box(100, 0, 500, 40) + box(0, 40, 500, 200);
    const m = run(grid + t(1, 38, 'LABEL') + t(1, -30, 'ORPHAN'));
    const orphan = m.find((e) => e.type === 'MTEXT' && e.text === 'ORPHAN');
    expect(orphan && orphan.type === 'MTEXT' ? orphan.attachment % 3 : -1).toBe(1);
  });
});

describe('عدم دمج خانات منفصلة', () => {
  const L = (x0: number, y0: number, x1: number, y1: number) =>
    rec('LINE', [8, '0'], [67, 1], [10, x0], [20, y0], [11, x1], [21, y1]);
  const box = (x0: number, y0: number, x1: number, y1: number) => L(x0, y0, x1, y0) + L(x1, y0, x1, y1) + L(x1, y1, x0, y1) + L(x0, y1, x0, y0);
  const t = (x: number, y: number, s: string) =>
    rec('MTEXT', [8, '0'], [67, 1], [10, x], [20, y], [40, 2], [43, 2], [1, s], [71, 0]);
  const run = (body: string) =>
    parseDxf('0\nSECTION\n2\nENTITIES\n' + body + '0\nENDSEC\n0\nEOF\n').paperEntities!.filter((e) => e.type === 'MTEXT');
  const att = (m: ReturnType<typeof run>, s: string) => {
    const e = m.find((x) => x.type === 'MTEXT' && x.text === s);
    return e && e.type === 'MTEXT' ? e.attachment : -1;
  };
  it('تسميتان في خانتين مختلفتين وبفارق x صغير تبقى كل منهما بمحاذاتها', () => {
    const grid = box(0, 0, 100, 30) + box(0, 30, 100, 60) + box(100, 0, 500, 60) + box(0, 60, 500, 300);
    const m = run(grid + t(1, 15, 'MID') + t(1.1, 58, 'TOP'));
    expect(att(m, 'MID')).toBe(4);
    expect(att(m, 'TOP')).toBe(1);
  });
});
