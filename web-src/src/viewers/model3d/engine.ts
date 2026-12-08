import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";

export type RenderMode = "pbr" | "overlay" | "wireframe" | "normal";
export type BgMode = "dark" | "light" | "checker";
export type CameraPreset = "iso" | "front" | "right" | "top";

export interface ModelStats {
  meshes: number;
  materials: number;
  vertices: number;
  triangles: number;
  size: [number, number, number];
  animations: string[];
}

export interface AnimationTick {
  current: number;
  duration: number;
}

export interface LoadOutcome {
  stats: ModelStats;
  missingExternalRefs: string[];
}

export class Model3DEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envTex: THREE.Texture;
  private readonly grid: THREE.GridHelper;
  private readonly axes: THREE.AxesHelper;
  private readonly modelGroup = new THREE.Group();
  private readonly ro: ResizeObserver;
  private readonly clock = new THREE.Clock();

  private readonly originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly wireOverlays: THREE.LineSegments[] = [];
  private readonly normalMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  private readonly wireMat = new THREE.MeshBasicMaterial({ color: 0x60a5fa, wireframe: true });
  private readonly blobUrls: string[] = [];

  private modelCenter = new THREE.Vector3();
  private modelRadius = 2;
  private mixer: THREE.AnimationMixer | null = null;
  private clips: THREE.AnimationClip[] = [];
  private activeAction: THREE.AnimationAction | null = null;
  private animPlaying = true;
  private animSpeed = 1;
  private animSeeking = false;
  private rafId = 0;
  private disposed = false;
  private onAnimTick?: (tick: AnimationTick) => void;

  constructor(host: HTMLElement, initialBg: BgMode, onAnimTick?: (tick: AnimationTick) => void) {
    this.onAnimTick = onAnimTick;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.setBackground(initialBg);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTex;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.7));

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(5, 8, 6);
    key.castShadow = true;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.6);
    rim.position.set(-6, 4, -5);
    this.scene.add(rim);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000);
    this.camera.position.set(3, 2, 3);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.autoRotateSpeed = 2.0;

    this.grid = new THREE.GridHelper(10, 20, 0x4b5563, 0x2c3240);
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(2);
    this.axes.visible = false;
    this.scene.add(this.axes);

    this.scene.add(this.modelGroup);

    const syncSize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    };
    this.ro = new ResizeObserver(syncSize);
    this.ro.observe(host);
    syncSize();

    this.loop();
  }

  private loop = () => {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);
    if (this.mixer && this.activeAction) {
      if (this.animPlaying && !this.animSeeking) {
        this.mixer.update(dt);
      }
      const dur = this.activeAction.getClip().duration;
      if (dur > 0) {
        this.onAnimTick?.({
          current: this.activeAction.time % dur,
          duration: dur,
        });
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame(this.loop);
  };

  setBackground(mode: BgMode) {
    if (mode === "dark") this.scene.background = new THREE.Color(0x16181f);
    else if (mode === "light") this.scene.background = new THREE.Color(0xebedf2);
    else this.scene.background = null;
  }

  setGridVisible(v: boolean) {
    this.grid.visible = v;
  }

  setAxesVisible(v: boolean) {
    this.axes.visible = v;
  }

  setAutoRotate(v: boolean) {
    this.controls.autoRotate = v;
  }

  setExposure(v: number) {
    this.renderer.toneMappingExposure = v;
  }

  setRenderMode(mode: RenderMode) {
    for (const seg of this.wireOverlays) seg.visible = mode === "overlay";
    for (const [mesh, orig] of this.originalMaterials.entries()) {
      if (mode === "pbr" || mode === "overlay") mesh.material = orig;
      else if (mode === "wireframe") mesh.material = this.wireMat;
      else mesh.material = this.normalMat;
    }
  }

  fitCamera(preset: CameraPreset = "iso") {
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = Math.max(0.5, (this.modelRadius / Math.sin(fov / 2)) * 1.15);
    this.camera.near = Math.max(0.001, dist / 500);
    this.camera.far = Math.max(100, dist * 50);
    this.camera.updateProjectionMatrix();

    const c = this.modelCenter;
    if (preset === "front") this.camera.position.set(c.x, c.y, c.z + dist);
    else if (preset === "right") this.camera.position.set(c.x + dist, c.y, c.z);
    else if (preset === "top") this.camera.position.set(c.x, c.y + dist, c.z + 0.001);
    else this.camera.position.set(c.x + dist * 0.65, c.y + dist * 0.48, c.z + dist * 0.72);

    this.controls.target.copy(c);
    this.controls.update();
  }

  playAnimation(index: number) {
    if (!this.mixer || !this.clips[index]) return;
    this.mixer.stopAllAction();
    this.activeAction = this.mixer.clipAction(this.clips[index]);
    this.activeAction.reset();
    this.activeAction.setEffectiveTimeScale(this.animSpeed);
    this.activeAction.play();
    this.animPlaying = true;
  }

  setAnimationPlaying(playing: boolean) {
    this.animPlaying = playing;
    if (this.activeAction) this.activeAction.paused = !playing;
  }

  setAnimationSpeed(speed: number) {
    this.animSpeed = speed;
    if (this.activeAction) this.activeAction.setEffectiveTimeScale(speed);
  }

  setAnimationSeeking(seeking: boolean) {
    this.animSeeking = seeking;
  }

  seekAnimation(ratio: number) {
    if (!this.activeAction || !this.mixer) return;
    const dur = this.activeAction.getClip().duration;
    this.activeAction.time = Math.max(0, Math.min(dur, ratio * dur));
    this.mixer.update(0);
  }

  capturePngDataUrl(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  private clearModel() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.activeAction = null;
    this.clips = [];
    this.originalMaterials.clear();
    this.wireOverlays.length = 0;
    while (this.modelGroup.children.length > 0) {
      this.modelGroup.remove(this.modelGroup.children[0]);
    }
  }

  async load(
    ext: string,
    bytes: Uint8Array,
    companions?: Map<string, Blob>,
    renderMode: RenderMode = "pbr"
  ): Promise<LoadOutcome> {
    const manager = new THREE.LoadingManager();
    const lookup = new Map<string, string>();
    if (companions) {
      for (const [key, blob] of companions.entries()) {
        const u = URL.createObjectURL(blob);
        this.blobUrls.push(u);
        lookup.set(key.toLowerCase(), u);
        lookup.set(key.split(/[\\/]/).pop()!.toLowerCase(), u);
      }
    }
    manager.setURLModifier((reqUrl) => {
      if (reqUrl.startsWith("blob:") || reqUrl.startsWith("data:")) return reqUrl;
      const clean = decodeURIComponent(reqUrl.split("?")[0]).replace(/^\.?\//, "").toLowerCase();
      const base = clean.split("/").pop() ?? clean;
      return lookup.get(clean) ?? lookup.get(base) ?? reqUrl;
    });

    const missingExternalRefs: string[] = [];
    if (ext === "gltf") {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
          buffers?: Array<{ uri?: string }>;
          images?: Array<{ uri?: string }>;
        };
        for (const item of [...(parsed.buffers ?? []), ...(parsed.images ?? [])]) {
          if (typeof item.uri === "string" && !item.uri.startsWith("data:")) {
            const base = item.uri.split("/").pop()!.toLowerCase();
            if (!lookup.has(base)) missingExternalRefs.push(item.uri);
          }
        }
      } catch {
        // Ignore JSON pre-check
      }
    }

    let object: THREE.Object3D;
    let animations: THREE.AnimationClip[] = [];

    if (ext === "glb" || ext === "gltf") {
      const draco = new DRACOLoader(manager);
      draco.setDecoderPath("./draco/");
      const loader = new GLTFLoader(manager);
      loader.setDRACOLoader(draco);
      const gltf = await new Promise<GLTF>((resolve, reject) =>
        loader.parse(bytes.slice().buffer, "", resolve, reject)
      );
      draco.dispose();
      object = gltf.scene;
      animations = gltf.animations ?? [];
    } else if (ext === "obj") {
      const loader = new OBJLoader(manager);
      object = loader.parse(new TextDecoder().decode(bytes));
      object.traverse((c) => {
        if ((c as THREE.Mesh).isMesh && !(c as THREE.Mesh).material) {
          (c as THREE.Mesh).material = new THREE.MeshStandardMaterial({
            color: 0xcbd5e1,
            roughness: 0.55,
            metalness: 0.1,
          });
        }
      });
    } else if (ext === "stl") {
      const geom = new STLLoader(manager).parse(bytes.slice().buffer);
      object = new THREE.Mesh(
        geom,
        new THREE.MeshStandardMaterial({
          color: 0x94a3b8,
          roughness: 0.45,
          metalness: 0.25,
          side: THREE.DoubleSide,
        })
      );
    } else if (ext === "ply") {
      const geom = new PLYLoader(manager).parse(bytes.slice().buffer);
      const hasColors = Boolean(geom.attributes.color);
      if (geom.index || (geom.attributes.position && geom.attributes.normal)) {
        object = new THREE.Mesh(
          geom,
          new THREE.MeshStandardMaterial({
            color: hasColors ? 0xffffff : 0x94a3b8,
            vertexColors: hasColors,
            roughness: 0.5,
            metalness: 0.15,
            side: THREE.DoubleSide,
          })
        );
      } else {
        object = new THREE.Points(
          geom,
          new THREE.PointsMaterial({ size: 0.03, vertexColors: hasColors, color: 0x60a5fa })
        );
      }
    } else if (ext === "fbx") {
      const fbx = new FBXLoader(manager).parse(bytes.slice().buffer, "");
      object = fbx;
      animations = fbx.animations ?? [];
    } else if (ext === "dae") {
      const dae = new ColladaLoader(manager).parse(new TextDecoder().decode(bytes), "");
      object = dae.scene;
      animations = dae.scene.animations ?? [];
    } else {
      throw new Error(`Unsupported 3D format: .${ext}`);
    }

    this.clearModel();

    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    const rawSize = new THREE.Vector3();
    box.getSize(rawSize);
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.0001);
    object.scale.multiplyScalar(4.0 / maxDim);

    object.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(object);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);
    object.position.x -= scaledCenter.x;
    object.position.z -= scaledCenter.z;
    object.position.y -= scaledBox.min.y;

    this.modelGroup.add(object);

    let vertices = 0;
    let triangles = 0;
    let meshes = 0;
    const matSet = new Set<THREE.Material>();

    object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        meshes++;
        const geom = mesh.geometry;
        if (geom) {
          const pos = geom.attributes.position;
          if (pos) vertices += pos.count;
          if (geom.index) triangles += Math.floor(geom.index.count / 3);
          else if (pos) triangles += Math.floor(pos.count / 3);
          if (!geom.attributes.normal) geom.computeVertexNormals();
        }
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => matSet.add(m));
        else if (mesh.material) matSet.add(mesh.material);
        this.originalMaterials.set(mesh, mesh.material);

        if (geom && triangles < 500_000) {
          const wire = new THREE.LineSegments(
            new THREE.WireframeGeometry(geom),
            new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35 })
          );
          wire.visible = false;
          mesh.add(wire);
          this.wireOverlays.push(wire);
        }
      }
    });

    const finalBox = new THREE.Box3().setFromObject(this.modelGroup);
    const sphere = new THREE.Sphere();
    finalBox.getBoundingSphere(sphere);
    this.modelCenter.copy(sphere.center);
    this.modelRadius = Math.max(0.5, sphere.radius);

    this.fitCamera("iso");
    this.setRenderMode(renderMode);

    if (animations.length > 0) {
      this.clips = animations;
      this.mixer = new THREE.AnimationMixer(object);
      this.playAnimation(0);
    }

    return {
      stats: {
        meshes,
        materials: matSet.size,
        vertices,
        triangles,
        size: [rawSize.x, rawSize.y, rawSize.z],
        animations: animations.map((c, i) => c.name || `Clip #${i + 1}`),
      },
      missingExternalRefs,
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.ro.disconnect();
    this.controls.dispose();
    this.clearModel();
    this.normalMat.dispose();
    this.wireMat.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    for (const u of this.blobUrls) URL.revokeObjectURL(u);
  }
}
