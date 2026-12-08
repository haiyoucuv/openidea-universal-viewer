# Universal File Viewer for OpenIDEA

> **OpenIDEA 全离线万能文件预览器** — Audio waveforms, streaming Video playback, interactive 3D Models, and Font inspection right inside OpenIDEA tabs, with zero external network requests.

[English](#features) | [简体中文](#功能特性)

---

## Features

Built with **React 19 + Less + TypeScript + Vite** and powered by popular open-source libraries, **Universal File Viewer** (`haiyoucuv.universal-viewer`) runs 100% offline inside OpenIDEA's sandboxed WebView without requesting sensitive host permissions:

| Category | Formats | Powered By | Highlights |
| :--- | :--- | :--- | :--- |
| **Audio** | `.mp3` `.wav` `.ogg` `.oga` `.flac` `.m4a` `.aac` `.opus` `.weba` | `wavesurfer.js` | Interactive waveform zoom, 0.5x–2x speed, loop, A-B loop, sample rate/bitrate/channel readout, keyboard shortcuts (`Space` / `←` / `→` / `M`) |
| **Video** | `.mp4` `.m4v` `.mov` `.webm` `.ogv` `.mkv` | `plyr` + `mp4box` (MSE) | **On-demand MP4/MOV streaming** via `document.readRange()` (opens large videos instantly without loading the whole file, instant seek), frame-by-frame step (`,` / `.`), 1:1 / fit toggle, horizontal mirror, checkerboard BG, PNG frame snapshot |
| **3D Models** | `.glb` `.gltf` `.obj` `.stl` `.fbx` `.ply` `.dae` | `three` + offline Draco WASM | PBR `RoomEnvironment`, PBR / Overlay / Wireframe / Normal modes, skeletal animation player, camera presets, exposure slider, PNG screenshot, companion `.bin`/texture drop for split `.gltf` |
| **Fonts** | `.ttf` `.otf` `.woff` `.woff2` | `opentype.js` + `FontFace` | Family / style / glyph count / version inspection, 12px–72px waterfall, live custom text preview |
| **i18n & Theme** | `zh-CN` · `en-US` · `ja-JP` | `i18next` + `react-i18next` | Auto-detects user locale via `navigator.languages`, live language switcher, automatic OpenIDEA dark/light theme sync |

---

## 功能特性

- **100% 离线安全**：纯声明式 WebView 自定义编辑器插件，无需申请磁盘/命令等高危权限，所有依赖（含 Plyr 图标与 Draco WASM 解码器）均离线打包。
- **MP4/MOV 真·流式秒开**：基于 `mp4box` + `MediaSource (MSE)`，在 OpenIDEA `readRange` 单次 1 MiB 限制下仅读取 `moov` 与当前播放点附近分片即可立刻出画面，拖动进度条按需跳转；其余格式采用 6 路并发分片加载提速。
- **自动识别语言环境**：启动时自动匹配系统/WebView 语言（简体中文 / English / 日本語），并支持顶部一键切换与本地记忆。
- **高可扩展架构**：采用集中式注册中心（`web-src/src/core/registry.ts`）+ `React.lazy` 按格式懒加载，后续扩展新格式只需 3 步。

---

## Installation / 安装方式

1. Download the latest `haiyoucuv.universal-viewer-*.oiplugin` from [GitHub Releases](https://github.com/haiyoucuv/openidea-universal-viewer/releases) (or install directly from OpenIDEA Marketplace once listed).
2. In **OpenIDEA**, open **Settings → Plugins → ⚙ → Install Plugin from Package File…** and select the `.oiplugin` file.

---

## Development / 本地开发

```bash
cd web-src
bun install

# Start local dev server (supports dragging local files directly into browser)
bun run dev

# Typecheck + build ../web + pack local unsigned .oiplugin into ../dist/
bun run pack
```

### Adding a New File Format / 扩展新格式只需 3 步

1. Create `web-src/src/viewers/<format>/index.tsx` implementing `ViewerProps` (and its `.module.less`).
2. Register the new viewer in `web-src/src/core/registry.ts` (`VIEWER_PLUGINS`).
3. Add a matching `[[contributes.customEditors]]` entry in `plugin.toml`.

---

## Official Signing & Publishing to OpenIDEA Marketplace

1. Install the official CLI from [l0ng-ai/openidea](https://github.com/l0ng-ai/openidea/releases) or Cargo:
   ```bash
   cargo install --locked --git https://github.com/l0ng-ai/openidea ide-host --bin openidea-plugin
   ```
2. Generate your Ed25519 publisher key once (keep `haiyoucuv.key` private and **never** commit it):
   ```bash
   openidea-plugin keygen haiyoucuv.key
   ```
3. Add the contents of `haiyoucuv.key` to your repository secret `OPENIDEA_SIGNING_KEY` (Settings → Secrets and variables → Actions), then push a tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
   GitHub Actions will automatically build, sign with `openidea-plugin pack`, verify with `openidea-plugin check`, publish the GitHub Release, and attach `SHA256SUMS.txt`.
4. Submit a PR to [l0ng-ai/openidea-plugins](https://github.com/l0ng-ai/openidea-plugins) registering your Ed25519 public key and release URL + SHA-256.

---

## License

[MIT](./LICENSE) © 2026 haiyoucuv
