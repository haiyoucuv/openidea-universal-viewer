import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import lottie from "lottie-web/build/player/lottie_light";
import type { AnimationItem } from "lottie-web";
import { unzipSync } from "fflate";
import { Pause, Play, Repeat } from "lucide-react";
import { formatBytes } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./GraphicsViewer.module.less";

function extractLottieJson(bytes: Uint8Array): Record<string, unknown> {
  // dotLottie (.lottie) is a ZIP archive containing animations/*.json
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes);
    const animKey =
      Object.keys(files).find((k) => k.startsWith("animations/") && k.endsWith(".json")) ??
      Object.keys(files).find((k) => k.endsWith(".json") && !k.endsWith("manifest.json"));
    if (!animKey) throw new Error("No animation JSON found inside .lottie archive");
    return JSON.parse(new TextDecoder().decode(files[animKey])) as Record<string, unknown>;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

export function LottieViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const hostRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<AnimationItem | null>(null);

  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [bg, setBg] = useState<"checker" | "dark" | "light">("checker");
  const [frame, setFrame] = useState(0);
  const [totalFrames, setTotalFrames] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    setErrorMsg(null);

    try {
      const animationData = extractLottieJson(file.bytes);
      const anim = lottie.loadAnimation({
        container: host,
        renderer: "svg",
        loop: true,
        autoplay: true,
        animationData,
      });
      animRef.current = anim;

      const w = Number(animationData.w ?? 0);
      const h = Number(animationData.h ?? 0);
      const fps = Number(animationData.fr ?? 30);
      setTotalFrames(Math.max(1, Math.round(anim.totalFrames)));

      anim.addEventListener("enterFrame", () => {
        setFrame(Math.round(anim.currentFrame));
      });

      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: `Lottie · ${w} × ${h} · ${fps} fps · ${Math.round(anim.totalFrames)} frames`,
      });

      return () => {
        anim.destroy();
        animRef.current = null;
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onStatusChange({
        left: `${file.name} · ${tRef.current("viewers.graphics.parseError")}`,
        right: msg,
      });
    }
  }, [file, onStatusChange]);

  useEffect(() => {
    if (animRef.current) animRef.current.loop = loop;
  }, [loop]);

  useEffect(() => {
    animRef.current?.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className={`ol-btn ${loop ? "active" : ""}`}
          onClick={() => setLoop((v) => !v)}
        >
          <Repeat size={13} />
          {loop ? t("viewers.video.loopOn") : t("viewers.video.loopOff")}
        </button>
        <select
          className="ol-select"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[0.25, 0.5, 1, 1.5, 2].map((s) => (
            <option key={s} value={s}>
              {s}x
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ol-btn"
          onClick={() => setBg((b) => (b === "checker" ? "dark" : b === "dark" ? "light" : "checker"))}
        >
          BG: {bg}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [loop, speed, bg, t, onToolbarChange]);

  if (errorMsg) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.graphics.parseError")}: {errorMsg}
      </div>
    );
  }

  const stageBg = bg === "checker" ? "ol-checker-bg" : bg === "dark" ? styles.darkBg : styles.lightBg;

  return (
    <div className={styles.lottieStage} data-testid="lottie-viewer">
      <div className={`${styles.stage} ${stageBg}`}>
        <div ref={hostRef} className={styles.lottieBox} />
      </div>
      <div className={styles.lottieBar}>
        <button
          type="button"
          className="ol-btn primary"
          onClick={() => {
            const a = animRef.current;
            if (!a) return;
            if (playing) {
              a.pause();
              setPlaying(false);
            } else {
              a.play();
              setPlaying(true);
            }
          }}
        >
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, totalFrames)}
          value={frame}
          onChange={(e) => {
            const f = Number(e.target.value);
            setFrame(f);
            setPlaying(false);
            animRef.current?.goToAndStop(f, true);
          }}
          style={{ flex: 1 }}
        />
        <span className={styles.mono}>
          {frame} / {totalFrames}
        </span>
      </div>
    </div>
  );
}
