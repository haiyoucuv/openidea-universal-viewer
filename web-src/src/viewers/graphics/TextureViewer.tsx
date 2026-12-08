import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { TGALoader } from "three/examples/jsm/loaders/TGALoader.js";
import { Download, Sun, ZoomIn, ZoomOut } from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./GraphicsViewer.module.less";

type ChannelMode = "rgba" | "r" | "g" | "b" | "a";

interface DecodedTexture {
  width: number;
  height: number;
  /** Linear float [0..inf] for HDR/EXR or normalized [0..1] for TGA, 4 floats per pixel (RGBA) */
  pixels: Float32Array;
  isHdr: boolean;
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}

function decodeRawTexture(ext: string, bytes: Uint8Array): DecodedTexture {
  const buf = bytes.slice().buffer;
  if (ext === "tga") {
    const raw = new TGALoader().parse(buf) as unknown as {
      width?: number;
      height?: number;
      data?: Uint8Array;
      image?: { width: number; height: number; data: Uint8Array };
    };
    const img = raw.image ?? raw;
    if (!img.width || !img.height || !img.data) {
      throw new Error("Invalid TGA texture payload");
    }
    const count = img.width * img.height;
    const pixels = new Float32Array(count * 4);
    for (let i = 0; i < count * 4; i++) {
      pixels[i] = img.data[i] / 255;
    }
    return { width: img.width, height: img.height, pixels, isHdr: false };
  }

  const parsed =
    ext === "exr"
      ? new EXRLoader().setDataType(THREE.FloatType).parse(buf)
      : new RGBELoader().setDataType(THREE.FloatType).parse(buf);

  const width = parsed.width;
  const height = parsed.height;
  const raw = parsed.data;
  const count = width * height;
  const pixels = new Float32Array(count * 4);

  if (raw instanceof Float32Array) {
    const stride = raw.length / count;
    for (let i = 0; i < count; i++) {
      pixels[i * 4] = raw[i * stride] ?? 0;
      pixels[i * 4 + 1] = raw[i * stride + 1] ?? 0;
      pixels[i * 4 + 2] = raw[i * stride + 2] ?? 0;
      pixels[i * 4 + 3] = stride >= 4 ? (raw[i * stride + 3] ?? 1) : 1;
    }
  } else if (raw instanceof Uint16Array) {
    const stride = raw.length / count;
    for (let i = 0; i < count; i++) {
      pixels[i * 4] = halfToFloat(raw[i * stride] ?? 0);
      pixels[i * 4 + 1] = halfToFloat(raw[i * stride + 1] ?? 0);
      pixels[i * 4 + 2] = halfToFloat(raw[i * stride + 2] ?? 0);
      pixels[i * 4 + 3] = stride >= 4 ? halfToFloat(raw[i * stride + 3] ?? 0x3c00) : 1;
    }
  }

  return { width, height, pixels, isHdr: true };
}

function tonemapToSrgb(v: number, exposure: number, isHdr: boolean): number {
  const scaled = Math.max(0, v * exposure);
  if (!isHdr) return Math.min(255, Math.round(scaled * 255));
  // Reinhard + gamma 2.2
  const mapped = scaled / (1 + scaled);
  return Math.min(255, Math.round(Math.pow(mapped, 1 / 2.2) * 255));
}

export function TextureViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [decoded, setDecoded] = useState<DecodedTexture | null>(null);
  const [channel, setChannel] = useState<ChannelMode>("rgba");
  const [exposure, setExposure] = useState(1.0);
  const [zoom, setZoom] = useState(100);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setChannel("rgba");
    setExposure(1.0);
    try {
      const tex = decodeRawTexture(file.ext, file.bytes);
      setDecoded(tex);
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: `${tex.width} × ${tex.height} · ${tex.isHdr ? "HDR Float" : "RGBA8"} (${file.ext.toUpperCase()})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setDecoded(null);
      onStatusChange({
        left: `${file.name} · ${tRef.current("viewers.graphics.parseError")}`,
        right: msg,
      });
    }
  }, [file, onStatusChange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded) return;
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(decoded.width, decoded.height);
    const dst = img.data;
    const src = decoded.pixels;
    const count = decoded.width * decoded.height;

    for (let i = 0; i < count; i++) {
      const s = i * 4;
      const r = tonemapToSrgb(src[s], exposure, decoded.isHdr);
      const g = tonemapToSrgb(src[s + 1], exposure, decoded.isHdr);
      const b = tonemapToSrgb(src[s + 2], exposure, decoded.isHdr);
      const a = Math.min(255, Math.max(0, Math.round(src[s + 3] * 255)));

      if (channel === "rgba") {
        dst[s] = r;
        dst[s + 1] = g;
        dst[s + 2] = b;
        dst[s + 3] = a;
      } else if (channel === "r") {
        dst[s] = r;
        dst[s + 1] = r;
        dst[s + 2] = r;
        dst[s + 3] = 255;
      } else if (channel === "g") {
        dst[s] = g;
        dst[s + 1] = g;
        dst[s + 2] = g;
        dst[s + 3] = 255;
      } else if (channel === "b") {
        dst[s] = b;
        dst[s + 1] = b;
        dst[s + 2] = b;
        dst[s + 3] = 255;
      } else {
        dst[s] = a;
        dst[s + 1] = a;
        dst[s + 2] = a;
        dst[s + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [decoded, channel, exposure]);

  const exportPng = useCallback(async () => {
    const c = canvasRef.current;
    if (!c) return;
    const bytes = await dataUrlToBytes(c.toDataURL("image/png"));
    await saveBytesToDisk(`${stripExtension(file.name)}.png`, bytes, [
      { name: "PNG Image", extensions: ["png"] },
    ]);
  }, [file.name]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        {(["rgba", "r", "g", "b", "a"] as const).map((ch) => (
          <button
            key={ch}
            type="button"
            className={`ol-btn ${channel === ch ? "active" : ""}`}
            onClick={() => setChannel(ch)}
          >
            {ch.toUpperCase()}
          </button>
        ))}
        <div className="ol-sep" />
        <label className="ol-slider-label">
          <Sun size={13} />
          <input
            type="range"
            min={0.1}
            max={4}
            step={0.05}
            value={exposure}
            onChange={(e) => setExposure(Number(e.target.value))}
            style={{ width: 72 }}
          />
        </label>
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.max(25, z - 25))}>
          <ZoomOut size={13} />
        </button>
        <span className={styles.mono}>{zoom}%</span>
        <button type="button" className="ol-btn" onClick={() => setZoom((z) => Math.min(400, z + 25))}>
          <ZoomIn size={13} />
        </button>
        <button type="button" className="ol-btn primary" onClick={() => void exportPng()}>
          <Download size={13} />
          {t("viewers.graphics.exportPng")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [channel, exposure, zoom, exportPng, t, onToolbarChange]);

  if (errorMsg) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.graphics.parseError")}: {errorMsg}
      </div>
    );
  }

  return (
    <div className={`${styles.stage} ol-checker-bg`} data-testid="texture-viewer">
      <canvas
        ref={canvasRef}
        className={styles.canvasFrame}
        style={{
          maxWidth: zoom === 100 ? "100%" : undefined,
          maxHeight: zoom === 100 ? "100%" : undefined,
          width: decoded && zoom !== 100 ? `${Math.round((decoded.width * zoom) / 100)}px` : undefined,
          height: "auto",
        }}
      />
    </div>
  );
}
