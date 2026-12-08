import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { saveBytesToDisk } from "@/core/bridge";
import { formatBytes, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./OfficeViewer.module.less";

const PAGE_SIZE = 200;

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function SpreadsheetViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;

  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setPage(0);
    setQuery("");
    try {
      const wb = XLSX.read(file.bytes, { type: "array" });
      setWorkbook(wb);
      const first = wb.SheetNames[0] ?? "";
      setSheetName(first);
      onStatusChange({
        left: `${file.name} · ${formatBytes(file.size)}`,
        right: tRef.current("viewers.office.sheetStatus", {
          sheets: wb.SheetNames.length,
          active: first,
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setWorkbook(null);
      onStatusChange({
        left: `${file.name} · ${tRef.current("viewers.office.parseError")}`,
        right: msg,
      });
    }
  }, [file, onStatusChange]);

  const rows = useMemo<string[][]>(() => {
    if (!workbook || !sheetName) return [];
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return [];
    const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
    return raw.map((row) =>
      Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))) : []
    );
  }, [workbook, sheetName]);

  const colCount = useMemo(() => {
    let max = 0;
    const scan = Math.min(rows.length, 500);
    for (let i = 0; i < scan; i++) {
      if (rows[i].length > max) max = rows[i].length;
    }
    return Math.max(1, max);
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows.map((r, idx) => ({ idx, cells: r }));
    return rows
      .map((r, idx) => ({ idx, cells: r }))
      .filter(({ cells }) => cells.some((c) => c.toLowerCase().includes(q)));
  }, [rows, query]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const exportCsv = useCallback(async () => {
    if (!workbook || !sheetName) return;
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return;
    const csv = XLSX.utils.sheet_to_csv(sheet);
    await saveBytesToDisk(
      `${stripExtension(file.name)}_${sheetName}.csv`,
      new TextEncoder().encode("\uFEFF" + csv),
      [{ name: "CSV", extensions: ["csv"] }]
    );
  }, [workbook, sheetName, file.name]);

  useEffect(() => {
    onToolbarChange(
      <button
        type="button"
        className="ol-btn primary"
        disabled={!workbook || !sheetName}
        onClick={() => void exportCsv()}
      >
        <Download size={13} />
        {t("viewers.office.exportCsv")}
      </button>
    );
    return () => onToolbarChange(null);
  }, [workbook, sheetName, exportCsv, t, onToolbarChange]);

  if (errorMsg) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.office.parseError")}: {errorMsg}
      </div>
    );
  }

  return (
    <div className={styles.root} data-testid="spreadsheet-viewer">
      <div className={styles.filterBar}>
        <input
          type="text"
          className={styles.searchInput}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
          placeholder={t("viewers.office.searchCells")}
        />
        <span className={styles.metaText}>
          {filteredRows.length.toLocaleString()} {t("viewers.office.rows")} × {colCount}{" "}
          {t("viewers.office.cols")}
        </span>
      </div>

      <div className={styles.gridWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.rowIdx}>#</th>
              {Array.from({ length: colCount }, (_, c) => (
                <th key={c}>{colIndexToLetter(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.map(({ idx, cells }) => (
              <tr key={idx}>
                <td className={styles.rowIdx}>{idx + 1}</td>
                {Array.from({ length: colCount }, (_, c) => (
                  <td key={c} title={cells[c] ?? ""}>
                    {cells[c] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.sheetBar}>
        <div className={styles.sheetTabs}>
          {workbook?.SheetNames.map((name) => (
            <button
              key={name}
              type="button"
              className={`ol-btn ${name === sheetName ? "active" : ""}`}
              onClick={() => {
                setSheetName(name);
                setPage(0);
              }}
            >
              {name}
            </button>
          ))}
        </div>

        <div className="ol-group">
          <button
            type="button"
            className="ol-btn"
            disabled={safePage <= 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            <ChevronLeft size={13} />
          </button>
          <span className={styles.metaText}>
            {safePage + 1} / {totalPages}
          </span>
          <button
            type="button"
            className="ol-btn"
            disabled={safePage >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
