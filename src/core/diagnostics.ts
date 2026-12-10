import type { SolidSample } from './dxf/types';
/** تقرير تشخيص نصي قصير يلصقه المستخدم عند الإبلاغ عن بطء أو خطأ، بلا محتوى الرسم نفسه (عيّنات قصيرة مقطوعة من النصوص وأسماء الطبقات وبدايات بيانات الكيانات الصلبة للتشخيص فقط). نقي بلا DOM. */

export interface OpenTimings {
  /** قراءة الملف من القرص (ms). */
  read: number;
  /** زمن بلوغ كل مرحلة منذ بدء المعالجة (ms). */
  convertAt?: number;
  parseAt?: number;
  buildAt?: number;
  /** نهاية المعالجة (ms). */
  total: number;
}

export interface ReportInput {
  name: string;
  bytes: number;
  timings: OpenTimings;
  error?: { code: string; detail?: string };
  version?: string;
  units?: number;
  primitives?: number;
  texts?: number;
  layers?: number;
  truncated?: boolean;
  unsupported?: Record<string, number>;
  /** أبعاد حدود الرسم بوحدات الرسم. */
  extent?: { w: number; h: number };
  /** موضع حدود الرسم (بدونها لا نعرف أين يقع الرسم) وحدود حواف المجسمات المستقلة عنها. */
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  solidBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  acisPlacement?: import('./scene/scene').AcisPlacement;
  /** أكبر النصوص ارتفاعًا (لتشخيص النصوص الشاذة). */
  textCensus?: { seen: number; empty: number; zeroHeight: number; blocks: Array<[string, number]> };
  tableSamples?: Array<{ inf?: boolean; x?: number; y?: number; a: number; rw?: number; ew?: number; h: number; blk: string; text: string }>;
  paperTexts?: { count: number; kinds?: string; samples: Array<{ k: string; a: number; ha: string; va: string; x: number; y: number; h: number; rot: number; blk: string; h0?: number; rw?: number; ew?: number; eh?: number; raw?: string; text: string }> };
  bigTexts?: Array<{ h: number; layer: string; text: string }>;
  build?: string;
  timedOut?: boolean;
  buildProfile?: Array<{ type: string; ms: number; n: number }>;
  parseInfo?: { census?: Record<string, number>; acis?: import('./dxf/types').AcisStats; viewports?: string[]; solids?: SolidSample[]; solidWhere?: Record<string, number>; tokens: number; tokenizeMs: number; sections: Record<string, number>; blocks: number };
  textHeights?: { min: number; median: number; max: number } | null;
  device: { cores?: number; memoryGb?: number; userAgent?: string };
}

const ms = (v: number | undefined): string => (v === undefined ? '-' : `${Math.round(v)}ms`);

/** مدة كل مرحلة = الفرق بين بلوغها وبلوغ التالية (الأخيرة حتى النهاية). */
export function stageDurations(t: OpenTimings): Record<string, number> {
  const marks: Array<[string, number]> = [];
  if (t.convertAt !== undefined) marks.push(['convert', t.convertAt]);
  if (t.parseAt !== undefined) marks.push(['parse', t.parseAt]);
  if (t.buildAt !== undefined) marks.push(['build', t.buildAt]);
  const out: Record<string, number> = {};
  marks.forEach(([name, at], i) => {
    const end = marks[i + 1]?.[1] ?? t.total;
    out[name] = Math.max(0, end - at);
  });
  return out;
}

export function textHeightStats(heights: number[]): { min: number; median: number; max: number } | null {
  const h = heights.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (h.length === 0) return null;
  return { min: h[0] as number, median: h[Math.floor(h.length / 2)] as number, max: h[h.length - 1] as number };
}

const g4 = (n: number): string => (Number.isFinite(n) ? Number(n.toPrecision(4)).toString() : '?');

