import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Plyr from "plyr";
import "plyr/dist/plyr.css";
import plyrSprite from "virtual:plyr-sprite";
import {
  Camera,
  FlipHorizontal2,
  Grid2x2,
  Maximize2,
  Repeat,
  StepBack,
  StepForward,
} from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, formatTime, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import { Mp4StreamController, type StreamStats } from "./mp4Stream";
import styles from "./VideoViewer.module.less";

const VIDEO_MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  mkv: "video/x-matroska",
};

const STREAMABLE_MP4_EXTS = new Set(["mp4", "m4v", "mov"]);
const FRAME_STEP = 1 / 30;

export default function VideoViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const videoRef = useRef<HTMLVideoElement>(null);
  const plyrRef = useRef<Plyr | null>(null);

  const [mirrored, setMirrored] = useState(false);
  const [actualSize, setActualSize] = useState(false);
  const [checkerBg, setCheckerBg] = useState(false);
  const [loop, setLoop] = useState(false);
  const [fallbackProgress, setFallbackProgress] = useState<string | null>(null);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let disposed = false;
    let blobUrl: string | null = null;
    let streamCtrl: Mp4StreamController | null = null;
    let latestStreamStats: StreamStats | null = null;

    const player = new Plyr(videoEl, {
      loadSprite: false,
      iconUrl: "",
      blankVideo: "",
      controls: [
        "play-large",
        "play",
        "progress",
        "current-time",
        "duration",
        "mute",
        "volume",
        "settings",
        "pip",
        "fullscreen",
      ],
      settings: ["speed"],
      speed: { selected: 1, options: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4] },
      keyboard: { focused: true, global: true },
      tooltips: { controls: true, seek: true },
    });
    plyrRef.current = player;

    const updateStatus = () => {
      if (disposed) return;
      const width = videoEl.videoWidth || latestStreamStats?.width || 0;
      const height = videoEl.videoHeight || latestStreamStats?.height || 0;
      const res = width && height ? `${width} × ${height}` : tRef.current("viewers.video.unknownRes");
      const rawDur = Number.isFinite(videoEl.duration)
        ? videoEl.duration
        : (latestStreamStats?.duration ?? 0);
      const dur = rawDur > 0 ? formatTime(rawDur) : "--:--";

      const leftParts = [`${file.name} · ${formatBytes(file.size)}`];
      if (latestStreamStats) {
        leftParts.push(
          tRef.current("viewers.video.streaming", {
            loaded: formatBytes(latestStreamStats.bytesRead),
          })
        );
      }
      onStatusChange({
        left: leftParts.join(" · "),
        right: `${res} · ${dur} · ${videoEl.playbackRate}x`,
      });
    };

    const mountBlobBytes = (bytes: Uint8Array) => {
      if (disposed) return;
      const mime = VIDEO_MIME[file.ext] ?? "video/mp4";
      const blob = new Blob([bytes as BlobPart], { type: mime });
      blobUrl = URL.createObjectURL(blob);
      videoEl.src = blobUrl;
      updateStatus();
    };

    const onError = () => {
      if (disposed || streamCtrl) return;
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: tRef.current("viewers.video.decodeError", { ext: file.ext }),
      });
    };

    videoEl.addEventListener("loadedmetadata", updateStatus);
    videoEl.addEventListener("ratechange", updateStatus);
    videoEl.addEventListener("error", onError);

    (async () => {
      const canStreamMp4 =
        Boolean(file.stream) &&
        file.bytes.byteLength === 0 &&
        STREAMABLE_MP4_EXTS.has(file.ext) &&
        typeof MediaSource !== "undefined";

      if (canStreamMp4 && file.stream) {
        try {
          streamCtrl = new Mp4StreamController(videoEl, file.stream, (stats) => {
            latestStreamStats = stats;
            updateStatus();
          });
          await streamCtrl.start();
          return;
        } catch {
          // Gracefully fall back to parallel chunked Blob loading if MSE/codec unsupported
          streamCtrl?.dispose();
          streamCtrl = null;
          latestStreamStats = null;
          if (disposed) return;
        }

        try {
          setFallbackProgress(tRef.current("viewers.video.fallbackLoading", { pct: 0 }));
          const allBytes = await file.stream.readAll((loaded, total) => {
            if (disposed) return;
            const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
            setFallbackProgress(tRef.current("viewers.video.fallbackLoading", { pct }));
          });
          if (disposed) return;
          setFallbackProgress(null);
          mountBlobBytes(allBytes);
        } catch {
          if (disposed) return;
          setFallbackProgress(null);
          onError();
        }
        return;
      }

      if (file.bytes.byteLength > 0) {
        mountBlobBytes(file.bytes);
      } else if (file.stream) {
        setFallbackProgress(tRef.current("viewers.video.fallbackLoading", { pct: 0 }));
        const allBytes = await file.stream.readAll((loaded, total) => {
          if (disposed) return;
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          setFallbackProgress(tRef.current("viewers.video.fallbackLoading", { pct }));
        });
        if (disposed) return;
        setFallbackProgress(null);
        mountBlobBytes(allBytes);
      }
    })();

    return () => {
      disposed = true;
      videoEl.removeEventListener("loadedmetadata", updateStatus);
      videoEl.removeEventListener("ratechange", updateStatus);
      videoEl.removeEventListener("error", onError);
      streamCtrl?.dispose();
      streamCtrl = null;
      player.destroy();
      plyrRef.current = null;
      videoEl.removeAttribute("src");
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = null;
      }
    };
  }, [file, onStatusChange]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.loop = loop;
    }
  }, [loop]);

  const stepFrame = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    v.currentTime = Math.min(dur, Math.max(0, v.currentTime + delta));
  }, []);

  const captureFrame = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const g = canvas.getContext("2d");
    if (!g) return;
    if (mirrored) {
      g.translate(canvas.width, 0);
      g.scale(-1, 1);
    }
    g.drawImage(v, 0, 0, canvas.width, canvas.height);
    const bytes = await dataUrlToBytes(canvas.toDataURL("image/png"));
    const ts = Math.floor(v.currentTime * 1000);
    await saveBytesToDisk(`${stripExtension(file.name)}_${ts}ms.png`, bytes, [
      { name: "PNG Image", extensions: ["png"] },
    ]);
  }, [file.name, mirrored]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      if (ev.key === ",") {
        ev.preventDefault();
        stepFrame(-FRAME_STEP);
      } else if (ev.key === ".") {
        ev.preventDefault();
        stepFrame(FRAME_STEP);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepFrame]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button type="button" className="ol-btn" onClick={() => stepFrame(-FRAME_STEP)} title=",">
          <StepBack size={13} />
          {t("viewers.video.prevFrame")}
        </button>
        <button type="button" className="ol-btn" onClick={() => stepFrame(FRAME_STEP)} title=".">
          {t("viewers.video.nextFrame")}
          <StepForward size={13} />
        </button>
        <div className="ol-sep" />
        <button
          type="button"
          className={`ol-btn ${loop ? "active" : ""}`}
          onClick={() => setLoop((v) => !v)}
        >
          <Repeat size={13} />
          {loop ? t("viewers.video.loopOn") : t("viewers.video.loopOff")}
        </button>
        <button
          type="button"
          className={`ol-btn ${actualSize ? "active" : ""}`}
          onClick={() => setActualSize((v) => !v)}
        >
          <Maximize2 size={13} />
          {actualSize ? t("viewers.video.actualSize") : t("viewers.video.fitWindow")}
        </button>
        <button
          type="button"
          className={`ol-btn ${mirrored ? "active" : ""}`}
          onClick={() => setMirrored((v) => !v)}
        >
          <FlipHorizontal2 size={13} />
          {t("viewers.video.mirror")}
        </button>
        <button
          type="button"
          className={`ol-btn ${checkerBg ? "active" : ""}`}
          onClick={() => setCheckerBg((v) => !v)}
        >
          <Grid2x2 size={13} />
          {t("viewers.video.checkerBg")}
        </button>
        <button type="button" className="ol-btn primary" onClick={() => void captureFrame()}>
          <Camera size={13} />
          {t("viewers.video.snapshot")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [loop, actualSize, mirrored, checkerBg, stepFrame, captureFrame, t, onToolbarChange]);

  return (
    <div
      className={`${styles.stage} ${checkerBg ? "ol-checker-bg" : styles.darkStage} ${actualSize ? styles.actual : ""}`}
    >
      <div
        id="sprite-plyr"
        style={{ display: "none" }}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: plyrSprite }}
      />
      {fallbackProgress && <div className={styles.fallbackBanner}>{fallbackProgress}</div>}
      <div className={`${styles.playerWrap} ${mirrored ? styles.mirrored : ""}`}>
        <video ref={videoRef} playsInline preload="auto" />
      </div>
    </div>
  );
}
