import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Plyr from "plyr";
import "plyr/dist/plyr.css";
import plyrSprite from "virtual:plyr-sprite";
import {
  Camera,
  FlipHorizontal2,
  Grid2x2,
  Info,
  LayoutGrid,
  Maximize2,
  Repeat,
  StepBack,
  StepForward,
  Subtitles,
} from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, formatTime, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import { Mp4StreamController, type StreamStats } from "./mp4Stream";
import { createSubtitleBlobUrl } from "./subtitles";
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
  const subInputRef = useRef<HTMLInputElement>(null);
  const subTrackUrlRef = useRef<string | null>(null);

  const [mirrored, setMirrored] = useState(false);
  const [actualSize, setActualSize] = useState(false);
  const [checkerBg, setCheckerBg] = useState(false);
  const [loop, setLoop] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [subName, setSubName] = useState<string | null>(null);
  const [busySheet, setBusySheet] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<StreamStats | null>(null);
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
        "captions",
        "settings",
        "pip",
        "fullscreen",
      ],
      settings: ["captions", "speed"],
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

      setMediaInfo(
        latestStreamStats
          ? { ...latestStreamStats, width: width || latestStreamStats.width, height: height || latestStreamStats.height, duration: rawDur || latestStreamStats.duration }
          : {
              bytesRead: file.size,
              totalBytes: file.size,
              width,
              height,
              duration: rawDur,
              bitrateKbps: rawDur > 0 ? Math.round((file.size * 8) / rawDur / 1000) : undefined,
            }
      );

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
      if (subTrackUrlRef.current) {
        URL.revokeObjectURL(subTrackUrlRef.current);
        subTrackUrlRef.current = null;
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

  const exportContactSheet = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight || !Number.isFinite(v.duration) || v.duration <= 0) return;
    setBusySheet(true);
    const prevTime = v.currentTime;
    const wasPlaying = !v.paused;
    v.pause();

    try {
      const cols = 3;
      const rows = 3;
      const count = cols * rows;
      const cellW = Math.min(480, v.videoWidth);
      const cellH = Math.round((cellW / v.videoWidth) * v.videoHeight);
      const pad = 8;
      const headerH = 32;

      const canvas = document.createElement("canvas");
      canvas.width = cols * cellW + (cols + 1) * pad;
      canvas.height = headerH + rows * cellH + (rows + 1) * pad;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "600 13px sans-serif";
      ctx.fillText(
        `${file.name}  ·  ${v.videoWidth}×${v.videoHeight}  ·  ${formatTime(v.duration)}`,
        pad,
        22
      );

      for (let i = 0; i < count; i++) {
        const target = (v.duration * (i + 0.5)) / count;
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 2500);
          const onSeeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          v.addEventListener("seeked", onSeeked, { once: true });
          v.currentTime = target;
        });

        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + pad);
        const y = headerH + pad + row * (cellH + pad);
        ctx.drawImage(v, x, y, cellW, cellH);

        // Timestamp pill
        const label = formatTime(target);
        ctx.fillStyle = "rgba(0,0,0,0.68)";
        ctx.fillRect(x + 6, y + cellH - 22, 48, 17);
        ctx.fillStyle = "#ffffff";
        ctx.font = "11px monospace";
        ctx.fillText(label, x + 11, y + cellH - 10);
      }

      const bytes = await dataUrlToBytes(canvas.toDataURL("image/png"));
      await saveBytesToDisk(`${stripExtension(file.name)}_storyboard.png`, bytes, [
        { name: "PNG Image", extensions: ["png"] },
      ]);
    } finally {
      v.currentTime = prevTime;
      if (wasPlaying) void v.play();
      setBusySheet(false);
    }
  }, [file.name]);

  const handleSubtitlePicked = useCallback(async (picked: File | undefined) => {
    const v = videoRef.current;
    if (!picked || !v) return;
    const raw = await picked.text();
    const url = createSubtitleBlobUrl(raw);

    // Replace any existing custom track
    Array.from(v.querySelectorAll("track[data-ufv-sub]")).forEach((el) => el.remove());
    if (subTrackUrlRef.current) URL.revokeObjectURL(subTrackUrlRef.current);
    subTrackUrlRef.current = url;

    const track = document.createElement("track");
    track.dataset.ufvSub = "1";
    track.kind = "subtitles";
    track.label = picked.name;
    track.srclang = "zh";
    track.src = url;
    track.default = true;
    v.appendChild(track);
    if (v.textTracks.length > 0) {
      v.textTracks[v.textTracks.length - 1].mode = "showing";
    }
    setSubName(picked.name);
  }, []);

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
        <button
          type="button"
          className={`ol-btn ${subName ? "active" : ""}`}
          onClick={() => subInputRef.current?.click()}
          title={subName ?? t("viewers.video.subtitles")}
        >
          <Subtitles size={13} />
          {t("viewers.video.subtitles")}
        </button>
        <button
          type="button"
          className={`ol-btn ${showInfo ? "active" : ""}`}
          onClick={() => setShowInfo((v) => !v)}
        >
          <Info size={13} />
          {t("viewers.video.mediaInfo")}
        </button>
        <button
          type="button"
          className="ol-btn"
          disabled={busySheet}
          onClick={() => void exportContactSheet()}
        >
          <LayoutGrid size={13} />
          {busySheet ? t("viewers.video.generatingSheet") : t("viewers.video.contactSheet")}
        </button>
        <button type="button" className="ol-btn primary" onClick={() => void captureFrame()}>
          <Camera size={13} />
          {t("viewers.video.snapshot")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [
    loop,
    actualSize,
    mirrored,
    checkerBg,
    subName,
    showInfo,
    busySheet,
    stepFrame,
    captureFrame,
    exportContactSheet,
    t,
    onToolbarChange,
  ]);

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
      <input
        ref={subInputRef}
        type="file"
        accept=".srt,.vtt"
        style={{ display: "none" }}
        onChange={(e) => {
          void handleSubtitlePicked(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {fallbackProgress && <div className={styles.fallbackBanner}>{fallbackProgress}</div>}
      {showInfo && mediaInfo && (
        <aside className={styles.infoPanel} data-testid="video-media-info">
          <div className={styles.infoTitle}>
            <span>{t("viewers.video.mediaInfo")}</span>
            <span>{file.ext.toUpperCase()}</span>
          </div>
          <div className={styles.infoRow}>
            <span className={styles.infoKey}>{t("viewers.video.infoResolution")}</span>
            <span className={styles.infoVal}>
              {mediaInfo.width ? `${mediaInfo.width} × ${mediaInfo.height}` : "-"}
            </span>
          </div>
          <div className={styles.infoRow}>
            <span className={styles.infoKey}>{t("viewers.video.infoDuration")}</span>
            <span className={styles.infoVal}>
              {mediaInfo.duration > 0 ? formatTime(mediaInfo.duration) : "-"}
            </span>
          </div>
          {mediaInfo.videoCodec && (
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>{t("viewers.video.infoVideoCodec")}</span>
              <span className={styles.infoVal}>{mediaInfo.videoCodec}</span>
            </div>
          )}
          {mediaInfo.fps && (
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>{t("viewers.video.infoFps")}</span>
              <span className={styles.infoVal}>{mediaInfo.fps} fps</span>
            </div>
          )}
          {mediaInfo.bitrateKbps && (
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>{t("viewers.video.infoBitrate")}</span>
              <span className={styles.infoVal}>~{mediaInfo.bitrateKbps.toLocaleString()} kbps</span>
            </div>
          )}
          {mediaInfo.audioCodec && (
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>{t("viewers.video.infoAudioCodec")}</span>
              <span className={styles.infoVal}>
                {mediaInfo.audioCodec}
                {mediaInfo.audioSampleRate ? ` · ${(mediaInfo.audioSampleRate / 1000).toFixed(1)}kHz` : ""}
                {mediaInfo.audioChannels ? ` · ${mediaInfo.audioChannels}ch` : ""}
              </span>
            </div>
          )}
          <div className={styles.infoRow}>
            <span className={styles.infoKey}>{t("viewers.video.infoFileSize")}</span>
            <span className={styles.infoVal}>{formatBytes(mediaInfo.totalBytes)}</span>
          </div>
          {subName && (
            <div className={styles.infoRow}>
              <span className={styles.infoKey}>{t("viewers.video.subtitles")}</span>
              <span className={styles.infoVal}>{subName}</span>
            </div>
          )}
        </aside>
      )}
      <div className={`${styles.playerWrap} ${mirrored ? styles.mirrored : ""}`}>
        <video ref={videoRef} playsInline preload="auto" />
      </div>
    </div>
  );
}
