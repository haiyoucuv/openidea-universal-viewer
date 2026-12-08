import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./GraphicsViewer.module.less";

export function SvgViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const [svgUrl, setSvgUrl] = useState("");
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  const [bg, setBg] = useState<"checker" | "dark" | "light">("checker");
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: "image/svg+xml" }));
    setSvgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const exportPng = useCallback(
    async (scale: number) => {
      const img = imgRef.current;
      if (!img || !img.naturalWidth || !img.naturalHeight) return;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const bytes = await dataUrlToBytes(canvas.toDataURL("image/png"));
      await saveBytesToDisk(`${stripExtension(file.name)}@${scale}x.png`, bytes, [
        { name: "PNG Image", extensions: ["png"] },
      ]);
    },
    [file.name]
  );

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.max(25, z - 25))}>
          <ZoomOut size={13} />
        </button>
        <span className={styles.mono}>{zoom}%</span>
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.min(800, z + 25))}>
          <ZoomIn size={13} />
        </button>
        <button type="button" className="ol-btn" onClick={() => setZoom(100)}>
          <RotateCcw size={13} />
        </button>
        <button
          type="button"
          className="ol-btn"
          onClick={() => setBg((b) => (b === "checker" ? "dark" : b === "dark" ? "light" : "checker"))}
        >
          BG: {bg}
        </button>
        <div className="ol-sep" />
        {[1, 2, 4].map((scale) => (
          <button
            key={scale}
            type="button"
            className={scale === 2 ? "ol-btn primary" : "ol-btn"}
            onClick={() => void exportPng(scale)}
          >
            <Download size={13} />
            PNG {scale}x
          </button>
        ))}
      </div>
    );
    return () => onToolbarChange(null);
  }, [zoom, bg, exportPng, onToolbarChange]);

  const stageBg = bg === "checker" ? "ol-checker-bg" : bg === "dark" ? styles.darkBg : styles.lightBg;

  return (
    <div
      className={`${styles.stage} ${stageBg}`}
      data-testid="svg-viewer"
      onWheel={(e) => {
        if (e.ctrlKey) {
          e.preventDefault();
          setZoom((z) => Math.min(800, Math.max(25, z + (e.deltaY < 0 ? 25 : -25))));
        }
      }}
    >
      {svgUrl && (
        <img
          ref={imgRef}
          src={svgUrl}
          alt={file.name}
          onLoad={(e) => {
            const el = e.currentTarget;
            const w = el.naturalWidth || 256;
            const h = el.naturalHeight || 256;
            setDims({ w, h });
            onStatusChange({
              left: `${file.name} · ${formatBytes(file.size)}`,
              right: `SVG · ${w} × ${h}`,
            });
          }}
          style={{
            width: dims ? `${Math.round((dims.w * zoom) / 100)}px` : undefined,
            maxWidth: zoom === 100 ? "90%" : undefined,
            maxHeight: zoom === 100 ? "90%" : undefined,
          }}
        />
      )}
    </div>
  );
}
