# Universal File Viewer for OpenIDEA

> **OpenIDEA 全离线万能文件预览器** — Audio, streaming Video, interactive 3D Models, Fonts, Archives/JARs, SQLite databases, Excel/Word Office docs, PSD/HDR/EXR/TGA/SVG/Lottie graphics, and Binary Hex inspection right inside OpenIDEA tabs — 100% offline.

[English](#features) | [简体中文](#功能特性)

---

## Features

Built with **React 19 + Less + TypeScript + Vite** and code-split lazily per format so opening any file stays fast and lightweight:

| Category | Formats | Powered By | Highlights |
| :--- | :--- | :--- | :--- |
| **Audio** | `.mp3` `.wav` `.ogg` `.oga` `.flac` `.m4a` `.aac` `.opus` `.weba` | `wavesurfer.js` + `music-metadata` | Interactive waveform + timeline, frequency **Spectrogram**, ID3/FLAC tags & album art cover, 0.5x–2x speed, A-B loop, **A-B clip WAV export**, keyboard shortcuts |
| **Video** | `.mp4` `.m4v` `.mov` `.webm` `.ogv` `.mkv` | `plyr` + `mp4box` (MSE) | **On-demand MP4/MOV streaming** via `document.readRange()` (instant open & seek on huge files), **Media Info HUD** (codec/FPS/bitrate), **SRT/VTT subtitles**, **3×3 storyboard contact sheet**, frame step, mirror, PNG snapshot |
| **3D Models** | `.glb` `.gltf` `.obj` `.stl` `.fbx` `.ply` `.dae` | `three` + offline Draco WASM | PBR / Wireframe / **Clay** / **UV Checker** / Normals, **Scene Hierarchy tree** (toggle/focus parts), **3 lighting presets**, **Bounds & Skeleton helpers**, skeletal animations & **Morph Target sliders**, PNG screenshot |
| **Fonts** | `.ttf` `.otf` `.woff` `.woff2` | `opentype.js` + `FontFace` | 12px–72px waterfall, **OpenType feature toggles** (`liga`/`tnum`/`smcp`/`zero`/`ss01`), **Variable Font (`fvar`) axis sliders**, paginated **Glyph Grid Inspector** with SVG vector outline & Bezier control points |
| **Archives & JARs** | `.zip` `.jar` `.war` `.ear` `.apk` `.tar` `.gz` `.tgz` `.oiplugin` `.vsix` `.nupkg` `.whl` | `fflate` + TAR parser + Rust WASM | Tree explorer with inline multi-format preview, instant path search, single-file extraction, and **Project View right-click "Compress to ZIP"** (packs selected files/folders into a sibling UTF-8 `.zip`) |
| **SQLite DB** | `.sqlite` `.sqlite3` `.db` `.db3` `.s3db` | `sql.js` (offline WASM) | Table & view list with row counts, paginated data grid, DDL schema inspector, interactive **SQL query runner** (`Ctrl+Enter`), CSV/JSON export |
| **Office Docs** | `.xlsx` `.xls` `.xlsm` `.ods` `.docx` | `xlsx` (SheetJS) + `docx-preview` | Multi-sheet spreadsheet viewer with cell search, pagination & CSV export; faithful Word `.docx` layout viewer with zoom |
| **Graphics & Anim** | `.psd` `.psb` `.tga` `.exr` `.hdr` `.svg` `.lottie` | `ag-psd` + `three` + `lottie-web` (`lottie_light`) | **PSD layer visibility toggles & per-layer PNG export**; HDR/EXR/TGA **RGBA channel isolation & exposure**; SVG zoom & 1x/2x/4x PNG export; Lottie frame scrubber |
| **Hex Inspector** | `.bin` `.dat` `.wasm` `.class` `.pyc` `.exe` `.dll` `.so` `.dylib` `.o` `.rom` `.elf` (plus fallback) | Virtualized Hex engine | Smooth 60 FPS virtualized Hex + ASCII grid, HEX/ASCII pattern search, offset jump, live **Data Inspector** (`Int8–64`, `Float32/64`, `UTF-8`, LE/BE toggle) |
| **i18n & Theme** | `zh-CN` · `en-US` · `ja-JP` | `i18next` + `react-i18next` | Auto-detects user locale via `navigator.languages`, live switcher with persistence, OpenIDEA dark/light theme sync |

---

## 功能特性

- **100% 离线安全 & 最小权限**：所有图标与 WASM 解码器（Draco、SQLite）全部离线内置，零外网请求；文件预览本身仅需低风险 `project.read`，高风险的 `process:tar`（Windows/macOS）与 `process:python3`（Linux 后备）均声明为**可选权限**，按需勾选即可使用文件栏右键「打包为 ZIP」。
- **文件栏一键打包 ZIP**：在项目树右键选中单个文件、文件夹或跨目录多选，点击「打包为 ZIP」即可在同级目录生成支持中文 UTF-8 文件名的 `.zip`（重名自动递增 `xxx (1).zip` 防覆盖，完成后自动高亮选中）。
- **MP4/MOV 真·流式秒开**：在 OpenIDEA `readRange` 单次 1 MiB 限制下仅按需读取 `moov` 与当前播放片段，拖动进度条秒跳；其余大文件采用 6 路并发分片提速。
- **自动识别多语言**：根据用户系统/IDE 语言自动切换中文 / English / 日本語，支持顶部随时切换。
- **高可扩展架构**：集中式注册表（`web-src/src/core/registry.ts`）+ `React.lazy` 懒加载，扩展新格式只需 3 步。

---

## Installation / 安装方式

1. Search **Universal File Viewer** in OpenIDEA **Settings → Plugins → Available** (once merged into `l0ng-ai/openidea-plugins`), OR download `haiyoucuv.universal-viewer-*.oiplugin` from [GitHub Releases](https://github.com/haiyoucuv/openidea-universal-viewer/releases).
2. For manual install: **Settings → Plugins → ⚙ → Install Plugin from Package File…**.

---

## Development / 本地开发

```bash
cd web-src
bun install
bun run dev   # Local browser dev server (supports drag-and-drop testing)
bun run pack  # Typecheck + build ../web + unsigned local .oiplugin
```

## License

[MIT](./LICENSE) © 2026 haiyoucuv
