import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { Drawer } from './components/Drawer';
import { EmptyState } from './components/EmptyState';
import { IconSearch, IconSheet, IconRuler, IconAlert, IconClock, IconGlobe, IconLayers, IconMoon, IconOpen, IconSun, LogoMark } from './components/icons';
import { LayerPanel } from './components/LayerPanel';
import { SearchPanel } from './components/SearchPanel';
import { EMPTY_OVERLAY, type Overlay } from './core/render/overlay';
import { formatLength, measure, unitsKnown } from './core/scene/measure';
import type { TextHit } from './core/scene/search';
import { RecentList } from './components/RecentList';
import { BACKGROUND, Viewport } from './components/Viewport';
import type { Theme } from './core/render/aci';
import type { RecentEntry } from './core/storage/recent';
import { formatBytes, formatCount } from './i18n/format';
import { describeUnsupported } from './i18n/unsupported';
import { buildReport, textHeightStats, type OpenTimings } from './core/diagnostics';
import { isLang, strings, type Lang } from './i18n/strings';
import { dwgEnabled } from './loader/dwg/registry';
import { openDrawingFile, toErrorInfo, type Drawing, type ErrorInfo, type OpenStage } from './loader/openDrawing';
import { readPref, writePref } from './state/prefs';
import { recentFiles } from './state/services';

const isTheme = (v: string): v is Theme => v === 'dark' || v === 'light';

type Panel = 'layers' | 'recent' | 'search' | null;

/** ننتظر رسم الشاشة (أو 100ms كحد أقصى) ليظهر مؤشر التحميل قبل التحليل الثقيل. */
const nextPaint = () =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      setTimeout(resolve, 0);
    });
  });

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

