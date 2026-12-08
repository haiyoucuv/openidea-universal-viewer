import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..", "web");

/**
 * Generates a valid 30-byte uncompressed 24-bit true-color 2x2 TGA image
 * (18-byte header + 4 BGR pixels: Red, Green, Blue, White; top-left origin).
 */
function buildSyntheticTga2x2() {
  const buf = new Uint8Array(30);
  buf[2] = 2; // Image type: uncompressed true-color
  buf[12] = 2; // Width = 2 (uint16 LE)
  buf[14] = 2; // Height = 2 (uint16 LE)
  buf[16] = 24; // Pixel depth = 24 bpp
  buf[17] = 0x20; // Top-left origin
  // Pixels in BGR order: (255,0,0), (0,255,0), (0,0,255), (255,255,255)
  buf.set([0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255], 18);
  return buf;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

const require = createRequire(process.env.PLAYWRIGHT_PKG || "C:\\Users\\Administrator\\package.json");
const { chromium } = require("playwright-core");

const server = http.createServer((req, res) => {
  const rel = (req.url || "/").split("?")[0].replace(/^\/+/, "") || "index.html";
  const fp = path.join(webDir, rel);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(fp)] || "application/octet-stream",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:;",
  });
  fs.createReadStream(fp).pipe(res);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
});

try {
  const tga = buildSyntheticTga2x2();
  const context = await browser.newContext({ locale: "en-US" });
  const page = await context.newPage();

  const errors = [];
  const externalRequests = [];
  let savedPngBytes = 0;

  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    const u = req.url();
    if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith("blob:") && !u.startsWith("data:")) {
      externalRequests.push(u);
    }
  });

  await page.exposeFunction("__readTga", (o, l) =>
    Buffer.from(tga.subarray(o, Math.min(o + l, tga.byteLength))).toString("base64")
  );
  await page.exposeFunction("__onSaveFile", (len) => {
    savedPngBytes = len;
  });

  await page.addInitScript(
    ({ sz }) => {
      window.openidea = {
        theme: { dark: true, vars: {} },
        onThemeChange: () => {},
        document: {
          get: () => Promise.resolve({ name: "synthetic_2x2.tga", version: 1, readOnly: true }),
          size: () => Promise.resolve(sz),
          readRange: async (o, l) => {
            const b = atob(await window.__readTga(o, l));
            const u = new Uint8Array(b.length);
            for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
            return u;
          },
        },
        saveFile: async ({ data }) => {
          const len = data?.byteLength ?? data?.length ?? 0;
          await window.__onSaveFile(len);
          return "synthetic_2x2.png";
        },
      };
    },
    { sz: tga.byteLength }
  );

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="texture-viewer"] canvas', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector("footer")?.innerText.includes("2 × 2"), {
    timeout: 5000,
  });

  const canvasCheck = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="texture-viewer"] canvas');
    const ctx = c.getContext("2d");
    const rgba = Array.from(ctx.getImageData(0, 0, c.width, c.height).data);
    return { width: c.width, height: c.height, rgba };
  });

  // Verify PNG export works end-to-end
  await page.getByRole("button", { name: "Export PNG" }).click();
  await page.waitForTimeout(250);

  const footer = await page.locator("footer").innerText();
  console.log(JSON.stringify({ ok: true, canvasCheck, savedPngBytes, footer, errors, externalRequests }));

  const expectedRgba = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
  if (
    errors.length > 0 ||
    externalRequests.length > 0 ||
    canvasCheck.width !== 2 ||
    canvasCheck.height !== 2 ||
    JSON.stringify(canvasCheck.rgba) !== JSON.stringify(expectedRgba) ||
    savedPngBytes <= 0
  ) {
    throw new Error("TGA regression assertion failed");
  }
} finally {
  await browser.close();
  server.close();
}
