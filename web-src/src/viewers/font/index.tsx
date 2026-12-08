import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parse as parseFont } from "opentype.js";
import { RotateCcw } from "lucide-react";
import { formatBytes } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./FontViewer.module.less";

const WATERFALL_SIZES = [12, 14, 16, 20, 24, 32, 42, 56, 72] as const;

interface FontMetadata {
  family: string;
  subfamily: string;
  glyphs: number;
  version: string;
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

export default function FontViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [familyName, setFamilyName] = useState<string>("");
  const [sample, setSample] = useState(() => t("viewers.font.defaultSample"));
  const [meta, setMeta] = useState<FontMetadata | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const uniqueFamily = `OmniLensFont_${Date.now()}`;
    let face: FontFace | null = null;

    // Parse rich font metadata with opentype.js (works for TTF / OTF / WOFF)
    try {
      const parsed = parseFont(file.bytes.slice().buffer);
      setMeta({
        family: pickFontName(parsed.names, "fontFamily") || pickFontName(parsed.names, "fullName") || file.name,
        subfamily: pickFontName(parsed.names, "fontSubfamily") || "Regular",
        glyphs: parsed.numGlyphs,
        version: pickFontName(parsed.names, "version") || "-",
      });
    } catch {
      // WOFF2 uses brotli; browser FontFace still renders it natively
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
      <button
        type="button"
        className="ol-btn"
        onClick={() => setSample(t("viewers.font.defaultSample"))}
      >
        <RotateCcw size={13} />
        {t("viewers.font.resetSample")}
      </button>
    );
    return () => onToolbarChange(null);
  }, [t, onToolbarChange]);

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
                }}
              >
                {sample || t("viewers.font.defaultSample")}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