export function App() {
  const [lang, setLang] = useState<Lang>(() => readPref('lang', isLang, 'ar'));
  const [theme, setTheme] = useState<Theme>(() => readPref('theme', isTheme, 'dark'));
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<OpenStage | null>(null);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [notesDismissed, setNotesDismissed] = useState(false);
  const [view, setView] = useState<'model' | 'paper'>('model');
  const [tool, setTool] = useState<'pan' | 'measure'>('pan');
  const [points, setPoints] = useState<Array<[number, number]>>([]);
  const [marker, setMarker] = useState<[number, number] | null>(null);
  const [focus, setFocus] = useState<{ x: number; y: number; height: number; seq: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [reportCopied, setReportCopied] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [dragging, setDragging] = useState(false);
  const online = useOnline();
  const t = strings[lang];
  const fileInput = useRef<HTMLInputElement | null>(null);
  const token = useRef(0);
  const nameOverride = useRef<string | null>(null);

  // اللغة والمظهر على مستوى الصفحة
  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    root.dataset['theme'] = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BACKGROUND[theme]);
    writePref('lang', lang);
    writePref('theme', theme);
  }, [lang, theme]);

  useEffect(() => {
    document.title = drawing ? `${drawing.name} – ${t.appName}` : `${t.appName} – ${t.tagline}`;
  }, [drawing, t]);

  const refreshRecent = useCallback(async () => {
    try {
      setRecent(await recentFiles.list());
    } catch {
      // التخزين غير متاح: القائمة تبقى فارغة
    }
  }, []);

  useEffect(() => {
    void refreshRecent();
  }, [refreshRecent]);

  /** يفتح ملفًا: يقرأه، يحلله، يعرضه، ثم (اختياريًا) يحفظه في الأخيرة. */
  const open = useCallback(
    async (name: string, read: () => Promise<ArrayBuffer>, remember: boolean) => {
      const mine = ++token.current;
      nameOverride.current = null;
      setBusy(true);
      setStage(null);
      setError(null);
      let fileName = name; // قد تغيّره دالة القراءة (nameOverride) عند الفتح من الأخيرة
      const t0 = performance.now();
      const timings: OpenTimings = { read: 0, total: 0 };
      const device = {
        ...(navigator.hardwareConcurrency ? { cores: navigator.hardwareConcurrency } : {}),
        ...((navigator as Navigator & { deviceMemory?: number }).deviceMemory
          ? { memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory as number }
          : {}),
        userAgent: navigator.userAgent,
      };
      let bytes = 0;
      try {
        const data = await read();
        bytes = data.byteLength;
        fileName = nameOverride.current ?? name;
        timings.read = performance.now() - t0;
        await nextPaint();
        if (mine !== token.current) return;
        const t1 = performance.now();
        const next = await openDrawingFile(fileName, data, (s) => {
          timings[`${s}At` as 'convertAt' | 'parseAt' | 'buildAt'] = performance.now() - t1;
          if (mine === token.current) setStage(s);
        });
        timings.total = performance.now() - t1;
        if (mine !== token.current) return;
        setReport(
          buildReport({
            build: typeof __BUILD_ID__ === 'undefined' ? 'unknown' : __BUILD_ID__,
            name: fileName,
            bytes,
            timings,
            ...(next.version !== undefined ? { version: next.version } : {}),
            ...(next.units !== undefined ? { units: next.units } : {}),
            primitives: next.scene.stats.primitives,
            texts: next.scene.texts.length,
            layers: next.scene.layers.length,
            truncated: next.scene.stats.truncated,
            unsupported: next.scene.stats.unsupported,
            extent: { w: next.scene.bounds.maxX - next.scene.bounds.minX, h: next.scene.bounds.maxY - next.scene.bounds.minY },
            bounds: next.scene.bounds,
            ...(next.scene.stats.solidBounds ? { solidBounds: next.scene.stats.solidBounds } : {}),
            ...(next.scene.stats.acisPlacement ? { acisPlacement: next.scene.stats.acisPlacement } : {}),
            ...(next.parseInfo ? { parseInfo: next.parseInfo } : {}),
            ...(next.scene.stats.timedOut ? { timedOut: true } : {}),
            ...(next.scene.stats.buildProfile ? { buildProfile: next.scene.stats.buildProfile } : {}),
            ...(next.scene.stats.textCensus ? { textCensus: next.scene.stats.textCensus } : {}),
            textHeights: textHeightStats(next.scene.texts.map((x) => x.height)),
            ...(next.paperScene
              ? {
                  paperTexts: {
                    count: next.paperScene.texts.length,
                    kinds: (() => {
                      const h = new Map<string, number>();
                      for (const t of next.paperScene.texts) {
                        const text = t.lines.join(' ');
                        const k = /^(IMAGE|PDF|DWF|DGN)[A-Z]*:/.test(text) ? 'img' : `${t.src?.k ?? '?'}${t.src?.a ?? 0}${t.src?.inf ? 'i' : ''}${t.src?.blk ? '@' + t.src.blk.slice(0, 8) : ''}`;
                        h.set(k, (h.get(k) ?? 0) + 1);
                      }
                      return [...h.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k}=${n}`).join(', ');
                    })(),
                    samples: (() => {
                      // تسميات الصور (IMAGE: …) ليست نصوص الرسم: نستبعدها ونأخذ عيّنة متنوعة بالنوع/المحاذاة/الكتلة
                      const seenKeys = new Set<string>();
                      const out: NonNullable<Parameters<typeof buildReport>[0]['paperTexts']>['samples'] = [];
                      for (const t of next.paperScene.texts) {
                        const text = t.lines.join(' ');
                        if (/^(IMAGE|PDF|DWF|DGN)[A-Z]*:/.test(text)) continue;
                        const key = `${t.src?.k}|${t.src?.a}|${t.src?.inf ? 1 : 0}|${(t.src?.blk ?? '').slice(0, 6)}|${t.hAlign}|${t.vAlign}`;
                        if (seenKeys.has(key) && !/NAME|TITLE|NUMBER|DESCRIPTION|DRAWN|SCALE/i.test(text)) continue;
                        if (seenKeys.has(key) && out.length >= 8) continue;
                        seenKeys.add(key);
                        out.push({
                          k: t.src?.k ?? '?',
                          a: t.src?.a ?? 0,
                          ha: t.hAlign,
                          va: t.vAlign,
                          x: t.x,
                          y: t.y,
                          h: t.height,
                          rot: t.rotation,
                          blk: `${t.src?.blk ?? ''}${t.src?.inf ? ' inf' : ''}`,
                          ...(t.src ? { h0: t.src.h0 } : {}),
                          ...(t.src?.rw !== undefined ? { rw: t.src.rw } : {}),
                          ...(t.src?.ew !== undefined ? { ew: t.src.ew } : {}),
                          ...(t.src?.eh !== undefined ? { eh: t.src.eh } : {}),
                          ...(t.src?.raw ? { raw: t.src.raw } : {}),
                          text,
                        });
                        if (out.length >= 14) break;
                      }
                      // نصوص فيها أكواد تنسيق أو تبدأ برمز (ترقيم قوائم الملاحظات مثلًا): تُكشف بخامها
                      let extra = 0;
                      for (const t of next.paperScene.texts) {
                        const raw = t.src?.raw;
                        if (extra >= 6) break;
                        if (!raw) continue;
                        const text = t.lines.join(' ');
                        if (/^(IMAGE|PDF|DWF|DGN)[A-Z]*:/.test(text)) continue;
                        if (!/\\[A-Za-z]/.test(raw.replace(/\\P/g, '')) && /^[\p{L}\p{N}]/u.test(text)) continue;
                        if (out.some((o) => o.text === text)) continue;
                        extra++;
                        out.push({
                          k: t.src?.k ?? '?', a: t.src?.a ?? 0, ha: t.hAlign, va: t.vAlign, x: t.x, y: t.y, h: t.height, rot: t.rotation,
                          blk: `${t.src?.blk ?? ''}${t.src?.inf ? ' inf' : ''}${t.src?.anno ? ' ANNO' : ''}`,
                          ...(t.src ? { h0: t.src.h0 } : {}),
                          ...(t.src?.rw !== undefined ? { rw: t.src.rw } : {}),
                          ...(t.src?.ew !== undefined ? { ew: t.src.ew } : {}),
                          ...(t.src?.eh !== undefined ? { eh: t.src.eh } : {}),
                          raw, text,
                        });
                      }
                      return out;
                    })(),
                  },
                }
              : {}),
            tableSamples: (() => {
              const seen = new Set<string>();
              const out: Array<{ inf?: boolean; x?: number; y?: number; a: number; rw?: number; ew?: number; h: number; blk: string; text: string }> = [];
              const labelRe = /NAME|TITLE|NUMBER|REFERENCE|DESCRIPTION/i;
              let labels = 0;
              for (const t of next.scene.texts) {
                const src = t.src;
                if (!src || src.k !== 'M') continue;
                const text = t.lines.join(' ');
                const isLabel = labelRe.test(text);
                if (!isLabel && !src.blk.startsWith('*T')) continue;
                const key = `${src.blk}|${src.a}|${src.inf ? 1 : 0}|${src.rw !== undefined}|${isLabel}`;
                if (isLabel ? labels >= 5 : seen.has(key) || out.length >= 8) continue;
                if (isLabel) labels++;
                else seen.add(key);
                out.push({
                  ...(src.inf ? { inf: true } : {}),
                  x: t.x,
                  y: t.y,
                  a: src.a,
                  ...(src.rw !== undefined ? { rw: src.rw } : {}),
                  ...(src.ew !== undefined ? { ew: src.ew } : {}),
                  h: t.height,
                  blk: src.blk,
                  text,
                });
              }
              return out;
            })(),
            bigTexts: [...next.scene.texts]
              .sort((a, b) => b.height - a.height)
              .slice(0, 5)
              .map((t) => ({ h: t.height, layer: t.layer, text: `${t.src ? `{${t.src.k} h0=${Number(t.src.h0.toPrecision(4))} x${Number((t.height / (t.src.h0 || 1)).toPrecision(3))} a${t.src.a}${t.src.anno ? ' ANNOTATIVE' : ''}${t.src.ew !== undefined ? ` ew=${Number(t.src.ew.toPrecision(4))}` : ''}${t.src.eh !== undefined ? ` eh=${Number(t.src.eh.toPrecision(4))}` : ''}${t.src.raw ? ` raw=${JSON.stringify(t.src.raw)}` : ''}${t.src.blk ? ` blk=${t.src.blk.slice(0, 24)}` : ''}} ` : ''}${t.fit ? `<${t.fit.mode} L=${Number(t.fit.length.toPrecision(3))}> ` : ''}${t.lines.join(' ')}` })),
            device,
          }),
        );
        nameOverride.current = null;
        setDrawing(next);
        setHidden(new Set(next.scene.layers.filter((l) => l.hiddenByDefault).map((l) => l.name)));
        setView('model');
        // الملاحظات الجسيمة (رسم فارغ/مقتطع) تُفتح؛ قائمة العناصر الناقصة تبدأ شارةً مضغوطة كي لا تحجب اللوحة
        setNotesDismissed(next.scene.stats.primitives > 0 && !next.scene.stats.truncated);
        setTool('pan');
        setPoints([]);
        setMarker(null);
        setFocus(null);
        setPanel(null);
        // الحفظ في الأخيرة لا يُبقي مؤشر التحميل ظاهرًا
        void (remember ? recentFiles.add(name, data).catch(() => null) : Promise.resolve()).then(refreshRecent);
      } catch (e) {
        if (mine === token.current) {
          const info = toErrorInfo(e);
          setError(info);
          timings.total = performance.now() - t0;
          setReport(
            buildReport({
            build: typeof __BUILD_ID__ === 'undefined' ? 'unknown' : __BUILD_ID__,
              name: fileName,
              bytes,
              timings,
              error: info.detail === undefined ? { code: info.code } : { code: info.code, detail: info.detail },
              device,
            }),
          );
        }
      } finally {
        nameOverride.current = null;
        if (mine === token.current) setBusy(false);
      }
    },
    [refreshRecent],
  );

  const openFile = useCallback(
    (file: File) => open(file.name, () => file.arrayBuffer(), true),
    [open],
  );

  const openSample = useCallback(
    () =>
      open(
        'sample.dxf',
        async () => {
          const res = await fetch('samples/sample.dxf');
          if (!res.ok) throw new DOMException('sample', 'NotFoundError');
          return res.arrayBuffer();
        },
        false,
      ),
    [open],
  );

  const openRecent = useCallback(
    (id: string) =>
      open(
        '',
        async () => {
          const item = await recentFiles.open(id);
          if (!item) throw new DOMException('recent', 'NotFoundError');
          nameOverride.current = item.entry.name;
          return item.data;
        },
        false,
      ),
    [open],
  );

  // فتح الملفات من نظام التشغيل بعد تثبيت التطبيق (File Handling API)
  useEffect(() => {
    window.launchQueue?.setConsumer(async (params) => {
      const handle = params.files[0];
      if (handle) void openFile(await handle.getFile());
    });
  }, [openFile]);

  // Escape يغلق اللوحة المفتوحة
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  const onPicked = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = ''; // للسماح بإعادة اختيار نفس الملف
    if (file) void openFile(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) void openFile(file);
  };

  const toggleLayer = (name: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const shown = (view === 'paper' && drawing?.paperScene ? drawing.paperScene : drawing?.scene) ?? null;
  const layers = shown?.layers ?? [];
  const visibleLayers = layers.filter((l) => !hidden.has(l.name)).length;

  const missing = useMemo(
    () => (drawing ? describeUnsupported(drawing.scene.stats.unsupported, lang) : []),
    [drawing, lang],
  );
  const notes = useMemo(() => {
    if (!drawing) return [];
    const { stats } = drawing.scene;
    const out: string[] = [];
    if (stats.primitives === 0) out.push(t.noGeometry);
    if (stats.truncated) out.push(t.truncated);
    return out;
  }, [drawing, t]);
  const hasNotice = notes.length > 0 || missing.length > 0;

  const measurement = points.length === 2 ? measure(points[0] as [number, number], points[1] as [number, number]) : null;
  const measureText = measurement ? formatLength(measurement.distance, drawing?.units, lang) : null;
  const overlay: Overlay = useMemo(
    () => (marker || points.length > 0 ? { marker, points, label: measureText } : EMPTY_OVERLAY),
    [marker, points, measureText],
  );
  const onMeasurePick = (x: number, y: number) =>
    setPoints((cur) => {
      if (cur.length >= 2) return [[x, y]];
      const first = cur[0];
      if (first && first[0] === x && first[1] === y) return cur; // نقرة مزدوجة على نفس الرأس
      return [...cur, [x, y]];
    });
  const onSearchPick = (hit: TextHit) => {
    setMarker([hit.x, hit.y]);
    setFocus((cur) => ({ x: hit.x, y: hit.y, height: hit.height, seq: (cur?.seq ?? 0) + 1 }));
    // على الشاشات الضيقة تغطي اللوحة العرض: نغلقها ليظهر الموضع
    if (window.matchMedia('(max-width: 720px)').matches) setPanel(null);
  };
  const copyMeasurement = async () => {
    if (!measurement || !measureText) return;
    const text = `${t.measureDistance}: ${measureText} | ΔX ${formatLength(Math.abs(measurement.dx), drawing?.units, lang)} | ΔY ${formatLength(Math.abs(measurement.dy), drawing?.units, lang)} | ${t.measureAngle}: ${measurement.angle.toFixed(1)}°`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // الحافظة غير متاحة: المستخدم يرى القيمة على الشاشة
    }
  };

  const togglePanel = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  return (
    <div
      className="app"
      onDragOver={(e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e: DragEvent<HTMLDivElement>) => {
        if (e.currentTarget === (e as unknown as { target: unknown }).target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <div className="brand">
          <LogoMark />
          <span>{t.appName}</span>
        </div>
        <button type="button" className="btn primary" onClick={() => fileInput.current?.click()} data-testid="open">
          <IconOpen />
          <span className="btn-label">{t.open}</span>
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={panel === 'recent'}
          onClick={() => togglePanel('recent')}
          aria-label={t.recent}
          data-testid="toggle-recent"
        >
          <IconClock />
          <span className="btn-label">{t.recent}</span>
        </button>
        <button
          type="button"
          className="btn"
          disabled={!drawing}
          aria-pressed={panel === 'layers'}
          onClick={() => togglePanel('layers')}
          aria-label={t.layers}
          data-testid="toggle-layers"
        >
          <IconLayers />
          <span className="btn-label">{t.layers}</span>
          {drawing && layers.length > 0 && (
            <span className="badge">
              {visibleLayers}/{layers.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!drawing}
          aria-pressed={panel === 'search'}
          onClick={() => togglePanel('search')}
          aria-label={t.searchTitle}
          data-testid="toggle-search"
        >
          <IconSearch />
          <span className="btn-label">{t.searchTitle}</span>
        </button>
        {drawing?.paperScene && (
          <button
            type="button"
            className="btn"
            aria-pressed={view === 'paper'}
            onClick={() => {
              setView((v) => (v === 'paper' ? 'model' : 'paper'));
              setTool('pan');
              setPoints([]);
              setMarker(null);
            }}
            aria-label={view === 'paper' ? t.modelView : t.paperView}
            title={t.paperHint}
            data-testid="toggle-paper"
          >
            <IconSheet />
            <span className="btn-label">{view === 'paper' ? t.modelView : t.paperView}</span>
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={!drawing}
          aria-pressed={tool === 'measure'}
          onClick={() => {
            setTool((cur) => (cur === 'measure' ? 'pan' : 'measure'));
            setPoints([]);
          }}
          aria-label={t.measure}
          data-testid="toggle-measure"
        >
          <IconRuler />
          <span className="btn-label">{t.measure}</span>
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? t.toLight : t.toDark}
          title={theme === 'dark' ? t.toLight : t.toDark}
          data-testid="toggle-theme"
        >
          {theme === 'dark' ? <IconSun /> : <IconMoon />}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
          data-testid="toggle-lang"
        >
          <IconGlobe />
          <span className="btn-label">{t.switchLang}</span>
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept={
            dwgEnabled()
              ? '.dxf,.dwg,.DXF,.DWG,image/vnd.dxf,image/vnd.dwg,application/dxf,application/acad,application/octet-stream'
              : '.dxf,.DXF,image/vnd.dxf,application/dxf,application/octet-stream'
          }
          onChange={onPicked}
          data-testid="file-input"
        />
      </header>

      {error && (
        <div className="banner error" role="alert" data-testid="error">
          <IconAlert />
          <p>{t.errors[error.code](error.detail)}</p>
          <button type="button" className="btn small" onClick={() => setError(null)}>
            {t.dismiss}
          </button>
        </div>
      )}
      {hasNotice && !notesDismissed && (
        <div className="banner note" role="status" data-testid="notes">
          <IconAlert />
          <div className="note-body">
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
            {missing.length > 0 && (
              <>
                <p className="note-title">{t.missingTitle}</p>
                <ul className="missing" data-testid="missing-list">
                  {missing.map((m) => (
                    <li key={m.type}>
                      <strong>
                        {m.label} ×{formatCount(m.count)}
                      </strong>
                      <span> — {m.hint}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <button type="button" className="btn small" onClick={() => setNotesDismissed(true)}>
            {t.dismiss}
          </button>
        </div>
      )}
      {hasNotice && notesDismissed && (
        <button
          type="button"
          className="banner note chip"
          data-testid="notes-chip"
          onClick={() => setNotesDismissed(false)}
        >
          {missing.length > 0 ? t.missingChip(formatCount(missing.length)) : `⚠ ${notes[0] ?? ''}`}
        </button>
      )}

      <main className="stage">
        <Viewport
          scene={shown}
          model={view === 'paper' && drawing?.paperScene ? drawing.scene : null}
          hidden={hidden}
          theme={theme}
          labels={{ zoomIn: t.zoomIn, zoomOut: t.zoomOut, fitView: t.fitView }}
          tool={tool}
          onPick={onMeasurePick}
          overlay={overlay}
          focus={focus}
        />
        {tool === 'measure' && drawing && (
          <div className="measure-bar" role="status" data-testid="measure-bar">
            {measurement && measureText ? (
              <>
                <strong data-testid="measure-value">
                  {t.measureDistance}: {measureText}
                </strong>
                <span dir="ltr">
                  ΔX {measurement.dx.toFixed(2)} · ΔY {measurement.dy.toFixed(2)} · {measurement.angle.toFixed(1)}°
                </span>
              </>
            ) : (
              <span>{points.length === 0 ? t.measureFirst : t.measureSecond}</span>
            )}
            {!unitsKnown(drawing.units) && <small>{t.measureUnitsUnknown}</small>}
            <span className="measure-actions">
              {measurement && (
                <button type="button" className="btn small" onClick={() => void copyMeasurement()}>
                  {copied ? t.copied : t.copy}
                </button>
              )}
              <button type="button" className="btn small" onClick={() => setPoints([])}>
                {t.measureClear}
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setTool('pan');
                  setPoints([]);
                }}
              >
                {t.measureDone}
              </button>
            </span>
          </div>
        )}
        {!drawing && !busy && (
          <EmptyState
            t={t}
            lang={lang}
            recent={recent}
            onPick={() => fileInput.current?.click()}
            onSample={() => void openSample()}
            onOpenRecent={(id) => void openRecent(id)}
          />
        )}
        {busy && (
          <div className="loading" role="status" data-testid="loading">
            <span className="spinner" />
            {stage === 'convert' ? t.stageConvert : stage === 'parse' ? t.stageParse : stage === 'build' ? t.stageBuild : t.loading}
          </div>
        )}
        <Drawer
          title={t.layers}
          open={panel === 'layers'}
          closeLabel={t.close}
          onClose={() => setPanel(null)}
          testId="layers-drawer"
        >
          <LayerPanel
            layers={layers}
            hidden={hidden}
            theme={theme}
            t={t}
            onToggle={toggleLayer}
            onShowAll={() => setHidden(new Set())}
            onHideAll={() => setHidden(new Set(layers.map((l) => l.name)))}
          />
        </Drawer>
        <Drawer
          title={t.searchTitle}
          open={panel === 'search'}
          closeLabel={t.close}
          onClose={() => setPanel(null)}
          testId="search-drawer"
        >
          <SearchPanel scene={shown} hidden={hidden} t={t} onPick={onSearchPick} />
        </Drawer>
        <Drawer
          title={t.recentTitle}
          open={panel === 'recent'}
          closeLabel={t.close}
          onClose={() => setPanel(null)}
          testId="recent-drawer"
        >
          <RecentList
            entries={recent}
            lang={lang}
            t={t}
            onOpen={(id) => {
              setPanel(null);
              void openRecent(id);
            }}
            onRemove={(id) => void recentFiles.remove(id).then(refreshRecent)}
            onClear={recent.length ? () => void recentFiles.clear().then(refreshRecent) : undefined}
          />
        </Drawer>
        {dragging && <div className="drop-overlay">{t.dropHint}</div>}
      </main>

      <footer className="statusbar">
        <span className="file-name" dir="auto" data-testid="file-name">
          {drawing?.name ?? ''}
        </span>
        {report && (
          <button
            type="button"
            className="btn small"
            data-testid="copy-report"
            onClick={() => {
              void navigator.clipboard
                .writeText(report)
                .then(() => {
                  setReportCopied(true);
                  window.setTimeout(() => setReportCopied(false), 1500);
                })
                .catch(() => window.prompt(t.reportManual, report));
            }}
          >
            {reportCopied ? t.copied : t.reportCopy}
          </button>
        )}
        {drawing && (
          <span className="muted">
            <bdi>{t.items(formatCount((shown ?? drawing.scene).stats.primitives))}</bdi> · <bdi>{formatBytes(drawing.size)}</bdi>
          </span>
        )}
        <span className="net" data-online={online} data-testid="net-status">
          <i aria-hidden="true" />
          {online ? t.online : t.offline}
        </span>
      </footer>
    </div>
  );
}
