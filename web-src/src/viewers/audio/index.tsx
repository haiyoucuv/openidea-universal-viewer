import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import WaveSurfer from "wavesurfer.js";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Repeat,
  Volume2,
  VolumeX,
  ZoomIn,
  Scissors,
} from "lucide-react";
import { formatBytes, formatTime } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./AudioViewer.module.less";

const AUDIO_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  opus: "audio/opus",
  weba: "audio/webm",
};

export default function AudioViewer({ file, dark, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const waveHostRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [metaText, setMetaText] = useState(() => `${formatBytes(file.bytes.byteLength)} · ${t("viewers.audio.decoding")}`);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loopRef = useRef(loop);
  const loopARef = useRef(loopA);
  const loopBRef = useRef(loopB);
  loopRef.current = loop;
  loopARef.current = loopA;
  loopBRef.current = loopB;

  useEffect(() => {
    const container = waveHostRef.current;
    if (!container) return;

    const mime = AUDIO_MIME[file.ext] ?? "audio/mpeg";
    const blob = new Blob([file.bytes as BlobPart], { type: mime });
    const url = URL.createObjectURL(blob);

    const accent =
      getComputedStyle(document.documentElement).getPropertyValue("--ol-accent").trim() || "#3b82f6";

    const ws = WaveSurfer.create({
      container,
      height: 156,
      waveColor: dark ? "rgba(148, 155, 168, 0.38)" : "rgba(98, 107, 124, 0.35)",
      progressColor: accent,
      cursorColor: dark ? "#ffffff" : "#0f172a",
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1.5,
      barRadius: 2,
      normalize: true,
      url,
    });
    wsRef.current = ws;

    ws.on("decode", (dur) => {
      setDuration(dur);
      const buf = ws.getDecodedData();
      const kbps = dur > 0 ? Math.round((file.bytes.byteLength * 8) / dur / 1000) : 0;
      const sr = buf ? `${(buf.sampleRate / 1000).toFixed(1)} kHz` : "";
      const ch = buf
        ? buf.numberOfChannels === 1
          ? tRef.current("viewers.audio.mono")
          : tRef.current("viewers.audio.channels", { count: buf.numberOfChannels })
        : "";
      const parts = [formatBytes(file.bytes.byteLength), formatTime(dur)];
      if (kbps > 0) parts.push(`~${kbps} kbps`);
      if (sr) parts.push(sr);
      if (ch) parts.push(ch);
      setMetaText(parts.join(" · "));
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.bytes.byteLength)}`,
        right: [sr || file.ext.toUpperCase(), ch, formatTime(dur)].filter(Boolean).join(" · "),
      });
    });

    ws.on("timeupdate", (time) => {
      setCurrentTime(time);
      if (loopARef.current !== null && loopBRef.current !== null && time >= loopBRef.current) {
        ws.setTime(loopARef.current);
      }
    });

    ws.on("play", () => setPlaying(true));
    ws.on("pause", () => setPlaying(false));
    ws.on("finish", () => {
      if (loopRef.current) {
        ws.setTime(0);
        void ws.play();
      } else {
        setPlaying(false);
      }
    });
    ws.on("error", () => {
      setErrorText(tRef.current("viewers.audio.decodeError", { ext: file.ext }));
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.bytes.byteLength)}`,
        right: tRef.current("viewers.audio.decodeError", { ext: file.ext }),
      });
    });

    return () => {
      ws.destroy();
      wsRef.current = null;
      URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, onStatusChange]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    const accent =
      getComputedStyle(document.documentElement).getPropertyValue("--ol-accent").trim() || "#3b82f6";
    ws.setOptions({
      waveColor: dark ? "rgba(148, 155, 168, 0.38)" : "rgba(98, 107, 124, 0.35)",
      progressColor: accent,
      cursorColor: dark ? "#ffffff" : "#0f172a",
    });
  }, [dark]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    ws.setPlaybackRate(rate);
  }, [rate]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    ws.setVolume(muted ? 0 : volume);
  }, [volume, muted]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || duration <= 0) return;
    try {
      ws.zoom(zoom);
    } catch {
      // ignore before decode
    }
  }, [zoom, duration]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      const ws = wsRef.current;
      if (!ws) return;
      if (ev.code === "Space") {
        ev.preventDefault();
        void ws.playPause();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        ws.skip(-5);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        ws.skip(5);
      } else if (ev.key.toLowerCase() === "m") {
        setMuted((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleToggleAB = () => {
    const ws = wsRef.current;
    if (!ws) return;
    if (loopA === null) {
      setLoopA(ws.getCurrentTime());
    } else if (loopB === null) {
      const now = ws.getCurrentTime();
      if (now > loopA) {
        setLoopB(now);
        ws.setTime(loopA);
      } else {
        setLoopB(loopA);
        setLoopA(now);
        ws.setTime(now);
      }
    } else {
      setLoopA(null);
      setLoopB(null);
    }
  };

  // Sync top toolbar actions
  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className={`ol-btn ${loop ? "active" : ""}`}
          onClick={() => setLoop((v) => !v)}
        >
          <Repeat size={13} />
          {loop ? t("viewers.audio.loopOn") : t("viewers.audio.loopOff")}
        </button>

        <button
          type="button"
          className={`ol-btn ${loopA !== null ? "active" : ""}`}
          onClick={handleToggleAB}
        >
          <Scissors size={13} />
          {loopA === null
            ? t("viewers.audio.abSetA")
            : loopB === null
              ? t("viewers.audio.abSetB")
              : t("viewers.audio.abClear")}
        </button>

        <div className="ol-sep" />

        <label className="ol-slider-label">
          <ZoomIn size={13} />
          <input
            type="range"
            min={0}
            max={200}
            step={10}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            style={{ width: 72 }}
            aria-label={t("viewers.audio.zoom")}
          />
        </label>

        <select
          className="ol-select"
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          aria-label={t("viewers.audio.rate")}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
            <option key={r} value={r}>
              {r.toFixed(2).replace(/\.00$/, ".0")}x
            </option>
          ))}
        </select>
      </div>
    );
    return () => onToolbarChange(null);
  }, [loop, loopA, loopB, zoom, rate, t, onToolbarChange]);

  return (
    <div className={styles.root}>
      <div className={styles.card}>
        <div className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.title}>{file.name}</div>
            <div className={errorText ? styles.errorMeta : styles.meta}>
              {errorText ?? metaText}
            </div>
          </div>
          {loopA !== null && (
            <span className={styles.abTag}>
              A-B: {formatTime(loopA)} {loopB !== null ? `→ ${formatTime(loopB)}` : "→ …"}
            </span>
          )}
        </div>

        <div className={styles.waveBox}>
          <div ref={waveHostRef} />
        </div>

        <div className={styles.controls}>
          <div className="ol-group">
            <button type="button" className="ol-btn" onClick={() => wsRef.current?.skip(-5)}>
              <RotateCcw size={13} />
              -5s
            </button>
            <button
              type="button"
              className="ol-btn primary"
              onClick={() => void wsRef.current?.playPause()}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
              {playing ? t("viewers.audio.pause") : t("viewers.audio.play")}
            </button>
            <button type="button" className="ol-btn" onClick={() => wsRef.current?.skip(5)}>
              +5s
              <RotateCw size={13} />
            </button>
            <span className={styles.timeReadout}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          <div className="ol-group">
            <button
              type="button"
              className="ol-btn"
              onClick={() => setMuted((m) => !m)}
              aria-label="Mute"
            >
              {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                if (v > 0 && muted) setMuted(false);
              }}
              style={{ width: 96 }}
            />
          </div>
        </div>

        <div className={styles.footerHint}>{t("viewers.audio.shortcuts")}</div>
      </div>
    </div>
  );
}
