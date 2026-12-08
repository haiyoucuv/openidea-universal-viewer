import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parse as parseFont, type Font as OpenTypeFont } from "opentype.js";
import { ChevronLeft, ChevronRight, Grid3x3, List, RotateCcw } from "lucide-react";
import { formatBytes } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./FontViewer.module.less";

const WATERFALL_SIZES = [12, 14, 16, 20, 24, 32, 42, 56, 72] as const;
const OT_FEATURES = ["liga", "dlig", "tnum", "smcp", "zero", "ss01"] as const;
const PAGE_SIZE = 120;

interface VarAxis {
  tag: string;
  name: string;
  min: number;
  max: number;
  defaultVal: number;
}

interface GlyphItem {
  index: number;
  unicode?: number;
  hex: string;
  char: string;
  name: string;
  advanceWidth: number;
}

interface FontMetadata {
  family: string;
  subfamily: string;
  glyphs: number;
  version: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  axes: VarAxis[];
}

type NameTable = Record<string, unknown> | undefined;

function pickFontName(names: unknown, key: string): string {
  const root = names as NameTable;
  if (!root) return "";
  const buckets = [root, root.windows as NameTable, root.macintosh as NameTable, root.unicode as NameTable];
  for (const bucket of buckets) {
    const entry = bucket?.[key] as Record<string, string> | undefined;
    if (!entry) continue;
    if (entry.en) return entry.en;
    const first = Object.values(entry).find((v) => typeof v === "string" && v.trim().length > 0);
    if (first) return first;
  }
  return "";
}

function extractVarAxes(font: OpenTypeFont): VarAxis[] {
  const rawFvar = (font.tables as Record<string, unknown> | undefined)?.fvar as
    | { axes?: Array<{ tag?: string; name?: Record<string, string>; minValue?: number; maxValue?: number; defaultValue?: number }> }
    | undefined;
  if (!rawFvar?.axes || !Array.isArray(rawFvar.axes)) return [];
  return rawFvar.axes
    .filter((a) => typeof a.tag === "string" && typeof a.minValue === "number" && typeof a.maxValue === "number")
    .map((a) => ({
      tag: a.tag!,
      name: a.name?.en || a.tag!,
      min: a.minValue!,
      max: a.maxValue!,
      defaultVal: a.defaultValue ?? a.minValue!,
    }));
}