export function buildReport(r: ReportInput): string {
  const d = stageDurations(r.timings);
  const lines = [
    `CAD-VIEW diagnostic${r.build ? ` (build ${r.build})` : ''}`,
    `file: ${r.name.replace(/[\r\n]/g, ' ')} (${(r.bytes / 1e6).toFixed(2)} MB)`,
    r.error ? `result: ERROR ${r.error.code}${r.error.detail ? ` — ${r.error.detail.slice(0, 200)}` : ''}` : 'result: OK',
    `time: read ${ms(r.timings.read)} | convert ${ms(d['convert'])} | parse ${ms(d['parse'])} | build ${ms(d['build'])} | total ${ms(r.timings.total)}`,
  ];
  if (!r.error) {
    lines.push(
      `dxf: version ${r.version ?? '?'} | units ${r.units ?? 'unspecified'}`,
      `scene: ${r.primitives ?? 0} primitives | ${r.texts ?? 0} texts | ${r.layers ?? 0} layers${r.truncated ? ' | TRUNCATED' : ''}`,
    );
    if (r.buildProfile?.length) {
      lines.push(
        `build profile${r.timedOut ? ' (STOPPED: time budget)' : ''}: ` +
          r.buildProfile.map((p) => `${p.type} ${p.ms}ms (n=${p.n})`).join(', '),
      );
    }
    if (r.parseInfo?.census) {
      const top = Object.entries(r.parseInfo.census)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ');
      lines.push(`entity records: ${top}`);
    }
    if (r.textCensus) {
      const c = r.textCensus;
      lines.push(
        `texts: seen ${c.seen} | empty ${c.empty} | zero-height ${c.zeroHeight} | by block: ${c.blocks.map(([b, n]) => `${b.slice(0, 20)}=${n}`).join(', ')}`,
      );
    }
    if (r.paperTexts) {
      lines.push(
        `paper texts: ${r.paperTexts.count}${r.paperTexts.kinds ? ` (${r.paperTexts.kinds})` : ''} | label samples: ` +
          r.paperTexts.samples
            .map((t) => `{${t.k}${t.k === 'M' ? ` a${t.a}` : ` ha=${t.a}`} ${t.ha}/${t.va} @${g4(t.x)},${g4(t.y)} h=${g4(t.h)} rot=${g4(t.rot)}${t.blk ? ` blk=${t.blk.slice(0, 16)}` : ''}${t.h0 !== undefined ? ` h0=${g4(t.h0)}` : ''}${t.rw !== undefined ? ` rw=${g4(t.rw)}` : ''}${t.ew !== undefined ? ` ew=${g4(t.ew)}` : ''}${t.eh !== undefined ? ` eh=${g4(t.eh)}` : ''}${t.raw ? ` raw=${JSON.stringify(t.raw.slice(0, 120))}` : ''}} "${t.text.replace(/\s+/g, ' ').slice(0, 30)}"`)
            .join(' ; '),
      );
    }
    if (r.tableSamples?.length) {
      lines.push(
        'table text samples: ' +
          r.tableSamples
            .map((t) => `{${t.blk} a${t.a}${t.inf ? 'i' : ''}${t.x !== undefined ? ` @${g4(t.x)},${g4(t.y ?? 0)}` : ''}${t.rw !== undefined ? ` rw=${g4(t.rw)}` : ''}${t.ew !== undefined ? ` ew=${g4(t.ew)}` : ''} h=${g4(t.h)}} "${t.text.replace(/\s+/g, ' ').slice(0, 40)}"`)
            .join(' ; '),
      );
    }
    if (r.bigTexts?.length) {
      lines.push(
        'largest texts: ' +
          r.bigTexts.map((t) => `${g4(t.h)} [${t.layer.slice(0, 30)}] "${t.text.replace(/\s+/g, ' ').slice(0, 220)}"`).join(' ; '),
      );
    }
    const vps = r.parseInfo?.viewports;
    if (vps && vps.length) lines.push(`viewports: ${vps.join(' ; ')}`);
    const ac = r.parseInfo?.acis;
    if (ac && (ac.resolved + ac.budget + ac.noAcds + ac.noHandle + ac.missing + ac.failed + ac.empty > 0 || ac.acdsChars > 0)) {
      lines.push(
        `acis: acds ${ac.acdsChars} chars, ${ac.records} records | drawn ${ac.resolved} (${ac.wires} edges, partial ${ac.partial}, approx ${ac.approx}) | budget ${ac.budget}, no-acds ${ac.noAcds}, no-handle ${ac.noHandle}, missing ${ac.missing}${
          ac.missingSamples.length ? ` [${ac.missingSamples.join(',')}]` : ''
        }, failed ${ac.failed}, empty ${ac.empty}`,
      );
    }
    if (r.parseInfo?.solidWhere && Object.keys(r.parseInfo.solidWhere).length) {
      lines.push(
        `solids by container: ${Object.entries(r.parseInfo.solidWhere)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 25)
          .map(([k, n]) => `${k}=${n}`)
          .join(', ')}`,
      );
    }
    if (r.parseInfo?.solids?.length) {
      lines.push(
        `solid samples: ${r.parseInfo.solids
          .map((x) => `{${x.type} [${x.layer}] chars=${x.chars} codes=${JSON.stringify(x.codes)} head=${JSON.stringify(x.head)}}`)
          .join(' ; ')}`,
      );
    }
    if (r.parseInfo) {
      const sec = Object.entries(r.parseInfo.sections)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ');
      lines.push(`tokens: ${r.parseInfo.tokens} (tokenize ${ms(r.parseInfo.tokenizeMs)}) | blocks ${r.parseInfo.blocks} | ${sec}`);
    }
    if (r.extent) lines.push(`extent: ${g4(r.extent.w)} x ${g4(r.extent.h)}`);
    if (r.bounds) lines.push(`bounds: x ${g4(r.bounds.minX)}..${g4(r.bounds.maxX)} | y ${g4(r.bounds.minY)}..${g4(r.bounds.maxY)}`);
    if (r.solidBounds) {
      const b = r.solidBounds;
      lines.push(`solids bbox (not in fit): x ${g4(b.minX)}..${g4(b.maxX)} | y ${g4(b.minY)}..${g4(b.maxY)}`);
    }
    if (r.acisPlacement) {
      const p = r.acisPlacement;
      const box = (v: number[]): string => `[${v.map(g4).join(',')}]`;
      const one = (s: import('./scene/scene').AcisPlacementSample): string =>
        `{${s.kind} ${s.handle} blk=${s.block.slice(0, 30)} xf=${s.xf} local=${box(s.local)} world=${box(s.world)} m=${box(s.m)}}`;
      lines.push(`acis placement: ${p.total} drawn | inside drawing bounds ${p.inside} | outside ${p.outside}`);
      if (p.far.length) lines.push(`acis far: ${p.far.map(one).join(' ; ')}`);
      if (p.near.length) lines.push(`acis near: ${p.near.map(one).join(' ; ')}`);
    }
    if (r.textHeights) {
      lines.push(`text height: min ${g4(r.textHeights.min)} | median ${g4(r.textHeights.median)} | max ${g4(r.textHeights.max)}`);
      if (r.extent && r.extent.w > 0) {
        const ratio = r.textHeights.median / Math.max(r.extent.w, r.extent.h);
        lines.push(`median text / extent: ${g4(ratio)} (below ~0.002 text is tiny when fully zoomed out)`);
      }
    }
    const u = Object.entries(r.unsupported ?? {})
      .map(([k, v]) => `${k}×${v}`)
      .join(', ');
    lines.push(`not drawn: ${u || 'none'}`);
  }
  lines.push(
    `device: ${r.device.cores ?? '?'} cores | ${r.device.memoryGb ?? '?'} GB | ${(r.device.userAgent ?? '').slice(0, 120)}`,
  );
  return lines.join('\n');
}
