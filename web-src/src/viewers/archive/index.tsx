import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { getHexViewer, resolveViewer } from "@/core/registry";
import type { LoadedFile, StatusInfo, ViewerProps } from "@/core/types";
import { parseArchive, type ArchiveEntry } from "./parser";
import {
  buildArchiveTree,
  collectAllDirPaths,
  flattenVisibleTree,
  getAncestorDirPaths,
} from "./tree";
import styles from "./ArchiveViewer.module.less";

const RASTER_IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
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

function buildArchiveCompanions(entries: ArchiveEntry[], selected: ArchiveEntry): Map<string, Blob> {
  const map = new Map<string, Blob>();
  const dir = selected.path.includes("/")
    ? selected.path.slice(0, selected.path.lastIndexOf("/") + 1)
    : "";
  for (const e of entries) {
    if (e === selected) continue;
    const blob = new Blob([e.data as BlobPart]);
    map.set(e.name, blob);
    if (dir && e.path.startsWith(dir)) {
      map.set(e.path.slice(dir.length), blob);
    }
    map.set(e.path, blob);
  }
  return map;
}

export default function ArchiveViewer({ file, dark, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;

  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [rasterUrl, setRasterUrl] = useState<string | null>(null);
  const [nestedToolbar, setNestedToolbar] = useState<ReactNode>(null);
  const [nestedStatus, setNestedStatus] = useState<StatusInfo | null>(null);
  const [extraCompanions, setExtraCompanions] = useState<Map<string, Blob> | undefined>(undefined);

  useEffect(() => {
    setErrorMsg(null);
    setSelectedPath(null);
    setQuery("");
    setNestedToolbar(null);
    setNestedStatus(null);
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

  // Reset nested viewer state when switching selected entry
  useEffect(() => {
    setNestedToolbar(null);
    setNestedStatus(null);
    setExtraCompanions(undefined);
  }, [selectedPath]);

  // Decide whether the selected entry should be rendered by a rich built-in viewer,
  // a raster image preview, or an inline text viewer.
  const nestedTarget = useMemo(() => {
    if (!selectedEntry) return null;
    const ext = getExtension(selectedEntry.name);
    if (RASTER_IMAGE_MIME[ext]) {
      return { kind: "raster" as const, ext, mime: RASTER_IMAGE_MIME[ext] };
    }
    const matched = resolveViewer(ext);
    if (matched) {
      return { kind: "viewer" as const, ext, plugin: matched };
    }
    if (looksBinary(selectedEntry.data)) {
      return { kind: "viewer" as const, ext, plugin: getHexViewer() };
    }
    return { kind: "text" as const, ext };
  }, [selectedEntry]);

  // Build LoadedFile object for nested rich viewer (including sibling companions for .gltf!)
  const nestedFile = useMemo<LoadedFile | null>(() => {
    if (!selectedEntry || nestedTarget?.kind !== "viewer") return null;
    const ext = nestedTarget.ext;
    let companions = extraCompanions;
    if (!companions && ext === "gltf") {
      companions = buildArchiveCompanions(entries, selectedEntry);
    }
    return {
      name: selectedEntry.name,
      ext,
      size: selectedEntry.data.byteLength,
      bytes: selectedEntry.data,
      companions,
    };
  }, [selectedEntry, nestedTarget, entries, extraCompanions]);

  useEffect(() => {
    if (!selectedEntry || nestedTarget?.kind !== "raster") {
      setRasterUrl(null);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([selectedEntry.data as BlobPart], { type: nestedTarget.mime })
    );
    setRasterUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedEntry, nestedTarget]);

  const handleNestedToolbar = useCallback((node: ReactNode) => {
    setNestedToolbar(node);
  }, []);

  const handleNestedStatus = useCallback((info: StatusInfo) => {
    setNestedStatus(info);
  }, []);

  const handleNestedCompanions = useCallback((next: Map<string, Blob>) => {
    setExtraCompanions(next);
  }, []);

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

  const renderedText = useMemo(() => {
    if (!selectedEntry || nestedTarget?.kind !== "text") return null;
    const maxChars = 250_000;
    const rawText = new TextDecoder("utf-8", { fatal: false }).decode(
      selectedEntry.data.byteLength > maxChars
        ? selectedEntry.data.subarray(0, maxChars)
        : selectedEntry.data
    );
    if (nestedTarget.ext === "json" && selectedEntry.data.byteLength <= 150_000) {
      try {
        return JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        // fall through
      }
    }
    return selectedEntry.data.byteLength > maxChars
      ? `${rawText}\n\n… (${formatBytes(selectedEntry.data.byteLength - maxChars)} truncated)`
      : rawText;
  }, [selectedEntry, nestedTarget]);

  if (errorMsg) {
    return (
      <div className={styles.emptyHint}>
        {t("viewers.archive.parseError")}: {errorMsg}
      </div>
    );
  }

  const NestedViewerComponent =
    nestedTarget?.kind === "viewer" ? nestedTarget.plugin.component : null;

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
            const Icon = RASTER_IMAGE_MIME[ext] || ext === "svg"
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
              <div className={styles.previewHeadLeft}>
                <span className={styles.previewTitle} title={selectedEntry.path}>
                  {selectedEntry.path}
                </span>
                <span className={styles.entrySize}>{formatBytes(selectedEntry.size)}</span>
              </div>
              {nestedToolbar && <div className={styles.previewHeadActions}>{nestedToolbar}</div>}
            </div>

            {NestedViewerComponent && nestedFile ? (
              <div className={styles.nestedViewerHost} data-testid="archive-nested-viewer">
                <Suspense fallback={<div className={styles.emptyHint}>{t("app.loadingViewer")}</div>}>
                  <NestedViewerComponent
                    key={`${selectedEntry.path}-${nestedFile.size}-${nestedFile.companions?.size ?? 0}`}
                    file={nestedFile}
                    dark={dark}
                    onToolbarChange={handleNestedToolbar}
                    onStatusChange={handleNestedStatus}
                    onReloadWithCompanions={handleNestedCompanions}
                  />
                </Suspense>
                {nestedStatus && (
                  <div className={styles.nestedStatus}>
                    <span>{nestedStatus.left}</span>
                    <span>{nestedStatus.right}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.previewBody}>
                {rasterUrl ? (
                  <div className={`${styles.imageWrap} ol-checker-bg`}>
                    <img src={rasterUrl} alt={selectedEntry.name} />
                  </div>
                ) : (
                  <pre className={styles.codeBlock}>{renderedText ?? ""}</pre>
                )}
              </div>
            )}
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
