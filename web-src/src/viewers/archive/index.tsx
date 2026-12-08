import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, FileCode, FileImage, FileText, Package } from "lucide-react";
import { saveBytesToDisk } from "@/core/bridge";
import { formatBytes, getExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import { parseArchive, type ArchiveEntry } from "./parser";
import styles from "./ArchiveViewer.module.less";

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
};

function looksBinary(bytes: Uint8Array): boolean {
  const sample = Math.min(bytes.byteLength, 2048);
  let nonPrintable = 0;
  for (let i = 0; i < sample; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) nonPrintable++;
  }
  return sample > 0 && nonPrintable / sample > 0.15;
}

function formatHexPreview(bytes: Uint8Array, maxBytes = 1024): string {
  const len = Math.min(bytes.byteLength, maxBytes);
  const lines: string[] = [];
  for (let off = 0; off < len; off += 16) {
    const hexParts: string[] = [];
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (off + i < len) {
        const b = bytes[off + i];
        hexParts.push(b.toString(16).padStart(2, "0"));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hexParts.push("  ");
      }
    }
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hexParts.join(" ")}  |${ascii}|`);
  }
  if (bytes.byteLength > maxBytes) {
    lines.push(`… (${formatBytes(bytes.byteLength - maxBytes)} more)`);
  }
  return lines.join("\n");
}

export default function ArchiveViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;

  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setSelectedPath(null);
    try {
      const parsed = parseArchive(file.ext, file.name, file.bytes);
      setEntries(parsed);
      const totalUncompressed = parsed.reduce((acc, e) => acc + e.size, 0);
      const ratio =
        totalUncompressed > 0
          ? Math.max(0, Math.round((1 - file.size / totalUncompressed) * 100))
          : 0;
      const preferred =
        parsed.find((e) => /readme|manifest\.mf|package\.json|plugin\.toml/i.test(e.path)) ??
        parsed[0];
      if (preferred) setSelectedPath(preferred.path);
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: tRef.current("viewers.archive.status", {
          count: parsed.length,
          uncompressed: formatBytes(totalUncompressed),
          ratio,
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setEntries([]);
      onStatusChange({
        left: `${file.name} · ${tRef.current("viewers.archive.parseError")}`,
        right: msg,
      });
    }
  }, [file, onStatusChange]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.path === selectedPath) ?? null,
    [entries, selectedPath]
  );

  useEffect(() => {
    if (!selectedEntry) {
      setPreviewUrl(null);
      return;
    }
    const ext = getExtension(selectedEntry.name);
    const imgMime = IMAGE_MIME[ext];
    if (!imgMime) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([selectedEntry.data as BlobPart], { type: imgMime }));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedEntry]);

  useEffect(() => {
    onToolbarChange(
      selectedEntry ? (
        <button
          type="button"
          className="ol-btn primary"
          onClick={() => void saveBytesToDisk(selectedEntry.name, selectedEntry.data)}
        >
          <Download size={13} />
          {t("viewers.archive.extractSelected")}
        </button>
      ) : null
    );
    return () => onToolbarChange(null);
  }, [selectedEntry, t, onToolbarChange]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.path.toLowerCase().includes(q));
  }, [entries, query]);

  const totalUncompressed = useMemo(
    () => entries.reduce((sum, item) => sum + item.size, 0),
    [entries]
  );

  const renderedContent = useMemo(() => {
    if (!selectedEntry || previewUrl) return null;
    if (looksBinary(selectedEntry.data)) {
      return { kind: "hex" as const, text: formatHexPreview(selectedEntry.data) };
    }
    const maxChars = 250_000;
    const rawText = new TextDecoder("utf-8", { fatal: false }).decode(
      selectedEntry.data.byteLength > maxChars
        ? selectedEntry.data.subarray(0, maxChars)
        : selectedEntry.data
    );
    const ext = getExtension(selectedEntry.name);
    if (ext === "json" && selectedEntry.data.byteLength <= 150_000) {
      try {
        return { kind: "text" as const, text: JSON.stringify(JSON.parse(rawText), null, 2) };
      } catch {
        // fall through to raw
      }
    }
    return {
      kind: "text" as const,
      text:
        selectedEntry.data.byteLength > maxChars
          ? `${rawText}\n\n… (${formatBytes(selectedEntry.data.byteLength - maxChars)} truncated)`
          : rawText,
    };
  }, [selectedEntry, previewUrl]);

  if (errorMsg) {
    return (
      <div className={styles.emptyHint}>
        {t("viewers.archive.parseError")}: {errorMsg}
      </div>
    );
  }

  return (
    <div className={styles.root} data-testid="archive-viewer">
      <aside className={styles.sidebar}>
        <div className={styles.searchBar}>
          <input
            type="text"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("viewers.archive.searchPlaceholder")}
          />
          <div className={styles.summary}>
            {t("viewers.archive.summary", {
              shown: filtered.length,
              total: entries.length,
              size: formatBytes(totalUncompressed),
            })}
          </div>
        </div>
        <div className={styles.list}>
          {filtered.slice(0, 1500).map((entry) => {
            const ext = getExtension(entry.name);
            const Icon = IMAGE_MIME[ext]
              ? FileImage
              : ["json", "xml", "js", "ts", "java", "rs", "py", "toml", "yml", "yaml", "html", "css"].includes(ext)
                ? FileCode
                : FileText;
            return (
              <button
                key={entry.path}
                type="button"
                className={`${styles.row} ${entry.path === selectedPath ? styles.rowActive : ""}`}
                onClick={() => setSelectedPath(entry.path)}
                title={entry.path}
              >
                <Icon size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
                <span className={styles.entryPath}>{entry.path}</span>
                <span className={styles.entrySize}>{formatBytes(entry.size)}</span>
              </button>
            );
          })}
        </div>
      </aside>

      <section className={styles.previewPane}>
        {selectedEntry ? (
          <>
            <div className={styles.previewHead}>
              <span className={styles.previewTitle}>{selectedEntry.path}</span>
              <span className={styles.entrySize}>{formatBytes(selectedEntry.size)}</span>
            </div>
            <div className={styles.previewBody}>
              {previewUrl ? (
                <div className={`${styles.imageWrap} ol-checker-bg`}>
                  <img src={previewUrl} alt={selectedEntry.name} />
                </div>
              ) : (
                <pre className={styles.codeBlock}>{renderedContent?.text ?? ""}</pre>
              )}
            </div>
          </>
        ) : (
          <div className={styles.emptyHint}>
            <Package size={16} style={{ marginRight: 8 }} />
            {t("viewers.archive.selectHint")}
          </div>
        )}
      </section>
    </div>
  );
}
