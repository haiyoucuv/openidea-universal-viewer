import { getExtension } from "./format";
import type { LoadedFile, RandomAccessSource } from "./types";

/** OpenIDEA's `document.readRange` caps each IPC call at 1 MiB. */
export const OPENIDEA_RANGE_MAX = 1024 * 1024;
const PARALLEL_WORKERS = 6;

export interface OpenideaTheme {
  dark: boolean;
  vars?: Readonly<Record<string, string>>;
}

export interface OpenideaDocumentState {
  version?: number;
  name?: string;
  text?: string;
  readOnly?: boolean;
}

export interface OpenideaFileFilter {
  name: string;
  extensions: string[];
}

export interface OpenideaBridge {
  readonly theme: OpenideaTheme | null;
  onThemeChange?(fn: (theme: OpenideaTheme) => void): void;
  document?: {
    get(): Promise<OpenideaDocumentState>;
    bytes?(): Promise<unknown>;
    size?(): Promise<number>;
    readRange?(offset: number, length: number): Promise<unknown>;
    onChange?(fn: (state: { version: number; text: string }) => void): void;
  };
  saveFile?(options: {
    name: string;
    data: string | Uint8Array | ArrayBuffer | Blob;
    filters?: OpenideaFileFilter[];
  }): Promise<string | null>;
  openFile?(options?: {
    filters?: OpenideaFileFilter[];
  }): Promise<{ name: string; data: unknown } | null>;
}

declare global {
  interface Window {
    openidea?: OpenideaBridge;
  }
}

export function getBridge(): OpenideaBridge | undefined {
  return window.openidea;
}

export function toUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw as number[]);
  }
  if (typeof raw === "string") {
    const bin = atob(raw);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  throw new Error("Unsupported binary payload returned by host");
}

export function subscribeTheme(onTheme: (dark: boolean) => void): void {
  const api = getBridge();
  const apply = (theme: OpenideaTheme | null | undefined) => {
    const dark = theme
      ? theme.dark
      : window.matchMedia?.("(prefers-color-scheme: dark)").matches !== false;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (theme?.vars) {
      for (const [k, v] of Object.entries(theme.vars)) {
        if (k.startsWith("--")) {
          document.documentElement.style.setProperty(k, v);
        }
      }
    }
    onTheme(dark);
  };
  apply(api?.theme);
  api?.onThemeChange?.(apply);
}

async function readAllParallel(
  total: number,
  readChunk: (offset: number, length: number) => Promise<Uint8Array>,
  onProgress?: (loaded: number, total: number) => void
): Promise<Uint8Array> {
  if (total <= 0) {
    onProgress?.(0, 0);
    return new Uint8Array(0);
  }
  const merged = new Uint8Array(total);
  const totalChunks = Math.ceil(total / OPENIDEA_RANGE_MAX);
  let nextChunk = 0;
  let loadedBytes = 0;
  let lastEmit = 0;
  onProgress?.(0, total);

  const workerCount = Math.min(PARALLEL_WORKERS, totalChunks);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextChunk++;
      if (idx >= totalChunks) break;
      const offset = idx * OPENIDEA_RANGE_MAX;
      const len = Math.min(OPENIDEA_RANGE_MAX, total - offset);
      const part = await readChunk(offset, len);
      merged.set(part.byteLength <= len ? part : part.subarray(0, len), offset);
      loadedBytes += Math.min(part.byteLength, len);
      const now = performance.now();
      if (now - lastEmit >= 40 || loadedBytes >= total) {
        lastEmit = now;
        onProgress?.(Math.min(loadedBytes, total), total);
      }
    }
  });

  await Promise.all(workers);
  onProgress?.(total, total);
  return merged;
}

export function createLocalFileSource(file: File): RandomAccessSource {
  return {
    size: file.size,
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      const start = Math.max(0, Math.min(offset, file.size));
      const end = Math.max(start, Math.min(start + length, file.size));
      if (end <= start) return new Uint8Array(0);
      return new Uint8Array(await file.slice(start, end).arrayBuffer());
    },
    async readAll(onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
      onProgress?.(0, file.size);
      const buf = new Uint8Array(await file.arrayBuffer());
      onProgress?.(file.size, file.size);
      return buf;
    },
  };
}

