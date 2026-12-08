import styles from "./StatusBar.module.less";

interface StatusBarProps {
  left: string;
  right: string;
}

export function StatusBar({ left, right }: StatusBarProps) {
  return (
    <footer className={styles.statusBar}>
      <span className={styles.left}>{left}</span>
      <span className={styles.right}>{right}</span>
    </footer>
  );
}
