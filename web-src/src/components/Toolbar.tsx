import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Globe } from "lucide-react";
import { SUPPORTED_LANGUAGES, setUserLanguage } from "@/i18n";
import styles from "./Toolbar.module.less";

interface ToolbarProps {
  ext?: string;
  fileName?: string;
  actions?: ReactNode;
}

export function Toolbar({ ext, fileName, actions }: ToolbarProps) {
  const { i18n, t } = useTranslation();

  return (
    <header className={styles.toolbar}>
      <div className={styles.left}>
        {ext ? <span className={styles.badge}>{ext.toUpperCase()}</span> : <span className={styles.badge}>VIEWER</span>}
        {fileName && (
          <span className={styles.fileName} title={fileName}>
            {fileName}
          </span>
        )}
      </div>

      <div className={styles.actions}>{actions}</div>

      <div className={styles.langWrap} title={t("app.language")}>
        <Globe size={13} className={styles.langIcon} />
        <select
          className="ol-select"
          value={i18n.language}
          onChange={(e) => void setUserLanguage(e.target.value)}
          aria-label={t("app.language")}
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
    </header>
  );
}