/**
 * Opens the currently active OpenIDEA custom editor binary file.
 * - For streaming-capable formats (e.g. MP4/MOV/M4V), returns immediately with a
 *   `RandomAccessSource` backed by `document.readRange()` so playback starts without
 *   waiting to read the entire file.
 * - For all other formats, reads the file using 6 concurrent 1 MiB `readRange()` workers
 *   with automatic fallbacks to `bytes()` and `text`.
 */
export async function loadOpenideaFile(
  options: {
    shouldStream?: (ext: string, size: number) => boolean;
    onProgress?: (loaded: number, total: number) => void;
  } = {}
): Promise<LoadedFile | null> {
  const api = getBridge();
  if (!api?.document) return null;

  let name = "file";
  let textFallback: string | undefined;
  try {
    const doc = await api.document.get();
    if (doc?.name) name = doc.name;
    if (typeof doc?.text === "string" && doc.text.length > 0) {
      textFallback = doc.text;
    }
  } catch {
    // Binary editors do not expose text
  }

  const ext = getExtension(name);
  const docApi = api.document;

  if (typeof docApi.size === "function" && typeof docApi.readRange === "function") {
    try {
      const total = await docApi.size();
      if (typeof total === "number" && total >= 0) {
        const readOneSlice = async (offset: number, length: number): Promise<Uint8Array> => {
          return toUint8Array(await docApi.readRange!(offset, length));
        };

        const stream: RandomAccessSource = {
          size: total,
          async readRange(offset: number, length: number): Promise<Uint8Array> {
            const start = Math.max(0, Math.min(offset, total));
            const remaining = Math.min(Math.max(0, length), total - start);
            if (remaining === 0) return new Uint8Array(0);
            if (remaining <= OPENIDEA_RANGE_MAX) {
              return readOneSlice(start, remaining);
            }
            const out = new Uint8Array(remaining);
            let pos = 0;
            while (pos < remaining) {
              const sliceLen = Math.min(OPENIDEA_RANGE_MAX, remaining - pos);
              const part = await readOneSlice(start + pos, sliceLen);
              if (part.byteLength === 0) break;
              out.set(part.byteLength <= sliceLen ? part : part.subarray(0, sliceLen), pos);
              pos += Math.min(part.byteLength, sliceLen);
            }
            return pos === remaining ? out : out.subarray(0, pos);
          },
          readAll(onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
            return readAllParallel(total, readOneSlice, onProgress);
          },
        };

        if (total > 0 && options.shouldStream?.(ext, total)) {
          return {
            name,
            ext,
            size: total,
            bytes: new Uint8Array(0),
            stream,
          };
        }

        const bytes = await stream.readAll(options.onProgress);
        return {
          name,
          ext,
          size: bytes.byteLength,
          bytes,
          stream,
        };
      }
    } catch {
      // Fallback to bytes()
    }
  }

  if (typeof docApi.bytes === "function") {
    try {
      const bytes = toUint8Array(await docApi.bytes());
      options.onProgress?.(bytes.byteLength, bytes.byteLength);
      return { name, ext, size: bytes.byteLength, bytes };
    } catch {
      // Fallback to text
    }
  }

  if (textFallback !== undefined) {
    const bytes = new TextEncoder().encode(textFallback);
    return { name, ext, size: bytes.byteLength, bytes };
  }

  throw new Error("Unable to read binary file from OpenIDEA host.");
}

export async function saveBytesToDisk(
  name: string,
  bytes: Uint8Array,
  filters?: OpenideaFileFilter[]
): Promise<boolean> {
  const api = getBridge();
  if (api?.saveFile) {
    const res = await api.saveFile({ name, data: bytes, filters });
    return res !== null;
  }
  const blob = new Blob([bytes as BlobPart]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function dataUrlToBytes(dataUrl: string): Promise<Uint8Array> {
  const res = await fetch(dataUrl);
  return new Uint8Array(await res.arrayBuffer());
}
