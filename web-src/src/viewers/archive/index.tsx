import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Package,
} from "lucide-react";
import { saveBytesToDisk } from "@/core/bridge";
import { formatBytes, getExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import { parseArchive, type ArchiveEntry } from "./parser";
import {
  buildArchiveTree,
  collectAllDirPaths,
  flattenVisibleTree,
  getAncestorDirPaths,
} from "./tree";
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
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setSelectedPath(null);
    setQuery("");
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

      // Auto-expand top-level folders (if few) + ancestors of the initially selected entry
      const initTree = buildArchiveTree(parsed);
      const nextExpanded = new Set<string>();
      const topDirs = initTree.filter((n) => n.isDir);
      if (topDirs.length <= 6) {
        for (const d of topDirs) nextExpanded.add(d.path);
      }
      if (preferred) {
        setSelectedPath(preferred.path);
        for (const anc of getAncestorDirPaths(preferred.path)) nextExpanded.add(anc);
      }
      setExpandedDirs(nextExpanded);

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

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.path.toLowerCase().includes(q));
  }, [entries, query]);

  const treeRoots = useMemo(() => buildArchiveTree(filteredEntries), [filteredEntries]);
  const isSearching = query.trim().length > 0;
  const visibleNodes = useMemo(
    () => flattenVisibleTree(treeRoots, expandedDirs, isSearching),
    [treeRoots, expandedDirs, isSearching]
  );

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const expandAll = () => setExpandedDirs(new Set(collectAllDirPaths(treeRoots)));
  const collapseAll = () => setExpandedDirs(new Set());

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
        // fall through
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
          <div className={styles.summaryRow}>
            <div className={styles.summary}>
              {t("viewers.archive.summary", {
                shown: filteredEntries.length,
                total: entries.length,
                size: formatBytes(totalUncompressed),
              })}
            </div>
            <div className={styles.treeActions}>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={expandAll}
                title={t("viewers.archive.expandAll")}
                aria-label={t("viewers.archive.expandAll")}
              >
                <ChevronsUpDown size={12} />
              </button>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={collapseAll}
                title={t("viewers.archive.collapseAll")}
                aria-label={t("viewers.archive.collapseAll")}
              >
                <ChevronsDownUp size={12} />
              </button>
            </div>
          </div>
        </div>

        <div className={styles.list} data-testid="archive-tree">
          {visibleNodes.slice(0, 2000).map((node) => {
            if (node.isDir) {
              const isOpen = isSearching || expandedDirs.has(node.path);
              return (
                <button
                  key={`dir:${node.path}`}
                  type="button"
                  className={`${styles.row} ${styles.dirRow}`}
                  style={{ paddingLeft: 8 + Math.min(node.depth, 10) * 14 }}
                  onClick={() => toggleDir(node.path)}
                  title={node.path}
                >
                  <span className={styles.chevron}>
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                  {isOpen ? (
                    <FolderOpen size={14} className={styles.folderIcon} />
                  ) : (
                    <Folder size={14} className={styles.folderIcon} />
                  )}
                  <span className={styles.entryPath}>{node.name}</span>
                  <span className={styles.entrySize}>
                    {node.fileCount} · {formatBytes(node.size)}
                  </span>
                </button>
              );
            }

            const ext = getExtension(node.name);
            const Icon = IMAGE_MIME[ext]
              ? FileImage
              : ["json", "xml", "js", "ts", "java", "rs", "py", "toml", "yml", "yaml", "html", "css"].includes(ext)
                ? FileCode
                : FileText;
            return (
              <button
                key={`file:${node.path}`}
                type="button"
                className={`${styles.row} ${node.path === selectedPath ? styles.rowActive : ""}`}
                style={{ paddingLeft: 8 + Math.min(node.depth, 10) * 14 }}
                onClick={() => setSelectedPath(node.path)}
                title={node.path}
              >
                <span className={styles.chevron} />
                <Icon size={13} style={{ flexShrink: 0, opacity: 0.72 }} />
                <span className={styles.entryPath}>{node.name}</span>
                <span className={styles.entrySize}>{formatBytes(node.size)}</span>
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
