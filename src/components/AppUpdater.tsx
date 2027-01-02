import { useEffect, useState } from "react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { LuDownload, LuRefreshCw, LuX } from "react-icons/lu";
import styles from "./app-updater.module.css";

type UpdateState = "available" | "downloading" | "restarting" | "error";

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export default function AppUpdater() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [state, setState] = useState<UpdateState | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const available = await check();
        if (!cancelled && available) {
          setUpdate(available);
          setState("available");
        }
      } catch (reason) {
        // A failed background check must never interrupt the app.
        console.warn("Não foi possível verificar atualizações:", reason);
      }
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function installUpdate() {
    if (!update || state === "downloading" || state === "restarting") return;
    setError("");
    setProgress(0);
    setState("downloading");
    try {
      let total = 0;
      let downloaded = 0;
      await update.downloadAndInstall((event) => {
        const payload = event as { event?: string; data?: { contentLength?: number; chunkLength?: number } };
        if (payload.event === "Started") {
          total = payload.data?.contentLength ?? 0;
        } else if (payload.event === "Progress") {
          downloaded += payload.data?.chunkLength ?? 0;
          if (total > 0) setProgress(Math.min(100, Math.round(downloaded / total * 100)));
        } else if (payload.event === "Finished") {
          setProgress(100);
        }
      });
      setState("restarting");
      await relaunch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível instalar a atualização.");
      setState("error");
    }
  }

  if (!update || !state || dismissed) return null;

  return (
    <aside className={styles.panel} role="status" aria-live="polite">
      <div className={styles.icon}><LuRefreshCw aria-hidden="true" /></div>
      <div className={styles.content}>
        <div className={styles.heading}>
          <div>
            <strong>Nova versão disponível</strong>
            <span>Kraken Desktop {update.version}</span>
          </div>
          {state === "available" && <button className={styles.close} type="button" aria-label="Fechar aviso" onClick={() => setDismissed(true)}><LuX aria-hidden="true" /></button>}
        </div>
        {state === "available" && <>
          <p>Atualize agora para receber as melhorias mais recentes do aplicativo.</p>
          <button className={styles.action} type="button" onClick={() => void installUpdate()}><LuDownload aria-hidden="true" />Atualizar agora</button>
        </>}
        {state === "downloading" && <>
          <p>Baixando e instalando a atualização…</p>
          <div className={styles.progressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
          <span className={styles.progressLabel}>{progress}% concluído</span>
        </>}
        {state === "restarting" && <p>Atualização instalada. Reiniciando o aplicativo…</p>}
        {state === "error" && <>
          <p>Não foi possível concluir a atualização.</p>
          <span className={styles.error}>{error}</span>
          <button className={styles.action} type="button" onClick={() => void installUpdate()}>Tentar novamente</button>
        </>}
      </div>
    </aside>
  );
}
