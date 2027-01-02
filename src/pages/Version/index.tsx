import { useEffect, useState } from "react";
import { LuCircleCheck, LuFlaskConical, LuSparkles } from "react-icons/lu";
import { VscVersions } from "react-icons/vsc";
import { getVersion } from "@tauri-apps/api/app";
import styles from "./version.module.css";

const FALLBACK_VERSION = "0.1.0";

export default function Version() {
  const [appVersion, setAppVersion] = useState(FALLBACK_VERSION);

  useEffect(() => {
    void getVersion().then(setAppVersion).catch(() => undefined);
  }, []);

  return (
    <section className={styles.page} aria-labelledby="version-title">
      <header className={styles.heading}>
        <span className={styles.headingIcon} aria-hidden="true"><VscVersions /></span>
        <div>
          <h1 id="version-title">Sobre o aplicativo</h1>
          <p>Informações da versão instalada do Kraken Desktop.</p>
        </div>
      </header>

      <section className={styles.hero} aria-label="Versão atual">
        <div className={styles.heroIcon} aria-hidden="true"><LuFlaskConical /></div>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>VERSÃO ATUAL</span>
          <h2>Kraken Desktop</h2>
          <p>Uma nova forma de gerenciar suas scans, mangas e capítulos em um só lugar.</p>
        </div>
        <span className={styles.alphaBadge}>ALPHA</span>
      </section>

      <section className={styles.panel}>
        <div className={styles.versionRow}>
          <div>
            <span className={styles.label}>Versão instalada</span>
            <strong>Alpha {appVersion}</strong>
          </div>
          <span className={styles.status}><LuCircleCheck aria-hidden="true" /> Em desenvolvimento</span>
        </div>

        <div className={styles.divider} />

        <div className={styles.infoGrid}>
          <article className={styles.infoCard}>
            <span className={styles.infoIcon} aria-hidden="true"><LuFlaskConical /></span>
            <div>
              <h3>O que significa Alpha?</h3>
              <p>Esta é uma versão inicial, em evolução, que recebe melhorias e novos recursos continuamente.</p>
            </div>
          </article>
          <article className={styles.infoCard}>
            <span className={styles.infoIcon} aria-hidden="true"><LuSparkles /></span>
            <div>
              <h3>O que esperar</h3>
              <p>Alguns detalhes ainda podem mudar enquanto a experiência é refinada para você.</p>
            </div>
          </article>
        </div>
      </section>
    </section>
  );
}