export default function FontViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const parsedFontRef = useRef<OpenTypeFont | null>(null);

  const [familyName, setFamilyName] = useState<string>("");
  const [sample, setSample] = useState(() => t("viewers.font.defaultSample"));
  const [meta, setMeta] = useState<FontMetadata | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mode, setMode] = useState<"waterfall" | "glyphs">("waterfall");
  const [enabledFeatures, setEnabledFeatures] = useState<Record<string, boolean>>({ liga: true });
  const [axisValues, setAxisValues] = useState<Record<string, number>>({});
  const [glyphSearch, setGlyphSearch] = useState("");
  const [glyphPage, setGlyphPage] = useState(0);
  const [selectedGlyphIdx, setSelectedGlyphIdx] = useState<number | null>(null);
  const [allGlyphs, setAllGlyphs] = useState<GlyphItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    const uniqueFamily = `OmniLensFont_${Date.now()}`;
    let face: FontFace | null = null;
    parsedFontRef.current = null;
    setAllGlyphs([]);
    setSelectedGlyphIdx(null);

    try {
      const parsed = parseFont(file.bytes.slice().buffer);
      parsedFontRef.current = parsed;
      const axes = extractVarAxes(parsed);
      const initAxes: Record<string, number> = {};
      for (const a of axes) initAxes[a.tag] = a.defaultVal;
      setAxisValues(initAxes);

      setMeta({
        family: pickFontName(parsed.names, "fontFamily") || pickFontName(parsed.names, "fullName") || file.name,
        subfamily: pickFontName(parsed.names, "fontSubfamily") || "Regular",
        glyphs: parsed.numGlyphs,
        version: pickFontName(parsed.names, "version") || "-",
        unitsPerEm: parsed.unitsPerEm,
        ascender: parsed.ascender,
        descender: parsed.descender,
        axes,
      });

      const list: GlyphItem[] = [];
      const limit = Math.min(parsed.numGlyphs, 20000);
      for (let i = 0; i < limit; i++) {
        const g = parsed.glyphs.get(i);
        const u = g.unicode;
        list.push({
          index: i,
          unicode: u,
          hex: u !== undefined ? `U+${u.toString(16).toUpperCase().padStart(4, "0")}` : `#${i}`,
          char: u !== undefined && u >= 32 ? String.fromCodePoint(u) : "",
          name: g.name || `.glyph${i}`,
          advanceWidth: Math.round(g.advanceWidth ?? 0),
        });
      }
      setAllGlyphs(list);
      const firstPrintable = list.find((item) => item.unicode === 65) ?? list.find((item) => item.char) ?? list[0];
      if (firstPrintable) setSelectedGlyphIdx(firstPrintable.index);
    } catch {
      setMeta(null);
    }

    (async () => {
      try {
        face = new FontFace(uniqueFamily, file.bytes.slice().buffer);
        await face.load();
        if (cancelled) return;
        document.fonts.add(face);
        setFamilyName(uniqueFamily);
        onStatusChange({
          left: `${file.name} · ${formatBytes(file.bytes.byteLength)}`,
          right: tRef.current("viewers.font.loaded", { ext: file.ext.toUpperCase() }),
        });
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onStatusChange({
          left: `${file.name} · ${tRef.current("viewers.font.loadError")}`,
          right: msg,
        });
      }
    })();

    return () => {
      cancelled = true;
      if (face) document.fonts.delete(face);
    };
  }, [file, onStatusChange]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className={`ol-btn ${mode === "waterfall" ? "active" : ""}`}
          onClick={() => setMode("waterfall")}
        >
          <List size={13} />
          {t("viewers.font.tabWaterfall")}
        </button>
        {allGlyphs.length > 0 && (
          <button
            type="button"
            className={`ol-btn ${mode === "glyphs" ? "active" : ""}`}
            onClick={() => setMode("glyphs")}
          >
            <Grid3x3 size={13} />
            {t("viewers.font.tabGlyphs")}
          </button>
        )}
        <div className="ol-sep" />
        <button
          type="button"
          className="ol-btn"
          onClick={() => setSample(t("viewers.font.defaultSample"))}
        >
          <RotateCcw size={13} />
          {t("viewers.font.resetSample")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [mode, allGlyphs.length, t, onToolbarChange]);

  const featureSettings = useMemo(() => {
    return OT_FEATURES.map((tag) => `"${tag}" ${enabledFeatures[tag] ? 1 : 0}`).join(", ");
  }, [enabledFeatures]);

  const variationSettings = useMemo(() => {
    const entries = Object.entries(axisValues);
    if (entries.length === 0) return undefined;
    return entries.map(([tag, val]) => `"${tag}" ${val}`).join(", ");
  }, [axisValues]);

  const filteredGlyphs = useMemo(() => {
    const q = glyphSearch.trim().toLowerCase();
    if (!q) return allGlyphs;
    return allGlyphs.filter(
      (g) =>
        g.char.toLowerCase() === q ||
        g.name.toLowerCase().includes(q) ||
        g.hex.toLowerCase().includes(q)
    );
  }, [allGlyphs, glyphSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredGlyphs.length / PAGE_SIZE));
  const safePage = Math.min(glyphPage, totalPages - 1);
  const pageItems = filteredGlyphs.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const selectedGlyphData = useMemo(() => {
    const font = parsedFontRef.current;
    if (!font || selectedGlyphIdx === null) return null;
    const item = allGlyphs[selectedGlyphIdx];
    if (!item) return null;
    const g = font.glyphs.get(item.index);
    const path = g.getPath(40, 195, 165);
    const d = path.toPathData(2);
    const pts: Array<{ x: number; y: number; onCurve: boolean }> = [];
    for (const cmd of path.commands) {
      if ("x" in cmd && "y" in cmd && cmd.x !== undefined && cmd.y !== undefined) {
        pts.push({ x: cmd.x, y: cmd.y, onCurve: true });
      }
      if ("x1" in cmd && "y1" in cmd && cmd.x1 !== undefined && cmd.y1 !== undefined) {
        pts.push({ x: cmd.x1, y: cmd.y1, onCurve: false });
      }
      if ("x2" in cmd && "y2" in cmd && cmd.x2 !== undefined && cmd.y2 !== undefined) {
        pts.push({ x: cmd.x2, y: cmd.y2, onCurve: false });
      }
    }
    return { item, d, pts };
  }, [allGlyphs, selectedGlyphIdx]);

  return (
    <div className={styles.root}>
      {meta && (
        <div className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>{t("viewers.font.family")}</span>
            <span className={styles.metaValue}>{meta.family}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>{t("viewers.font.subfamily")}</span>
            <span className={styles.metaValue}>{meta.subfamily}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>{t("viewers.font.glyphs")}</span>
            <span className={styles.metaValue}>{meta.glyphs.toLocaleString()}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>{t("viewers.font.version")}</span>
            <span className={styles.metaValue}>{meta.version}</span>
          </div>
        </div>
      )}

      {mode === "waterfall" && (
        <>
          <div className={styles.controlsBar}>
            <div className={styles.featureChips}>
              {OT_FEATURES.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`ol-btn ${enabledFeatures[tag] ? "active" : ""}`}
                  onClick={() => setEnabledFeatures((prev) => ({ ...prev, [tag]: !prev[tag] }))}
                  title={`font-feature-settings: "${tag}"`}
                >
                  {tag}
                </button>
              ))}
            </div>

            {meta && meta.axes.length > 0 && (
              <>
                <div className="ol-sep" />
                {meta.axes.map((axis) => (
                  <label key={axis.tag} className={styles.axisGroup}>
                    <span>
                      {axis.name} ({axisValues[axis.tag] ?? axis.defaultVal})
                    </span>
                    <input
                      type="range"
                      min={axis.min}
                      max={axis.max}
                      step={axis.max - axis.min > 50 ? 1 : 0.1}
                      value={axisValues[axis.tag] ?? axis.defaultVal}
                      onChange={(e) =>
                        setAxisValues((prev) => ({ ...prev, [axis.tag]: Number(e.target.value) }))
                      }
                      style={{ width: 90 }}
                    />
                  </label>
                ))}
              </>
            )}
          </div>

          <input
            className={styles.input}
            type="text"
            value={sample}
            onChange={(e) => setSample(e.target.value)}
            placeholder={t("viewers.font.placeholder")}
          />

          {errorMsg ? (
            <div className={styles.errorText}>
              {t("viewers.font.loadError")}: {errorMsg}
            </div>
          ) : (
            <div className={styles.waterfall}>
              {WATERFALL_SIZES.map((sz) => (
                <div key={sz} className={styles.row}>
                  <span className={styles.sizeTag}>{sz}px</span>
                  <div
                    className={styles.sample}
                    style={{
                      fontFamily: familyName ? `'${familyName}', sans-serif` : "sans-serif",
                      fontSize: `${sz}px`,
                      fontFeatureSettings: featureSettings,
                      fontVariationSettings: variationSettings,
                    }}
                  >
                    {sample || t("viewers.font.defaultSample")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {mode === "glyphs" && (
        <div className={styles.glyphLayout} data-testid="font-glyph-grid">
          <div className={styles.glyphGridWrap}>
            <div className={styles.glyphToolbar}>
              <input
                type="text"
                className={styles.searchInput}
                value={glyphSearch}
                onChange={(e) => {
                  setGlyphSearch(e.target.value);
                  setGlyphPage(0);
                }}
                placeholder={t("viewers.font.searchGlyphs")}
              />
              <div className="ol-group">
                <button
                  type="button"
                  className="ol-btn"
                  disabled={safePage <= 0}
                  onClick={() => setGlyphPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft size={13} />
                </button>
                <span className={styles.sizeTag} style={{ width: "auto" }}>
                  {safePage + 1} / {totalPages} ({filteredGlyphs.length.toLocaleString()})
                </span>
                <button
                  type="button"
                  className="ol-btn"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setGlyphPage((p) => Math.min(totalPages - 1, p + 1))}
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>

            <div className={styles.glyphGrid}>
              {pageItems.map((item) => (
                <button
                  key={item.index}
                  type="button"
                  className={`${styles.glyphCell} ${selectedGlyphIdx === item.index ? styles.glyphCellActive : ""}`}
                  onClick={() => setSelectedGlyphIdx(item.index)}
                >
                  <span
                    className={styles.glyphChar}
                    style={{ fontFamily: familyName ? `'${familyName}', sans-serif` : "sans-serif" }}
                  >
                    {item.char || "□"}
                  </span>
                  <span className={styles.glyphCode}>{item.hex}</span>
                </button>
              ))}
            </div>
          </div>

          {selectedGlyphData && (
            <aside className={styles.inspectorCard}>
              <div className={styles.svgStage}>
                <svg viewBox="0 0 240 240" width="100%" height="100%">
                  <line x1="0" y1="195" x2="240" y2="195" stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
                  <line x1="40" y1="0" x2="40" y2="240" stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
                  <path
                    d={selectedGlyphData.d}
                    fill="color-mix(in srgb, var(--ol-accent) 26%, transparent)"
                    stroke="var(--ol-accent)"
                    strokeWidth="1.6"
                  />
                  {selectedGlyphData.pts.slice(0, 260).map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={pt.onCurve ? 2.3 : 1.7}
                      fill={pt.onCurve ? "#f8fafc" : "#fb923c"}
                      stroke={pt.onCurve ? "var(--ol-accent)" : "none"}
                      strokeWidth="0.9"
                    />
                  ))}
                </svg>
              </div>
              <div className={styles.inspectorRow}>
                <span className={styles.inspectorKey}>Glyph</span>
                <span>{selectedGlyphData.item.name}</span>
              </div>
              <div className={styles.inspectorRow}>
                <span className={styles.inspectorKey}>Unicode</span>
                <span>{selectedGlyphData.item.hex}</span>
              </div>
              <div className={styles.inspectorRow}>
                <span className={styles.inspectorKey}>Index</span>
                <span>#{selectedGlyphData.item.index}</span>
              </div>
              <div className={styles.inspectorRow}>
                <span className={styles.inspectorKey}>Advance Width</span>
                <span>{selectedGlyphData.item.advanceWidth}</span>
              </div>
              {meta && (
                <div className={styles.inspectorRow}>
                  <span className={styles.inspectorKey}>UPM / Asc / Desc</span>
                  <span>
                    {meta.unitsPerEm} / {meta.ascender} / {meta.descender}
                  </span>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
