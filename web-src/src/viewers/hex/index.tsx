import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, Search } from "lucide-react";
import { formatBytes } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./HexViewer.module.less";

const BYTES_PER_ROW = 16;
const ROW_HEIGHT = 24;
const OVERSCAN = 8;

function parseSearchPattern(input: string, mode: "hex" | "ascii"): Uint8Array | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (mode === "ascii") {
    return new TextEncoder().encode(trimmed);
  }
  const clean = trimmed.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length < 2 || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function findPattern(haystack: Uint8Array, needle: Uint8Array, startOffset: number): number {
  if (needle.byteLength === 0 || needle.byteLength > haystack.byteLength) return -1;
  const limit = haystack.byteLength - needle.byteLength;
  for (let i = Math.max(0, startOffset); i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < needle.byteLength; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

export default function HexViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [selectedOffset, setSelectedOffset] = useState(0);
  const [littleEndian, setLittleEndian] = useState(true);
  const [searchText, setSearchText] = useState("");
  const [searchMode, setSearchMode] = useState<"hex" | "ascii">("hex");
  const [jumpText, setJumpText] = useState("");

  const bytes = file.bytes;
  const totalRows = Math.max(1, Math.ceil(bytes.byteLength / BYTES_PER_ROW));
  const totalHeight = totalRows * ROW_HEIGHT;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportHeight(el.clientHeight || 500));
    ro.observe(el);
    setViewportHeight(el.clientHeight || 500);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    onStatusChange({
      left: `${file.name} · ${formatBytes(bytes.byteLength)} (${bytes.byteLength.toLocaleString()} B)`,
      right: `HEX · Offset 0x${selectedOffset.toString(16).toUpperCase().padStart(8, "0")} (${selectedOffset})`,
    });
  }, [file.name, bytes.byteLength, selectedOffset, onStatusChange]);

  const jumpToOffset = useCallback(
    (offset: number) => {
      if (bytes.byteLength === 0) return;
      const clamped = Math.max(0, Math.min(bytes.byteLength - 1, offset));
      setSelectedOffset(clamped);
      const row = Math.floor(clamped / BYTES_PER_ROW);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = Math.max(0, row * ROW_HEIGHT - viewportHeight / 3);
      }
    },
    [bytes.byteLength, viewportHeight]
  );

  const handleSearchNext = useCallback(() => {
    const pattern = parseSearchPattern(searchText, searchMode);
    if (!pattern) return;
    let found = findPattern(bytes, pattern, selectedOffset + 1);
    if (found === -1) found = findPattern(bytes, pattern, 0);
    if (found !== -1) jumpToOffset(found);
  }, [bytes, searchText, searchMode, selectedOffset, jumpToOffset]);

  const handleJump = useCallback(() => {
    const raw = jumpText.trim();
    if (!raw) return;
    const val = /^0x/i.test(raw) ? parseInt(raw, 16) : parseInt(raw, 10);
    if (Number.isFinite(val)) jumpToOffset(val);
  }, [jumpText, jumpToOffset]);

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <select
          className="ol-select"
          value={searchMode}
          onChange={(e) => setSearchMode(e.target.value as "hex" | "ascii")}
        >
          <option value="hex">HEX</option>
          <option value="ascii">ASCII</option>
        </select>
        <input
          type="text"
          className={styles.toolInput}
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleSearchNext();
          }}
          placeholder={searchMode === "hex" ? "50 4B 03 04" : "PNG / ELF"}
        />
        <button type="button" className="ol-btn" onClick={handleSearchNext}>
          <Search size={13} />
          {t("viewers.hex.findNext")}
        </button>

        <div className="ol-sep" />

        <input
          type="text"
          className={styles.toolInput}
          style={{ width: 92 }}
          value={jumpText}
          onChange={(e) => setJumpText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleJump();
          }}
          placeholder="0x0000"
        />
        <button type="button" className="ol-btn" onClick={handleJump}>
          <ArrowRight size={13} />
          {t("viewers.hex.jump")}
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [searchMode, searchText, jumpText, handleSearchNext, handleJump, t, onToolbarChange]);

  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

  const visibleRows = useMemo(() => {
    const out: number[] = [];
    for (let r = startRow; r <= endRow; r++) out.push(r);
    return out;
  }, [startRow, endRow]);

  const inspected = useMemo(() => {
    if (selectedOffset >= bytes.byteLength) return null;
    const rem = bytes.byteLength - selectedOffset;
    const view = new DataView(bytes.buffer, bytes.byteOffset + selectedOffset, Math.min(8, rem));
    const u8 = bytes[selectedOffset];
    const utf8Slice = new TextDecoder("utf-8", { fatal: false }).decode(
      bytes.subarray(selectedOffset, Math.min(bytes.byteLength, selectedOffset + 16))
    );
    return {
      offsetHex: `0x${selectedOffset.toString(16).toUpperCase().padStart(8, "0")}`,
      binary: u8.toString(2).padStart(8, "0"),
      int8: view.getInt8(0),
      uint8: u8,
      int16: rem >= 2 ? view.getInt16(0, littleEndian) : "-",
      uint16: rem >= 2 ? view.getUint16(0, littleEndian) : "-",
      int32: rem >= 4 ? view.getInt32(0, littleEndian) : "-",
      uint32: rem >= 4 ? view.getUint32(0, littleEndian) : "-",
      int64: rem >= 8 ? view.getBigInt64(0, littleEndian).toString() : "-",
      uint64: rem >= 8 ? view.getBigUint64(0, littleEndian).toString() : "-",
      float32: rem >= 4 ? Number(view.getFloat32(0, littleEndian).toPrecision(6)).toString() : "-",
      float64: rem >= 8 ? Number(view.getFloat64(0, littleEndian).toPrecision(10)).toString() : "-",
      utf8: utf8Slice.replace(/[\x00-\x1F\x7F]/g, "·"),
    };
  }, [bytes, selectedOffset, littleEndian]);

  return (
    <div className={styles.root} data-testid="hex-viewer">
      <section className={styles.hexPane}>
        <div className={styles.headerRow}>
          <span className={styles.offsetCol}>OFFSET</span>
          <div className={styles.hexCols}>
            {Array.from({ length: BYTES_PER_ROW }, (_, i) => (
              <span key={i} style={{ display: "inline-flex" }}>
                {i === 8 && <span className={styles.hexGap} />}
                <span style={{ width: 20, textAlign: "center" }}>
                  {i.toString(16).toUpperCase().padStart(2, "0")}
                </span>
              </span>
            ))}
          </div>
          <span style={{ paddingLeft: 12 }}>ASCII</span>
        </div>

        <div
          ref={scrollRef}
          className={styles.scrollArea}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          <div style={{ height: totalHeight, position: "relative" }}>
            {visibleRows.map((rowIdx) => {
              const base = rowIdx * BYTES_PER_ROW;
              return (
                <div
                  key={rowIdx}
                  className={styles.virtualRow}
                  style={{ top: rowIdx * ROW_HEIGHT }}
                >
                  <span className={styles.offsetCol}>
                    {base.toString(16).toUpperCase().padStart(8, "0")}
                  </span>

                  <div className={styles.hexCols}>
                    {Array.from({ length: BYTES_PER_ROW }, (_, col) => {
                      const off = base + col;
                      const exists = off < bytes.byteLength;
                      const val = exists ? bytes[off] : 0;
                      const isSel = exists && off === selectedOffset;
                      return (
                        <span key={col} style={{ display: "inline-flex" }}>
                          {col === 8 && <span className={styles.hexGap} />}
                          <span
                            className={`${styles.hexByte} ${exists && val === 0 ? styles.hexZero : ""} ${isSel ? styles.selectedByte : ""}`}
                            onClick={() => exists && setSelectedOffset(off)}
                          >
                            {exists ? val.toString(16).toUpperCase().padStart(2, "0") : "  "}
                          </span>
                        </span>
                      );
                    })}
                  </div>

                  <div className={styles.asciiCols}>
                    {Array.from({ length: BYTES_PER_ROW }, (_, col) => {
                      const off = base + col;
                      if (off >= bytes.byteLength) return <span key={col} className={styles.asciiChar} />;
                      const val = bytes[off];
                      const ch = val >= 32 && val <= 126 ? String.fromCharCode(val) : ".";
                      const isSel = off === selectedOffset;
                      return (
                        <span
                          key={col}
                          className={`${styles.asciiChar} ${isSel ? styles.selectedByte : ""}`}
                          onClick={() => setSelectedOffset(off)}
                        >
                          {ch}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <aside className={styles.inspector}>
        <div className={styles.inspHead}>
          <span>{t("viewers.hex.inspector")}</span>
          <button
            type="button"
            className="ol-btn"
            onClick={() => setLittleEndian((v) => !v)}
          >
            {littleEndian ? "LE" : "BE"}
          </button>
        </div>

        {inspected && (
          <div className={styles.inspBody}>
            {(
              [
                ["Offset", inspected.offsetHex],
                ["Binary", inspected.binary],
                ["Int8 / UInt8", `${inspected.int8} / ${inspected.uint8}`],
                ["Int16", String(inspected.int16)],
                ["UInt16", String(inspected.uint16)],
                ["Int32", String(inspected.int32)],
                ["UInt32", String(inspected.uint32)],
                ["Int64", String(inspected.int64)],
                ["UInt64", String(inspected.uint64)],
                ["Float32", String(inspected.float32)],
                ["Float64", String(inspected.float64)],
                ["UTF-8", inspected.utf8],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className={styles.inspRow}>
                <span className={styles.inspKey}>{k}</span>
                <span className={styles.inspVal}>{v}</span>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
