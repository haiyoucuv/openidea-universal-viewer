import { gunzipSync, unzipSync } from "fflate";

export interface ArchiveEntry {
  path: string;
  name: string;
  size: number;
  isDir: boolean;
  data: Uint8Array;
}

const dec = new TextDecoder("utf-8", { fatal: false });

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = Math.min(bytes.byteLength, start + len);
  while (end < max && bytes[end] !== 0) end++;
  return dec.decode(bytes.subarray(start, end)).trim();
}

function parseTar(bytes: Uint8Array): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  while (offset + 512 <= bytes.byteLength) {
    const name = readAscii(bytes, offset, 100);
    if (!name) break;
    const prefix = readAscii(bytes, offset + 345, 155);
    const fullPath = (prefix ? `${prefix}/${name}` : name).replace(/^\.?\//, "");
    const sizeOct = readAscii(bytes, offset + 124, 12);
    const size = parseInt(sizeOct, 8) || 0;
    const typeFlag = bytes[offset + 156];
    const isDir = typeFlag === 53 || fullPath.endsWith("/"); // '5' = directory
    const dataStart = offset + 512;
    const dataEnd = Math.min(dataStart + size, bytes.byteLength);
    if (!isDir) {
      entries.push({
        path: fullPath,
        name: fullPath.split("/").pop() || fullPath,
        size,
        isDir: false,
        data: bytes.subarray(dataStart, dataEnd),
      });
    }
    const blocks = Math.ceil(size / 512);
    offset = dataStart + blocks * 512;
  }
  return entries;
}

function isGzipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

export function parseArchive(ext: string, fileName: string, bytes: Uint8Array): ArchiveEntry[] {
  const lower = ext.toLowerCase();

  if (lower === "tar") {
    return parseTar(bytes);
  }

  if (lower === "tgz" || lower === "gz" || isGzipMagic(bytes)) {
    const inflated = gunzipSync(bytes);
    if (
      lower === "tgz" ||
      fileName.toLowerCase().endsWith(".tar.gz") ||
      (inflated.byteLength >= 265 && readAscii(inflated, 257, 5) === "ustar")
    ) {
      return parseTar(inflated);
    }
    const innerName = fileName.replace(/\.gz$/i, "") || "content";
    return [
      {
        path: innerName,
        name: innerName,
        size: inflated.byteLength,
        isDir: false,
        data: inflated,
      },
    ];
  }

  if (isZipMagic(bytes) || ["zip", "jar", "war", "ear", "apk", "oiplugin", "vsix", "nupkg", "whl"].includes(lower)) {
    const map = unzipSync(bytes);
    const out: ArchiveEntry[] = [];
    for (const [entryPath, data] of Object.entries(map)) {
      if (entryPath.endsWith("/")) continue;
      out.push({
        path: entryPath,
        name: entryPath.split("/").pop() || entryPath,
        size: data.byteLength,
        isDir: false,
        data,
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  throw new Error(`Unsupported archive format: .${ext}`);
}
