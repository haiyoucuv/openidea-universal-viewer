import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import WaveSurfer from "wavesurfer.js";
import TimelinePlugin from "wavesurfer.js/dist/plugins/timeline.esm.js";
import SpectrogramPlugin from "wavesurfer.js/dist/plugins/spectrogram.esm.js";
import { parseBuffer } from "music-metadata";
import {
  Activity,
  Download,
  Music,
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
import { saveBytesToDisk } from "@/core/bridge";
import { formatBytes, formatTime, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import { encodeAudioBufferToWav } from "./wavEncode";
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

interface AudioTags {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  codec?: string;
  bitsPerSample?: number;
  lossless?: boolean;
  coverUrl?: string;
}

export default function AudioViewer({ file, dark, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const waveHostRef = useRef<HTMLDivElement>(null);
  const specHostRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const specPluginRef = useRef<SpectrogramPlugin | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [showSpec, setShowSpec] = useState(false);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [tags, setTags] = useState<AudioTags | null>(null);
  const [metaText, setMetaText] = useState(
    () => `${formatBytes(file.bytes.byteLength)} · ${t("viewers.audio.decoding")}`
  );
  const [errorText, setErrorText] = useState<string | null>(null);

  const loopRef = useRef(loop);
  const loopARef = useRef(loopA);
  const loopBRef = useRef(loopB);
  loopRef.current = loop;
  loopARef.current = loopA;
  loopBRef.current = loopB;

  // Parse ID3 / FLAC / Vorbis / MP4 tags + embedded cover art
  useEffect(() => {
    let cancelled = false;
    let coverUrl: string | undefined;

    (async () => {
      try {
        const mime = AUDIO_MIME[file.ext];
        const parsed = await parseBuffer(file.bytes, mime ? { mimeType: mime } : undefined);
        if (cancelled) return;
        const pic = parsed.common.picture?.[0];
        if (pic && pic.data?.byteLength) {
          const blob = new Blob([new Uint8Array(pic.data)], { type: pic.format || "image/jpeg" });
          coverUrl = URL.createObjectURL(blob);
        }
        setTags({
          title: parsed.common.title,
          artist: parsed.common.artist,
          album: parsed.common.album,
          year: parsed.common.year,
          codec: parsed.format.codec,
          bitsPerSample: parsed.format.bitsPerSample,
          lossless: parsed.format.lossless,
          coverUrl,
        });
      } catch {
        // Optional metadata; ignore if container has no tags
      }
    })();

    return () => {
      cancelled = true;
      if (coverUrl) URL.revokeObjectURL(coverUrl);
    };
  }, [file]);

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
      height: 148,
      waveColor: dark ? "rgba(148, 155, 168, 0.38)" : "rgba(98, 107, 124, 0.35)",
      progressColor: accent,
      cursorColor: dark ? "#ffffff" : "#0f172a",
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1.5,
      barRadius: 2,
      normalize: true,
      url,
      plugins: [
        TimelinePlugin.create({
          height: 20,
          style: {
            fontSize: "10px",
            color: dark ? "#94a3b8" : "#64748b",
          },
        }),
      ],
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
      specPluginRef.current = null;
      ws.destroy();
      wsRef.current = null;
      URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, onStatusChange]);

  // Dynamically mount/unmount Spectrogram plugin on toggle
  useEffect(() => {
    const ws = wsRef.current;
    const host = specHostRef.current;
    if (!ws || !host) return;

    if (showSpec && duration > 0) {
      host.innerHTML = "";
      try {
        const plugin = SpectrogramPlugin.create({
          container: host,
          labels: true,
          height: 112,
          fftSamples: 512,
          labelsBackground: dark ? "rgba(15, 23, 42, 0.72)" : "rgba(255, 255, 255, 0.78)",
          labelsColor: dark ? "#e2e8f0" : "#0f172a",
        });
        ws.registerPlugin(plugin);
        specPluginRef.current = plugin;
      } catch {
        // Ignore if audio buffer unavailable
      }
    } else if (specPluginRef.current) {
      try {
        specPluginRef.current.destroy();
      } catch {
        // ignore
      }
      specPluginRef.current = null;
      host.innerHTML = "";
    }

    return () => {
      if (specPluginRef.current) {
        try {
          specPluginRef.current.destroy();
        } catch {
          // ignore
        }
        specPluginRef.current = null;
      }
    };
  }, [showSpec, duration, dark]);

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
    wsRef.current?.setPlaybackRate(rate);
  }, [rate]);

  useEffect(() => {
    wsRef.current?.setVolume(muted ? 0 : volume);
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

  const handleToggleAB = useCallback(() => {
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
  }, [loopA, loopB]);

  const handleExportWav = useCallback(async () => {
    const buf = wsRef.current?.getDecodedData();
    if (!buf) return;
    const start = loopA ?? 0;
    const end = loopB ?? buf.duration;
    const wavBytes = encodeAudioBufferToWav(buf, start, end);
    const suffix = loopA !== null && loopB !== null ? `_${Math.round(start)}s-${Math.round(end)}s` : "";
    await saveBytesToDisk(`${stripExtension(file.name)}${suffix}.wav`, wavBytes, [
      { name: "WAV Audio", extensions: ["wav"] },
    ]);
  }, [file.name, loopA, loopB]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className={`ol-btn ${showSpec ? "active" : ""}`}
          onClick={() => setShowSpec((v) => !v)}
        >
          <Activity size={13} />
          {t("viewers.audio.spectrogram")}
        </button>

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

        <button
          type="button"
          className="ol-btn"
          disabled={duration <= 0}
          onClick={() => void handleExportWav()}
        >
          <Download size={13} />
          {loopA !== null && loopB !== null
            ? t("viewers.audio.exportClip")
            : t("viewers.audio.exportWav")}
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
            style={{ width: 68 }}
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
  }, [showSpec, loop, loopA, loopB, zoom, rate, duration, handleToggleAB, handleExportWav, t, onToolbarChange]);

  const subtitleParts = [tags?.artist, tags?.album, tags?.year ? String(tags.year) : undefined].filter(
    Boolean
  );
  const extraCodec = [
    tags?.codec,
    tags?.bitsPerSample ? `${tags.bitsPerSample}-bit` : undefined,
    tags?.lossless ? "Lossless" : undefined,
  ].filter(Boolean);

  return (
    <div className={styles.root}>
      <div className={styles.card}>
        <div className={styles.header}>
          <div className={styles.identity}>
            {tags?.coverUrl ? (
              <img src={tags.coverUrl} alt="" className={styles.cover} />
            ) : (
              <div className={styles.coverPlaceholder}>
                <Music size={22} />
              </div>
            )}
            <div className={styles.titleBlock}>
              <div className={styles.title}>{tags?.title || file.name}</div>
              {subtitleParts.length > 0 && (
                <div className={styles.subTags}>{subtitleParts.join(" · ")}</div>
              )}
              <div className={errorText ? styles.errorMeta : styles.meta}>
                {errorText ?? [metaText, ...extraCodec].join(" · ")}
              </div>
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
          <div ref={specHostRef} className={showSpec ? styles.specBox : undefined} />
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
