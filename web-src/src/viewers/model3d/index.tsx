import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Axis3d,
  Bone,
  Box,
  Camera,
  Eye,
  EyeOff,
  FolderPlus,
  Grid3x3,
  Layers,
  Pause,
  Play,
  RotateCcw,
  RefreshCw,
  Sun,
} from "lucide-react";
import { dataUrlToBytes, saveBytesToDisk } from "@/core/bridge";
import { formatBytes, formatTime, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import {
  Model3DEngine,
  type AnimationTick,
  type BgMode,
  type LightPreset,
  type ModelStats,
  type RenderMode,
} from "./engine";
import styles from "./Model3DViewer.module.less";

export default function Model3DViewer({
  file,
  dark,
  onToolbarChange,
  onStatusChange,
  onReloadWithCompanions,
}: ViewerProps) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Model3DEngine | null>(null);
  const depsInputRef = useRef<HTMLInputElement>(null);

  const [renderMode, setRenderMode] = useState<RenderMode>("pbr");
  const [lightPreset, setLightPreset] = useState<LightPreset>("studio");
  const [grid, setGrid] = useState(true);
  const [axes, setAxes] = useState(false);
  const [bounds, setBounds] = useState(false);
  const [skeleton, setSkeleton] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"nodes" | "morphs">("nodes");
  const [hiddenNodes, setHiddenNodes] = useState<Record<string, boolean>>({});
  const [morphValues, setMorphValues] = useState<Record<string, number>>({});
  const [autoRotate, setAutoRotate] = useState(false);
  const [bgMode, setBgMode] = useState<BgMode>(dark ? "dark" : "light");
  const [exposure, setExposure] = useState(1.05);

  const [stats, setStats] = useState<ModelStats | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingRefs, setMissingRefs] = useState<string[]>([]);

  const [animIndex, setAnimIndex] = useState(0);
  const [animPlaying, setAnimPlaying] = useState(true);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [animTick, setAnimTick] = useState<AnimationTick>({ current: 0, duration: 0 });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;

    const engine = new Model3DEngine(host, bgMode, (tick) => {
      if (!cancelled) setAnimTick(tick);
    });
    engineRef.current = engine;

    setStats(null);
    setErrorMsg(null);
    setMissingRefs([]);

    engine
      .load(file.ext, file.bytes, file.companions, renderMode)
      .then((outcome) => {
        if (cancelled) return;
        setStats(outcome.stats);
        setMissingRefs(outcome.missingExternalRefs);
        setAnimIndex(0);
        setAnimPlaying(true);
        onStatusChange({
          left: `${file.name} · ${formatBytes(file.bytes.byteLength)}`,
          right: `${outcome.stats.triangles.toLocaleString()} tris · ${outcome.stats.meshes} meshes · ${outcome.stats.animations.length} anims`,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onStatusChange({
          left: `${file.name} · ${t("viewers.model3d.parseError")}`,
          right: msg,
        });
      });

    return () => {
      cancelled = true;
      engine.dispose();
      engineRef.current = null;
    };
    // Intentionally recreate engine only when file payload changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  useEffect(() => engineRef.current?.setRenderMode(renderMode), [renderMode]);
  useEffect(() => engineRef.current?.setLightPreset(lightPreset), [lightPreset]);
  useEffect(() => engineRef.current?.setGridVisible(grid), [grid]);
  useEffect(() => engineRef.current?.setAxesVisible(axes), [axes]);
  useEffect(() => engineRef.current?.setBoundsVisible(bounds), [bounds]);
  useEffect(() => engineRef.current?.setSkeletonVisible(skeleton), [skeleton]);
  useEffect(() => engineRef.current?.setAutoRotate(autoRotate), [autoRotate]);
  useEffect(() => engineRef.current?.setBackground(bgMode), [bgMode]);
  useEffect(() => engineRef.current?.setExposure(exposure), [exposure]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      if (ev.key.toLowerCase() === "r") {
        engineRef.current?.fitCamera("iso");
      } else if (ev.code === "Space" && stats && stats.animations.length > 0) {
        ev.preventDefault();
        setAnimPlaying((p) => {
          const next = !p;
          engineRef.current?.setAnimationPlaying(next);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stats]);

  const handleSnapshot = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const bytes = await dataUrlToBytes(engine.capturePngDataUrl());
    await saveBytesToDisk(`${stripExtension(file.name)}_3d.png`, bytes, [
      { name: "PNG Image", extensions: ["png"] },
    ]);
  }, [file.name]);

  const cycleBg = useCallback(() => {
    setBgMode((prev) => (prev === "dark" ? "light" : prev === "light" ? "checker" : "dark"));
  }, []);

  useEffect(() => {
    const bgLabel =
      bgMode === "dark"
        ? t("viewers.model3d.bgDark")
        : bgMode === "light"
          ? t("viewers.model3d.bgLight")
          : t("viewers.model3d.bgChecker");

    onToolbarChange(
      <div className="ol-group">
        <select
          className="ol-select"
          value={renderMode}
          onChange={(e) => setRenderMode(e.target.value as RenderMode)}
        >
          <option value="pbr">{t("viewers.model3d.modePbr")}</option>
          <option value="overlay">{t("viewers.model3d.modeOverlay")}</option>
          <option value="wireframe">{t("viewers.model3d.modeWireframe")}</option>
          <option value="clay">{t("viewers.model3d.modeClay")}</option>
          <option value="uv">{t("viewers.model3d.modeUv")}</option>
          <option value="normal">{t("viewers.model3d.modeNormal")}</option>
        </select>

        <select
          className="ol-select"
          value={lightPreset}
          onChange={(e) => setLightPreset(e.target.value as LightPreset)}
        >
          <option value="studio">{t("viewers.model3d.lightStudio")}</option>
          <option value="dramatic">{t("viewers.model3d.lightDramatic")}</option>
          <option value="sunset">{t("viewers.model3d.lightSunset")}</option>
        </select>

        <button
          type="button"
          className={`ol-btn ${grid ? "active" : ""}`}
          onClick={() => setGrid((v) => !v)}
        >
          <Grid3x3 size={13} />
          {t("viewers.model3d.grid")}
        </button>

        <button
          type="button"
          className={`ol-btn ${axes ? "active" : ""}`}
          onClick={() => setAxes((v) => !v)}
        >
          <Axis3d size={13} />
          {t("viewers.model3d.axes")}
        </button>

        <button
          type="button"
          className={`ol-btn ${bounds ? "active" : ""}`}
          onClick={() => setBounds((v) => !v)}
        >
          <Box size={13} />
          {t("viewers.model3d.bounds")}
        </button>

        {stats?.hasSkeleton && (
          <button
            type="button"
            className={`ol-btn ${skeleton ? "active" : ""}`}
            onClick={() => setSkeleton((v) => !v)}
          >
            <Bone size={13} />
            {t("viewers.model3d.skeleton")}
          </button>
        )}

        <button
          type="button"
          className={`ol-btn ${showDrawer ? "active" : ""}`}
          onClick={() => setShowDrawer((v) => !v)}
        >
          <Layers size={13} />
          {t("viewers.model3d.hierarchy")}
        </button>

        <button
          type="button"
          className={`ol-btn ${autoRotate ? "active" : ""}`}
          onClick={() => setAutoRotate((v) => !v)}
        >
          <RefreshCw size={13} />
          {t("viewers.model3d.autoRotate")}
        </button>

        <button type="button" className="ol-btn" onClick={cycleBg}>
          {bgLabel}
        </button>

        <div className="ol-sep" />

        <button type="button" className="ol-btn" onClick={() => engineRef.current?.fitCamera("front")}>
          {t("viewers.model3d.viewFront")}
        </button>
        <button type="button" className="ol-btn" onClick={() => engineRef.current?.fitCamera("right")}>
          {t("viewers.model3d.viewRight")}
        </button>
        <button type="button" className="ol-btn" onClick={() => engineRef.current?.fitCamera("top")}>
          {t("viewers.model3d.viewTop")}
        </button>
        <button type="button" className="ol-btn" onClick={() => engineRef.current?.fitCamera("iso")}>
          <RotateCcw size={13} />
          {t("viewers.model3d.resetView")}
        </button>

        <div className="ol-sep" />

        <label className="ol-slider-label">
          <Sun size={13} />
          <input
            type="range"
            min={0.3}
            max={2.5}
            step={0.05}
            value={exposure}
            onChange={(e) => setExposure(Number(e.target.value))}
            style={{ width: 64 }}
            aria-label={t("viewers.model3d.exposure")}
          />
        </label>

        <button type="button" className="ol-btn primary" onClick={() => void handleSnapshot()}>
          <Camera size={13} />
          {t("viewers.model3d.snapshot")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [
    renderMode,
    lightPreset,
    grid,
    axes,
    bounds,
    skeleton,
    showDrawer,
    stats?.hasSkeleton,
    autoRotate,
    bgMode,
    exposure,
    cycleBg,
    handleSnapshot,
    t,
    onToolbarChange,
  ]);

  const showDepsBanner = missingRefs.length > 0 || (errorMsg !== null && file.ext === "gltf");

  return (
    <div className={styles.root}>
      <div
        ref={hostRef}
        className={`${styles.canvasHost} ${bgMode === "checker" ? "ol-checker-bg" : ""}`}
      />

      {showDepsBanner && (
        <div className={styles.banner}>
          <span>
            {missingRefs.length > 0
              ? t("viewers.model3d.missingDeps", {
                  files: missingRefs.slice(0, 2).join(", ") + (missingRefs.length > 2 ? "…" : ""),
                })
              : t("viewers.model3d.missingDepsFallback")}
          </span>
          <button type="button" className="ol-btn" onClick={() => depsInputRef.current?.click()}>
            <FolderPlus size={13} />
            {t("viewers.model3d.pickDeps")}
          </button>
          <input
            ref={depsInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (!e.target.files || e.target.files.length === 0) return;
              const next = new Map<string, Blob>(file.companions);
              for (const f of Array.from(e.target.files)) next.set(f.name, f);
              onReloadWithCompanions(next);
            }}
          />
        </div>
      )}

      <div className={styles.hint}>{t("viewers.model3d.hint")}</div>

      {showDrawer && stats && (
        <aside className={styles.drawer} data-testid="model3d-hierarchy">
          <div className={styles.drawerTabs}>
            <button
              type="button"
              className={`ol-btn ${drawerTab === "nodes" ? "active" : ""}`}
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => setDrawerTab("nodes")}
            >
              {t("viewers.model3d.hierarchy")} ({stats.nodes.length})
            </button>
            {stats.morphTargets.length > 0 && (
              <button
                type="button"
                className={`ol-btn ${drawerTab === "morphs" ? "active" : ""}`}
                style={{ flex: 1, justifyContent: "center" }}
                onClick={() => setDrawerTab("morphs")}
              >
                {t("viewers.model3d.morphs")} ({stats.morphTargets.length})
              </button>
            )}
          </div>
          <div className={styles.drawerBody}>
            {drawerTab === "nodes"
              ? stats.nodes.map((node) => {
                  const isHidden = Boolean(hiddenNodes[node.uuid]);
                  return (
                    <div
                      key={node.uuid}
                      className={`${styles.nodeRow} ${isHidden ? styles.nodeHidden : ""}`}
                      style={{ paddingLeft: 6 + Math.min(node.depth, 6) * 12 }}
                      onClick={() => engineRef.current?.focusNode(node.uuid)}
                    >
                      <button
                        type="button"
                        className={styles.eyeBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          const nextHidden = !isHidden;
                          setHiddenNodes((prev) => ({ ...prev, [node.uuid]: nextHidden }));
                          engineRef.current?.setNodeVisible(node.uuid, !nextHidden);
                        }}
                        aria-label="Toggle visibility"
                      >
                        {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                      </button>
                      <span className={styles.nodeName} title={`${node.name} (${node.type})`}>
                        {node.name}
                      </span>
                      {node.triangles > 0 && (
                        <span className={styles.nodeMeta}>{node.triangles.toLocaleString()}</span>
                      )}
                    </div>
                  );
                })
              : stats.morphTargets.map((m) => {
                  const key = `${m.meshUuid}:${m.index}`;
                  const val = morphValues[key] ?? m.value;
                  return (
                    <div key={key} className={styles.morphItem}>
                      <div className={styles.morphHead}>
                        <span>{m.name}</span>
                        <span>{Math.round(val * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={val}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setMorphValues((prev) => ({ ...prev, [key]: next }));
                          engineRef.current?.setMorphTargetValue(m.meshUuid, m.index, next);
                        }}
                      />
                    </div>
                  );
                })}
          </div>
        </aside>
      )}

      <div className={styles.stats} data-testid="model3d-stats">
        {errorMsg ? (
          <span className={styles.errorText}>
            {t("viewers.model3d.parseError")}: {errorMsg}
          </span>
        ) : stats ? (
          <>
            <div>
              {t("viewers.model3d.statsMeshes", {
                meshes: stats.meshes.toLocaleString(),
                materials: stats.materials,
              })}
            </div>
            <div>
              {t("viewers.model3d.statsGeo", {
                verts: stats.vertices.toLocaleString(),
                tris: stats.triangles.toLocaleString(),
              })}
            </div>
            <div>
              {t("viewers.model3d.statsSize", {
                size: `${stats.size[0].toFixed(2)} × ${stats.size[1].toFixed(2)} × ${stats.size[2].toFixed(2)}`,
              })}
            </div>
            <div>
              {stats.animations.length > 0
                ? t("viewers.model3d.statsAnims", { count: stats.animations.length })
                : t("viewers.model3d.statsNoAnims")}
            </div>
          </>
        ) : (
          <span>{t("viewers.model3d.parsing")}</span>
        )}
      </div>

      {stats && stats.animations.length > 0 && (
        <div className={styles.animPanel}>
          <div className={styles.animRow}>
            <button
              type="button"
              className="ol-btn primary"
              onClick={() => {
                const next = !animPlaying;
                setAnimPlaying(next);
                engineRef.current?.setAnimationPlaying(next);
              }}
            >
              {animPlaying ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <select
              className="ol-select"
              style={{ flex: 1, minWidth: 0 }}
              value={animIndex}
              onChange={(e) => {
                const idx = Number(e.target.value);
                setAnimIndex(idx);
                setAnimPlaying(true);
                engineRef.current?.playAnimation(idx);
              }}
            >
              {stats.animations.map((name, idx) => (
                <option key={idx} value={idx}>
                  {name || t("viewers.model3d.animDefault", { index: idx + 1 })}
                </option>
              ))}
            </select>
            <select
              className="ol-select"
              style={{ width: 66 }}
              value={animSpeed}
              onChange={(e) => {
                const sp = Number(e.target.value);
                setAnimSpeed(sp);
                engineRef.current?.setAnimationSpeed(sp);
              }}
            >
              {[0.25, 0.5, 1, 1.5, 2].map((sp) => (
                <option key={sp} value={sp}>
                  {sp}x
                </option>
              ))}
            </select>
          </div>
          <div className={styles.animRow}>
            <input
              type="range"
              min={0}
              max={1000}
              value={animTick.duration > 0 ? Math.round((animTick.current / animTick.duration) * 1000) : 0}
              onMouseDown={() => engineRef.current?.setAnimationSeeking(true)}
              onMouseUp={() => engineRef.current?.setAnimationSeeking(false)}
              onChange={(e) => engineRef.current?.seekAnimation(Number(e.target.value) / 1000)}
              style={{ flex: 1 }}
            />
            <span className={styles.animTime}>
              {formatTime(animTick.current)} / {formatTime(animTick.duration)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
