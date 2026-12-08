import { useRef } from "react";
import { FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./EmptyOverlay.module.less";

interface EmptyOverlayProps {
  title: string;
  detail?: string;
  loading?: boolean;
  progress?: number | null;
  allowPick?: boolean;
  onPickFiles?: (files: File[]) => void;
}

export function EmptyOverlay({
  title,
  detail,
  loading = false,
  progress = null,
  allowPick = false,
  onPickFiles,
}: EmptyOverlayProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.overlay}>
      <div className={styles.card}>
        {loading && <div className={styles.spinner} />}
        <div className={styles.title}>{title}</div>
        {detail && <div className={styles.detail}>{detail}</div>}
        {typeof progress === "number" && (
          <div className={styles.progressTrack}>
            <div className={styles.progressBar} style={{ width: `${progress}%` }} />
          </div>
        )}
        {allowPick && onPickFiles && (
          <>
            <button
              type="button"
              className="ol-btn primary"
              onClick={() => inputRef.current?.click()}
            >
              <FolderOpen size={14} />
              {t("app.pickFile")}
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onPickFiles(Array.from(e.target.files));
                }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
