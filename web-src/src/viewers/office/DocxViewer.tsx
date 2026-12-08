import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { renderAsync } from "docx-preview";
import { ZoomIn, ZoomOut } from "lucide-react";
import { formatBytes } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./OfficeViewer.module.less";

export function DocxViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const hostRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    host.innerHTML = "";
    setErrorMsg(null);

    renderAsync(file.bytes.slice().buffer, host, undefined, {
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      breakPages: true,
      useBase64URL: true,
    })
      .then(() => {
        if (cancelled) return;
        onStatusChange({
          left: `${file.name} · ${formatBytes(file.size)}`,
          right: tRef.current("viewers.office.docxReady"),
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onStatusChange({
          left: `${file.name} · ${tRef.current("viewers.office.parseError")}`,
          right: msg,
        });
      });

    return () => {
      cancelled = true;
      host.innerHTML = "";
    };
  }, [file, onStatusChange]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className="ol-btn"
          onClick={() => setZoom((z) => Math.max(50, z - 15))}
        >
          <ZoomOut size={13} />
        </button>
        <span className={styles.metaText}>{zoom}%</span>
        <button
          type="button"
          className="ol-btn"
          onClick={() => setZoom((z) => Math.min(200, z + 15))}
        >
          <ZoomIn size={13} />
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [zoom, onToolbarChange]);

  if (errorMsg) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.office.parseError")}: {errorMsg}
      </div>
    );
  }

  return (
    <div className={styles.docxStage} data-testid="docx-viewer">
      <div
        ref={hostRef}
        className={styles.docxPaper}
        style={{ transform: `scale(${zoom / 100})` }}
      />
    </div>
  );
}
