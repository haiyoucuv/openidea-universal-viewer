import { lazy } from "react";
import type { ViewerPlugin } from "./types";

/**
 * Central extensible registry for all Universal File Viewer previewers.
 *
 * To add a new file format in the future:
 * 1. Create `src/viewers/<your-format>/index.tsx` exporting a default React component (`ViewerProps`).
 * 2. Register an entry in `VIEWER_PLUGINS` below.
 * 3. Add the corresponding glob patterns in `plugin.toml`.
 */
export const VIEWER_PLUGINS: readonly ViewerPlugin[] = [
  {
    id: "audio",
    category: "audio",
    titleKey: "viewers.audio.title",
    extensions: ["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus", "weba"],
    component: lazy(() => import("@/viewers/audio")),
  },
  {
    id: "video",
    category: "video",
    titleKey: "viewers.video.title",
    extensions: ["mp4", "webm", "mov", "m4v", "ogv", "mkv"],
    streamExtensions: ["mp4", "m4v", "mov"],
    component: lazy(() => import("@/viewers/video")),
  },
  {
    id: "model3d",
    category: "model3d",
    titleKey: "viewers.model3d.title",
    extensions: ["glb", "gltf", "obj", "stl", "fbx", "ply", "dae"],
    component: lazy(() => import("@/viewers/model3d")),
  },
  {
    id: "font",
    category: "font",
    titleKey: "viewers.font.title",
    extensions: ["ttf", "otf", "woff", "woff2"],
    component: lazy(() => import("@/viewers/font")),
  },
  {
    id: "archive",
    category: "archive",
    titleKey: "viewers.archive.title",
    extensions: ["zip", "jar", "war", "ear", "apk", "tar", "gz", "tgz", "oiplugin", "vsix", "nupkg", "whl"],
    component: lazy(() => import("@/viewers/archive")),
  },
  {
    id: "database",
    category: "database",
    titleKey: "viewers.database.title",
    extensions: ["sqlite", "sqlite3", "db", "db3", "s3db"],
    component: lazy(() => import("@/viewers/database")),
  },
  {
    id: "office",
    category: "office",
    titleKey: "viewers.office.title",
    extensions: ["xlsx", "xls", "xlsm", "ods", "docx"],
    component: lazy(() => import("@/viewers/office")),
  },
  {
    id: "graphics",
    category: "graphics",
    titleKey: "viewers.graphics.title",
    extensions: ["psd", "psb", "tga", "exr", "hdr", "svg", "lottie"],
    component: lazy(() => import("@/viewers/graphics")),
  },
  {
    id: "hex",
    category: "hex",
    titleKey: "viewers.hex.title",
    extensions: ["bin", "dat", "wasm", "class", "pyc", "exe", "dll", "so", "dylib", "o", "rom", "elf"],
    component: lazy(() => import("@/viewers/hex")),
  },
];

export function resolveViewer(ext: string): ViewerPlugin | undefined {
  const normalized = ext.toLowerCase();
  return VIEWER_PLUGINS.find((plugin) => plugin.extensions.includes(normalized));
}

export function getHexViewer(): ViewerPlugin {
  return VIEWER_PLUGINS.find((p) => p.id === "hex")!;
}

export function supportsStreaming(ext: string): boolean {
  const normalized = ext.toLowerCase();
  const plugin = resolveViewer(normalized);
  return Boolean(plugin?.streamExtensions?.includes(normalized));
}

export function getAllSupportedExtensions(): string[] {
  return VIEWER_PLUGINS.flatMap((p) => [...p.extensions]);
}
