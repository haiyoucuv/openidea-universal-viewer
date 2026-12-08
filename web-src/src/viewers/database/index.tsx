import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import initSqlJs, { type Database, type QueryExecResult } from "sql.js";
import { ChevronLeft, ChevronRight, Code2, Database as DbIcon, Download, Play, Table2 } from "lucide-react";
import { saveBytesToDisk } from "@/core/bridge";
import { formatBytes, stripExtension } from "@/core/format";
import type { ViewerProps } from "@/core/types";
import styles from "./SqliteViewer.module.less";

interface TableMeta {
  name: string;
  type: string;
  sql: string;
  rows: number;
}

const PAGE_SIZE = 100;

function escapeIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function formatCell(val: unknown): { text: string; kind: "normal" | "null" | "blob" } {
  if (val === null || val === undefined) return { text: "NULL", kind: "null" };
  if (val instanceof Uint8Array) return { text: `BLOB (${formatBytes(val.byteLength)})`, kind: "blob" };
  return { text: String(val), kind: "normal" };
}

function toCsv(columns: string[], values: unknown[][]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : v instanceof Uint8Array ? `[BLOB ${v.byteLength}B]` : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(esc).join(","), ...values.map((row) => row.map(esc).join(","))].join("\r\n");
}

export default function SqliteViewer({ file, onToolbarChange, onStatusChange }: ViewerProps) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const dbRef = useRef<Database | null>(null);

  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [tables, setTables] = useState<TableMeta[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [tab, setTab] = useState<"data" | "schema" | "sql">("data");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<QueryExecResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [sqlText, setSqlText] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInitError(null);
    setTables([]);
    setResult(null);

    (async () => {
      try {
        const SQL = await initSqlJs({
          locateFile: () => "./wasm/sql-wasm.wasm",
        });
        if (cancelled) return;
        const db = new SQL.Database(file.bytes);
        dbRef.current = db;

        const metaRes = db.exec(
          "SELECT name, type, COALESCE(sql, '') FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
        );
        const list: TableMeta[] = [];
        if (metaRes[0]) {
          for (const row of metaRes[0].values) {
            const name = String(row[0]);
            const type = String(row[1]);
            const ddl = String(row[2] ?? "");
            let count = 0;
            try {
              const cnt = db.exec(`SELECT COUNT(*) FROM ${escapeIdent(name)}`);
              count = Number(cnt[0]?.values?.[0]?.[0] ?? 0);
            } catch {
              count = 0;
            }
            list.push({ name, type, sql: ddl, rows: count });
          }
        }
        setTables(list);
        if (list[0]) {
          setSelectedTable(list[0].name);
          setSqlText(`SELECT * FROM ${escapeIdent(list[0].name)} LIMIT 100;`);
        }
        setLoading(false);
        onStatusChange({
          left: `${file.name} · ${formatBytes(file.size)}`,
          right: tRef.current("viewers.database.status", { tables: list.length }),
        });
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setInitError(msg);
        setLoading(false);
        onStatusChange({
          left: `${file.name} · ${tRef.current("viewers.database.openError")}`,
          right: msg,
        });
      }
    })();

    return () => {
      cancelled = true;
      dbRef.current?.close();
      dbRef.current = null;
    };
  }, [file, onStatusChange]);

  // Load paginated rows whenever selectedTable or page changes in data mode
  useEffect(() => {
    const db = dbRef.current;
    if (!db || !selectedTable || tab !== "data") return;
    setQueryError(null);
    try {
      const res = db.exec(
        `SELECT * FROM ${escapeIdent(selectedTable)} LIMIT ${PAGE_SIZE} OFFSET ${page * PAGE_SIZE}`
      );
      if (res[0]) {
        setResult(res[0]);
      } else {
        const pragma = db.exec(`PRAGMA table_info(${escapeIdent(selectedTable)})`);
        const cols = pragma[0]?.values.map((r) => String(r[1])) ?? [];
        setResult({ columns: cols, values: [] });
      }
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err));
      setResult(null);
    }
  }, [selectedTable, page, tab, tables]);

  const runCustomSql = useCallback(() => {
    const db = dbRef.current;
    if (!db || !sqlText.trim()) return;
    setQueryError(null);
    try {
      const res = db.exec(sqlText);
      setResult(res[0] ?? { columns: [], values: [] });
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : String(err));
      setResult(null);
    }
  }, [sqlText]);

  const exportData = useCallback(
    async (format: "csv" | "json") => {
      if (!result) return;
      const base = `${stripExtension(file.name)}_${selectedTable || "query"}`;
      if (format === "csv") {
        const csv = toCsv(result.columns, result.values);
        await saveBytesToDisk(`${base}.csv`, new TextEncoder().encode("\uFEFF" + csv), [
          { name: "CSV", extensions: ["csv"] },
        ]);
      } else {
        const objs = result.values.map((row) => {
          const rec: Record<string, unknown> = {};
          result.columns.forEach((c, idx) => {
            const v = row[idx];
            rec[c] = v instanceof Uint8Array ? `[BLOB ${v.byteLength}B]` : v;
          });
          return rec;
        });
        await saveBytesToDisk(
          `${base}.json`,
          new TextEncoder().encode(JSON.stringify(objs, null, 2)),
          [{ name: "JSON", extensions: ["json"] }]
        );
      }
    },
    [file.name, result, selectedTable]
  );

  useEffect(() => {
    onToolbarChange(
      <div className="ol-group">
        <button
          type="button"
          className={`ol-btn ${tab === "data" ? "active" : ""}`}
          onClick={() => setTab("data")}
        >
          <Table2 size={13} />
          {t("viewers.database.tabData")}
        </button>
        <button
          type="button"
          className={`ol-btn ${tab === "schema" ? "active" : ""}`}
          onClick={() => setTab("schema")}
        >
          <DbIcon size={13} />
          {t("viewers.database.tabSchema")}
        </button>
        <button
          type="button"
          className={`ol-btn ${tab === "sql" ? "active" : ""}`}
          onClick={() => setTab("sql")}
        >
          <Code2 size={13} />
          {t("viewers.database.tabSql")}
        </button>
        <div className="ol-sep" />
        <button
          type="button"
          className="ol-btn"
          disabled={!result || result.columns.length === 0}
          onClick={() => void exportData("csv")}
        >
          <Download size={13} />
          CSV
        </button>
        <button
          type="button"
          className="ol-btn"
          disabled={!result || result.columns.length === 0}
          onClick={() => void exportData("json")}
        >
          <Download size={13} />
          JSON
        </button>
      </div>
    );
    return () => onToolbarChange(null);
  }, [tab, result, exportData, t, onToolbarChange]);

  if (loading) {
    return <div className={styles.centerMsg}>{t("viewers.database.loading")}</div>;
  }
  if (initError) {
    return (
      <div className={styles.centerMsg}>
        {t("viewers.database.openError")}: {initError}
      </div>
    );
  }

  const activeMeta = tables.find((tbl) => tbl.name === selectedTable);
  const totalPages = activeMeta ? Math.max(1, Math.ceil(activeMeta.rows / PAGE_SIZE)) : 1;

  return (
    <div className={styles.root} data-testid="sqlite-viewer">
      <aside className={styles.sidebar}>
        <div className={styles.sideHead}>
          {t("viewers.database.tablesHeader")} ({tables.length})
        </div>
        <div className={styles.tableList}>
          {tables.map((tbl) => (
            <button
              key={tbl.name}
              type="button"
              className={`${styles.tableBtn} ${tbl.name === selectedTable ? styles.tableBtnActive : ""}`}
              onClick={() => {
                setSelectedTable(tbl.name);
                setPage(0);
                setSqlText(`SELECT * FROM ${escapeIdent(tbl.name)} LIMIT 100;`);
                if (tab === "sql") setTab("data");
              }}
            >
              <Table2 size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
              <span className={styles.tableName} title={tbl.name}>
                {tbl.name}
              </span>
              <span className={styles.rowCount}>{tbl.rows.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className={styles.main}>
        {tab === "sql" && (
          <div className={styles.sqlBar}>
            <textarea
              className={styles.sqlInput}
              value={sqlText}
              onChange={(e) => setSqlText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  runCustomSql();
                }
              }}
              placeholder="SELECT * FROM ... LIMIT 100;"
            />
            <button type="button" className="ol-btn primary" onClick={runCustomSql}>
              <Play size={13} />
              {t("viewers.database.runSql")}
            </button>
          </div>
        )}

        {queryError && <div className={styles.errBox}>{queryError}</div>}

        {tab === "schema" ? (
          <div className={styles.gridWrap}>
            <pre className={styles.schemaPre}>
              {activeMeta?.sql || t("viewers.database.noSchema")}
            </pre>
          </div>
        ) : (
          <>
            <div className={styles.gridWrap}>
              {result && result.columns.length > 0 ? (
                <table className={styles.table}>
                  <thead>
                    <tr>
                      {result.columns.map((col, idx) => (
                        <th key={`${col}-${idx}`}>{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.values.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => {
                          const fmt = formatCell(cell);
                          return (
                            <td
                              key={cIdx}
                              className={
                                fmt.kind === "null"
                                  ? styles.nullVal
                                  : fmt.kind === "blob"
                                    ? styles.blobVal
                                    : undefined
                              }
                              title={fmt.text}
                            >
                              {fmt.text}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className={styles.centerMsg}>{t("viewers.database.noRows")}</div>
              )}
            </div>

            {tab === "data" && activeMeta && (
              <div className={styles.pager}>
                <span>
                  {activeMeta.name} · {activeMeta.rows.toLocaleString()} {t("viewers.database.rows")}
                </span>
                <div className="ol-group">
                  <button
                    type="button"
                    className="ol-btn"
                    disabled={page <= 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <span>
                    {page + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="ol-btn"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
