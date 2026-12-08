import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { createLocalFileSource, getBridge, loadOpenideaFile, subscribeTheme } from "@/core/bridge";
import { formatBytes, getExtension } from "@/core/format";
import { getHexViewer, resolveViewer, supportsStreaming } from "@/core/registry";
import type { LoadedFile, StatusInfo } from "@/core/types";
import { Toolbar } from "@/components/Toolbar";
import { StatusBar } from "@/components/StatusBar";
import { EmptyOverlay } from "@/components/EmptyOverlay";
import styles from "./App.module.less";

type LoadPhase =
  | { kind: "loading"; detail: string; progress: number | null }
  | { kind: "idle" }
  | { kind: "error"; message: string }
  | { kind: "ready"; file: LoadedFile };

export function App() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [dark, setDark] = useState(true);
  const [phase, setPhase] = useState<LoadPhase>({ kind: "loading", detail: "", progress: null });
  const [toolbarActions, setToolbarActions] = useState<ReactNode>(null);
  const [status, setStatus] = useState<StatusInfo>({ left: "", right: "" });
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    subscribeTheme(setDark);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const api = getBridge();
    if (!api) {
      setPhase({ kind: "idle" });
      setStatus({ left: tRef.current("app.standaloneMode"), right: tRef.current("app.standaloneHint") });
      return;
    }

    loadOpenideaFile({
      shouldStream: (ext) => supportsStreaming(ext),
      onProgress: (loaded, total) => {
        if (cancelled) return;
        const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
        setPhase({
          kind: "loading",
          detail: total > 0 ? `${formatBytes(loaded)} / ${formatBytes(total)} (${pct}%)` : "",
          progress: pct,
        });
      },
    })
      .then((file) => {
        if (cancelled) return;
        if (file) {
          document.title = file.name;
          setPhase({ kind: "ready", file });
        } else {
          setPhase({ kind: "idle" });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setPhase({ kind: "error", message: msg });
        setStatus({ left: tRef.current("app.readErrorTitle"), right: msg });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handlePickedFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      const primary = files.find((f) => Boolean(resolveViewer(getExtension(f.name)))) ?? null;

      // Companion assets (e.g. .bin / textures) dropped onto an already open .gltf tab
      if (!primary && phase.kind === "ready" && phase.file.ext === "gltf") {
        const merged = new Map<string, Blob>(phase.file.companions);
        for (const f of files) merged.set(f.name, f);
        setPhase({ kind: "ready", file: { ...phase.file, companions: merged } });
        return;
      }

      const target = primary ?? files[0];
      const companions = new Map<string, Blob>();
      for (const f of files) {
        if (f !== target) companions.set(f.name, f);
      }

      const ext = getExtension(target.name);
      const localStream = createLocalFileSource(target);

      let nextFile: LoadedFile;
      if (supportsStreaming(ext) && target.size > 0) {
        nextFile = {
          name: target.name,
          ext,
          size: target.size,
          bytes: new Uint8Array(0),
          stream: localStream,
          companions,
        };
      } else {
        setPhase({
          kind: "loading",
          detail: `${target.name} (${formatBytes(target.size)})`,
          progress: null,
        });
        const bytes = new Uint8Array(await target.arrayBuffer());
        nextFile = {
          name: target.name,
          ext,
          size: bytes.byteLength,
          bytes,
          stream: localStream,
          companions,
        };
      }
      document.title = nextFile.name;
      setToolbarActions(null);
      setPhase({ kind: "ready", file: nextFile });
    },
    [phase]
  );

  const handleReloadWithCompanions = useCallback((companions: Map<string, Blob>) => {
    setPhase((prev) =>
      prev.kind === "ready" ? { kind: "ready", file: { ...prev.file, companions } } : prev
    );
  }, []);

  // Global drag & drop
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropping(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDropping(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropping(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) void handlePickedFiles(files);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [handlePickedFiles]);

  const activeFile = phase.kind === "ready" ? phase.file : null;
  const plugin = activeFile ? (resolveViewer(activeFile.ext) ?? getHexViewer()) : undefined;
  const ViewerComponent = plugin?.component;

  return (
    <div className={styles.app}>
      <Toolbar ext={activeFile?.ext} fileName={activeFile?.name} actions={toolbarActions} />

      <main className={styles.stage}>
        {phase.kind === "loading" && (
          <EmptyOverlay
            title={t("app.loadingFile")}
            detail={phase.detail}
            loading
            progress={phase.progress}
          />
        )}

        {phase.kind === "idle" && (
          <EmptyOverlay
            title={t("app.noFileTitle")}
            detail={t("app.noFileDesc")}
            allowPick
            onPickFiles={(files) => void handlePickedFiles(files)}
          />
        )}

        {phase.kind === "error" && (
          <EmptyOverlay
            title={t("app.readErrorTitle")}
            detail={phase.message}
            allowPick
            onPickFiles={(files) => void handlePickedFiles(files)}
          />
        )}

        {phase.kind === "ready" && !ViewerComponent && (
          <EmptyOverlay
            title={t("app.unsupportedTitle", { ext: phase.file.ext || "unknown" })}
            detail={t("app.unsupportedDesc")}
            allowPick
            onPickFiles={(files) => void handlePickedFiles(files)}
          />
        )}

        {phase.kind === "ready" && ViewerComponent && (
          <Suspense fallback={<EmptyOverlay title={t("app.loadingViewer")} loading />}>
            <ViewerComponent
              key={`${phase.file.name}-${phase.file.size}-${phase.file.companions?.size ?? 0}`}
              file={phase.file}
              dark={dark}
              onToolbarChange={setToolbarActions}
              onStatusChange={setStatus}
              onReloadWithCompanions={handleReloadWithCompanions}
            />
          </Suspense>
        )}

        {dropping && <div className={styles.dropOverlay}>{t("app.dropHint")}</div>}
      </main>

      <StatusBar left={status.left} right={status.right} />
    </div>
  );
}
