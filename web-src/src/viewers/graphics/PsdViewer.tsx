import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readPsd, type Layer, type Psd } from "ag-psd";
import { Download, Eye, EyeOff, ZoomIn, ZoomOut } from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./GraphicsViewer.module.less";

interface FlatLayer {
  id: string;
  name: string;
  depth: number;
  layer: Layer;
  visible: boolean;
  hasCanvas: boolean;
}

function flattenLayers(layers: Layer[] | undefined, depth = 0, prefix = ""): FlatLayer[] {
  if (!layers) return [];
  const out: FlatLayer[] = [];
  // PSD stores bottom-to-top; display top-to-bottom like Photoshop
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    const id = `${prefix}${i}`;
    out.push({
      id,
      name: l.name || `Layer ${i + 1}`,
      depth,
      layer: l,
      visible: !l.hidden,
      hasCanvas: Boolean(l.canvas),
    });
    if (l.children?.length) {
      out.push(...flattenLayers(l.children, depth + 1, `${id}.`));
    }
  }
  return out;
}

function drawLayersRecursive(
  ctx: CanvasRenderingContext2D,
  layers: Layer[] | undefined,
  hiddenMap: Record<string, boolean>,
  prefix = ""
) {
  if (!layers) return;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const id = `${prefix}${i}`;
    if (hiddenMap[id]) continue;
    ctx.save();
    ctx.globalAlpha = l.opacity !== undefined ? l.opacity : 1;
    if (l.children?.length) {
      drawLayersRecursive(ctx, l.children, hiddenMap, `${id}.`);
    } else if (l.canvas) {
      ctx.drawImage(l.canvas, l.left ?? 0, l.top ?? 0);
    }
    ctx.restore();
  }
}

export function PsdViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [psd, setPsd] = useState<Psd | null>(null);
  const [layers, setLayers] = useState<FlatLayer[]>([]);
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setSelectedId(null);
    try {
      const parsed = readPsd(file.bytes);
      setPsd(parsed);
      const flat = flattenLayers(parsed.children);
      setLayers(flat);
      const initHidden: Record<string, boolean> = {};
      for (const item of flat) {
        if (!item.visible) initHidden[item.id] = true;
      }
      setHiddenMap(initHidden);
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: `${parsed.width} × ${parsed.height} · ${flat.length} ${tRef.current("viewers.graphics.layers")}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setPsd(null);
      onStatusChange({
        left: `${file.name} · ${tRef.current("viewers.graphics.parseError")}`,
        right: msg,
      });
    }
  }, [file, onStatusChange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !psd) return;
    canvas.width = psd.width;
    canvas.height = psd.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, psd.width, psd.height);

    const anyLayerChanged = layers.some((l) => Boolean(hiddenMap[l.id]) !== !l.visible);
    if (!anyLayerChanged && psd.canvas) {
      ctx.drawImage(psd.canvas, 0, 0);
    } else if (psd.children?.length) {
      drawLayersRecursive(ctx, psd.children, hiddenMap);
    } else if (psd.canvas) {
      ctx.drawImage(psd.canvas, 0, 0);
    }
  }, [psd, layers, hiddenMap]);

  const exportComposite = useCallback(async () => {
    const c = canvasRef.current;
    if (!c) return;
    const bytes = await dataUrlToBytes(c.toDataURL("image/png"));
    await saveBytesToDisk(`${stripExtension(file.name)}.png`, bytes, [
      { name: "PNG Image", extensions: ["png"] },
    ]);
  }, [file.name]);

  const exportSelectedLayer = useCallback(async () => {
    const item = layers.find((l) => l.id === selectedId);
    if (!item?.layer.canvas) return;
    const bytes = await dataUrlToBytes(item.layer.canvas.toDataURL("image/png"));
    const safeName = item.name.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, "_") || "layer";
    await saveBytesToDisk(`${stripExtension(file.name)}_${safeName}.png`, bytes, [
      { name: "PNG Image", extensions: ["png"] },
    ]);
  }, [file.name, layers, selectedId]);

  const selectedLayer = layers.find((l) => l.id === selectedId);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.max(25, z - 25))}>
          <ZoomOut size={13} />
        </button>
        <span className={styles.mono}>{zoom}%</span>
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.min(400, z + 25))}>
          <ZoomIn size={13} />
        </button>
        <div className="ol-sep" />
        {selectedLayer?.hasCanvas && (
          <button type="button" className="ol-btn" onClick={() => void exportSelectedLayer()}>
            <Download size={13} />
            {t("viewers.graphics.exportLayer")}
          </button>
        )}
        <button type="button" className="ol-btn primary" onClick={() => void exportComposite()}>
          <Download size={13} />
          {t("viewers.graphics.exportPng")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [zoom, selectedLayer, exportComposite, exportSelectedLayer, t, onToolbarChange]);

  if (errorMsg) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.graphics.parseError")}: {errorMsg}
      </div>
    );
  }

  return (
    <div className={styles.root} data-testid="psd-viewer">
      <div className={`${styles.stage} ol-checker-bg`}>
        <canvas
          ref={canvasRef}
          className={styles.canvasFrame}
          style={{
            maxWidth: zoom === 100 ? "100%" : undefined,
            maxHeight: zoom === 100 ? "100%" : undefined,
            width: psd && zoom !== 100 ? `${Math.round((psd.width * zoom) / 100)}px` : undefined,
            height: "auto",
          }}
        />
      </div>

      {layers.length > 0 && (
        <aside className={styles.sidebar}>
          <div className={styles.sideHead}>
            <span>{t("viewers.graphics.layers")}</span>
            <span className={styles.mono}>{layers.length}</span>
          </div>
          <div className={styles.layerList}>
            {layers.map((item) => {
              const hidden = Boolean(hiddenMap[item.id]);
              return (
                <div
                  key={item.id}
                  className={`${styles.layerRow} ${selectedId === item.id ? styles.layerActive : ""} ${hidden ? styles.layerHidden : ""}`}
                  style={{ paddingLeft: 7 + Math.min(item.depth, 6) * 12 }}
                  onClick={() => setSelectedId(item.id)}
                >
                  <button
                    type="button"
                    className={styles.eyeBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      setHiddenMap((prev) => ({ ...prev, [item.id]: !hidden }));
                    }}
                  >
                    {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                  <span className={styles.layerName} title={item.name}>
                    {item.name}
                  </span>
                </div>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
