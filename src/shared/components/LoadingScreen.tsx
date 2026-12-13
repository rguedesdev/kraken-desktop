import styles from "./loading-screen.module.css";

export function LoadingScreen({ label = "Carregando página" }: { label?: string }) {
  return (
    <div className={styles.loading} role="status" aria-live="polite" aria-label={label}>
      <span className={styles.spinner} aria-hidden="true" />
    </div>
  );
}
