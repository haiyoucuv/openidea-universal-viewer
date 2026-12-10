import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const require = createRequire(path.join(rootDir, "web-src", "package.json"));
const archiver = require("archiver");

const toml = fs.readFileSync(path.join(rootDir, "plugin.toml"), "utf-8");
const idMatch = toml.match(/^id\s*=\s*"([^"]+)"/m);
const verMatch = toml.match(/^version\s*=\s*"([^"]+)"/m);
const pluginId = idMatch ? idMatch[1] : "haiyoucuv.universal-viewer";
const version = verMatch ? verMatch[1] : "0.2.0";

const distDir = path.join(rootDir, "dist");
fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, `${pluginId}-${version}.oiplugin`);

const output = fs.createWriteStream(outFile);
const archive = archiver("zip", { zlib: { level: 9 } });

const done = new Promise((resolve, reject) => {
  output.on("close", resolve);
  archive.on("error", reject);
});

archive.pipe(output);

for (const file of ["plugin.toml", "README.md", "LICENSE"]) {
  const fp = path.join(rootDir, file);
  if (fs.existsSync(fp)) archive.file(fp, { name: file });
}
const wasmPath = path.join(rootDir, "dist", "plugin.wasm");
if (!fs.existsSync(wasmPath)) {
  throw new Error(`Missing ${wasmPath}. Build Rust WASM first: cargo build --release --target wasm32-wasip2`);
}
archive.file(wasmPath, { name: "dist/plugin.wasm" });
for (const dir of ["icons", "locales", "web"]) {
  const dp = path.join(rootDir, dir);
  if (fs.existsSync(dp)) archive.directory(dp, dir);
}

await archive.finalize();
await done;

const sizeKB = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`Packed ${outFile} (${sizeKB} KB)`);
