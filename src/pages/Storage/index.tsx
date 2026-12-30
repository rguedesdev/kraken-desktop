import { useCallback, useEffect, useRef, useState } from "react";
import { MdStorage } from "react-icons/md";
import { FiCopy } from "react-icons/fi";
import { RiArrowDownSLine, RiArrowUpSLine, RiInformationLine } from "react-icons/ri";
import { useToast } from "../../context/ToastContext";
import { getIpfsStorageStatus, getReaderStorageStatus, getStoragePaths, restartStorageNodes, setGroupStorageEnabled, setReaderCollaborationEnabled, type IpfsStorageStatus, type ReaderStorageStatus, type StoragePaths } from "../../services/tauri";
import styles from "./storage.module.css";
import modalStyles from "../../shared/components/modal.module.css";

const MIN_STORAGE_GB = 10.0;
const MIN_COLLABORATOR_STORAGE_GB = 1.0;

function formatBytes(value: number | null) {
  if (value == null) return "Indisponível";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let amount = value;
  let unit = 0;
  while (amount >= 1_024 && unit < units.length - 1) {
    amount /= 1_024;
    unit += 1;
  }
  return `${amount.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${units[unit]}`;
}

function parseStorageLimit(value: string | null) {
  if (!value) return null;
  const match = value.trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB|PB|KIB|MIB|GIB|TIB|PIB)?$/i);
  if (!match) return null;
  const unit = (match[2] ?? "B").toUpperCase();
  const units: Record<string, number> = {
    B: 1,
    KB: 1_024,
    MB: 1_048_576,
    GB: 1_073_741_824,
    TB: 1_099_511_627_776,
    PB: 1_125_899_906_842_624,
    KIB: 1_024,
    MIB: 1_048_576,
    GIB: 1_073_741_824,
    TIB: 1_099_511_627_776,
    PIB: 1_125_899_906_842_624,
  };
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? amount * units[unit] : null;
}

function UsageProgress({ percent, loading, label, valueText, alwaysShowPercent = false }: { percent: number | null; loading: boolean; label: string; valueText: string; alwaysShowPercent?: boolean }) {
  const value = percent == null ? 0 : Math.min(100, Math.max(0, percent));
  const state = value >= 90 ? "danger" : value >= 75 ? "warning" : "normal";
  const showPercent = percent != null && (alwaysShowPercent || !loading);
  const displayedPercent = `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  const trackRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [labelFits, setLabelFits] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    const labelElement = labelRef.current;
    if (!track || !labelElement || !showPercent) {
      setLabelFits(false);
      return;
    }
    const measure = () => {
      const filledWidth = track.clientWidth * value / 100;
      const fits = filledWidth >= labelElement.getBoundingClientRect().width + 16;
      setLabelFits((previous) => previous === fits ? previous : fits);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [showPercent, value, displayedPercent]);

  const labelPosition = labelFits ? "inside" : "outside";
  return (
    <div ref={trackRef} className={styles.usageTrack} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={loading ? "Consultando…" : valueText} data-state={state} data-label-position={labelPosition}>
      <div className={styles.usageFill} data-state={state} style={{ width: `${value}%` }} />
      {showPercent && <span ref={labelRef} className={styles.usageLabel} style={{ left: labelFits ? 8 : `calc(${value}% + 8px)` }}>{displayedPercent}</span>}
    </div>
  );
}

export default function Storage() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<IpfsStorageStatus | null>(null);
  const [storageGb, setStorageGb] = useState(MIN_STORAGE_GB);
  const [groupLoading, setGroupLoading] = useState(true);
  const [readerLoading, setReaderLoading] = useState(true);
  const [groupStorageEnabled, setGroupStorageEnabledState] = useState(false);
  const [savingGroupStorage, setSavingGroupStorage] = useState(false);
  const [groupStoragePending, setGroupStoragePending] = useState<boolean | null>(null);
  const [confirmDisableGroupStorage, setConfirmDisableGroupStorage] = useState(false);
  const [readerCollaboration, setReaderCollaboration] = useState(false);
  const [readerStatus, setReaderStatus] = useState<ReaderStorageStatus | null>(null);
  const [collaboratorStorageGb, setCollaboratorStorageGb] = useState(MIN_COLLABORATOR_STORAGE_GB);
  const [startupCollaboratorStorageGb, setStartupCollaboratorStorageGb] = useState(MIN_COLLABORATOR_STORAGE_GB);
  const [savingCollaboration, setSavingCollaboration] = useState(false);
  const [collaborationPending, setCollaborationPending] = useState<boolean | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [changesSaved, setChangesSaved] = useState(false);
  const [message, setMessage] = useState("");
  const [storagePaths, setStoragePaths] = useState<StoragePaths | null>(null);
  const readerStartupLoaded = useRef(false);
  const readerCollaborationRef = useRef(false);
  const refreshRequest = useRef(0);
  const toggleRequest = useRef(false);
  const usedBytes = status?.usedBytes ?? null;
  const maxBytes = parseStorageLimit(status?.effectiveStorageMax ?? null);
  const displayedUsedBytes = usedBytes;
  const displayedMaxBytes = maxBytes;
  const groupLimitChanged = status != null
    && Math.round(storageGb * 1_073_741_824) !== Math.round(status.configuredStorageGb * 1_073_741_824);
  const collaboratorLimitInTerabytes = collaboratorStorageGb >= 1_024;
  const usagePercent = usedBytes != null && maxBytes ? usedBytes / maxBytes * 100 : null;
  const displayedUsagePercent = usagePercent;
  const remainingPercent = displayedUsagePercent == null ? null : Math.max(0, 100 - displayedUsagePercent);
  const readerUsedBytes = readerStatus?.usedBytes ?? 0;
  const readerMaxBytes = Math.max(1, Math.round((readerStatus?.configuredStorageGb ?? collaboratorStorageGb) * 1_073_741_824));
  const readerUsagePercent = Math.min(100, readerUsedBytes / readerMaxBytes * 100);
  const collaboratorSettingsChanged = Math.round(collaboratorStorageGb * 1_073_741_824) !== Math.round(startupCollaboratorStorageGb * 1_073_741_824);
  const restartRequired = groupLimitChanged || collaboratorSettingsChanged;

  const refresh = useCallback(async () => {
    const requestId = ++refreshRequest.current;
    const groupTimeout = window.setTimeout(() => {
      if (requestId === refreshRequest.current) {
        setMessage("A medição do armazenamento das scans demorou demais. Tente atualizar novamente.");
        setGroupLoading(false);
      }
    }, 10_000);
    const groupStatusRequest = getIpfsStorageStatus().then((next) => {
      if (requestId !== refreshRequest.current) return;
      setStatus(next);
      setGroupStorageEnabledState(next.enabled);
      setStorageGb(next.configuredStorageGb);
    }).catch((error: unknown) => {
      if (requestId === refreshRequest.current) setMessage(error instanceof Error ? error.message : "Não foi possível consultar o armazenamento das scans.");
    }).finally(() => {
      window.clearTimeout(groupTimeout);
      if (requestId === refreshRequest.current) setGroupLoading(false);
    });
    const readerStatusRequest = getReaderStorageStatus().then((reader) => {
      if (requestId !== refreshRequest.current) return;
      const collaborationEnabled = reader.enabled;
      readerCollaborationRef.current = collaborationEnabled;
      setReaderCollaboration(collaborationEnabled);
      setReaderStatus(reader);
      setCollaboratorStorageGb(reader.configuredStorageGb);
      if (!readerStartupLoaded.current) {
        setStartupCollaboratorStorageGb(reader.configuredStorageGb);
        readerStartupLoaded.current = true;
      }
    }).catch((error: unknown) => {
      if (requestId === refreshRequest.current) setMessage(error instanceof Error ? error.message : "Não foi possível consultar o armazenamento do colaborador.");
    }).finally(() => {
      if (requestId === refreshRequest.current) setReaderLoading(false);
    });
    await Promise.all([groupStatusRequest, readerStatusRequest]);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    void getStoragePaths().then(setStoragePaths).catch(() => undefined);
  }, []);

  async function copyStoragePath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      showToast("Caminho copiado.", "success");
    } catch {
      setMessage("Não foi possível copiar o caminho automaticamente.");
    }
  }

  async function toggleGroupStorage(enabled: boolean) {
    // Invalidate an older refresh started before the toggle. Otherwise that
    // request can finish after activation and put the stale "disabled" state
    // back into the UI while the daemon is already starting.
    refreshRequest.current += 1;
    setGroupStorageEnabledState(enabled);
    setGroupStoragePending(enabled ? true : null);
    setSavingGroupStorage(true);
    try {
      const saved = await setGroupStorageEnabled(enabled);
      setGroupStorageEnabledState(saved);
      setStatus((current) => current ? { ...current, enabled: saved, running: saved } : current);
      showToast(saved ? "Armazenamento das scans ativado neste dispositivo." : "Armazenamento das scans desativado neste dispositivo.", "success");
      void refresh();
    } catch (error) {
      setGroupStorageEnabledState(!enabled);
      setMessage(error instanceof Error ? error.message : "Não foi possível alterar o armazenamento das scans.");
    } finally {
      setGroupStoragePending(null);
      setSavingGroupStorage(false);
    }
  }

  async function toggleReaderCollaboration() {
    if (toggleRequest.current) return;
    toggleRequest.current = true;
    const enabled = !readerCollaborationRef.current;
    readerCollaborationRef.current = enabled;
    setCollaborationPending(enabled ? true : null);
    setChangesSaved(false);
    setReaderCollaboration(enabled);
    setSavingCollaboration(true);
    try {
      const savedPreference = await setReaderCollaborationEnabled(enabled);
      readerCollaborationRef.current = savedPreference;
      setReaderCollaboration(savedPreference);
      const status = await getReaderStorageStatus();
      setReaderStatus(status);
      window.dispatchEvent(new CustomEvent("reader-local-storage-updated", { detail: savedPreference }));
      setMessage("");
      void refresh();
    } catch (error) {
      readerCollaborationRef.current = !enabled;
      setReaderCollaboration(!enabled);
      setMessage(error instanceof Error ? error.message : "Não foi possível atualizar a colaboração.");
    } finally {
      toggleRequest.current = false;
      setCollaborationPending(null);
      setSavingCollaboration(false);
    }
  }

  async function restartNow() {
    setRestarting(true);
    const startedAt = Date.now();
    try {
      await restartStorageNodes(storageGb, collaboratorStorageGb);
      const remainingProgressMs = 2_000 - (Date.now() - startedAt);
      if (remainingProgressMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, remainingProgressMs));
      }
      setStartupCollaboratorStorageGb(collaboratorStorageGb);
      await refresh();
      setChangesSaved(true);
      setRestarting(false);
      showToast("Os nós IPFS foram reiniciados e as configurações foram aplicadas.", "success");
    } catch (error) {
      setRestarting(false);
      setMessage(error instanceof Error ? error.message : "Não foi possível reiniciar os nós IPFS.");
    }
  }

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <span className={styles.icon}><MdStorage aria-hidden="true" /></span>
        <div>
          <h1>Armazenamento IPFS</h1>
          <p>Configure os dois armazenamentos locais de forma independente. Eles são iniciados pelo app conforme cada opção estiver ativa.</p>
        </div>
      </header>

      <div className={styles.panel}>
        <div className={styles.storageRow}>
          <div className={styles.collaborationCopy}>
            <h2 id="scan-storage-title">Armazenamento das Scans</h2>
          </div>
          <div className={styles.storageControls}>
            <div className={styles.switch}>
              <button type="button" className={styles.switchControl} role="switch" aria-checked={groupStorageEnabled} data-active={groupStorageEnabled} aria-label={groupStorageEnabled ? "Desativar armazenamento das scans neste dispositivo" : "Ativar armazenamento das scans neste dispositivo"} onClick={() => groupStorageEnabled ? setConfirmDisableGroupStorage(true) : void toggleGroupStorage(true)} disabled={savingGroupStorage}>
                <span data-active={groupStorageEnabled} />
              </button>
            </div>
            <div className={`${styles.storageStatus} ${groupStorageEnabled ? styles.storageStatusActive : ""}`} role="status">
              <span>{savingGroupStorage && groupStoragePending ? "Ativando…" : groupStorageEnabled ? "Ativado" : "Desativado"}</span>
            </div>
          </div>
        </div>
        <div className={styles.readerLimit}>
          <label htmlFor="storage-limit">Limite de Armazenamento das Scans (mínimo de 10 GB)</label>
          <div className={styles.readerLimitControls}>
            <span className={styles.inputWrap}>
              <span className={styles.numberInput}>
                <MdStorage className={styles.inputIcon} aria-hidden="true" />
                <input key={storageGb >= 1_024 ? "tb" : "gb"} id="storage-limit" type="number" min={storageGb >= 1_024 ? MIN_STORAGE_GB / 1_024 : MIN_STORAGE_GB} step="1" disabled={!groupStorageEnabled || savingGroupStorage} value={storageGb >= 1_024 ? storageGb / 1_024 : storageGb} onChange={(event) => { setChangesSaved(false); setStorageGb(Number(event.target.value) * (storageGb >= 1_024 ? 1_024 : 1)); }} />
                <span className={styles.stepper}>
                  <button type="button" aria-label={`Aumentar limite em 1 ${storageGb >= 1_024 ? "TB" : "GB"}`} disabled={!groupStorageEnabled || savingGroupStorage} onClick={() => { setChangesSaved(false); setStorageGb((value) => value + (value >= 1_024 ? 1_024 : 1)); }}><RiArrowUpSLine /></button>
                  <button type="button" aria-label={`Reduzir limite em 1 ${storageGb >= 1_024 ? "TB" : "GB"}`} disabled={!groupStorageEnabled || savingGroupStorage || storageGb <= MIN_STORAGE_GB} onClick={() => { setChangesSaved(false); setStorageGb((value) => Math.max(MIN_STORAGE_GB, value - (value >= 1_024 ? 1_024 : 1))); }}><RiArrowDownSLine /></button>
                </span>
              </span>
              <span>{storageGb >= 1_024 ? "TB" : "GB"}</span>
            </span>
          </div>
          <aside className={`${styles.info} ${styles.readerInfo}`} role="note">
            <RiInformationLine aria-hidden="true" />
            <span>O limite e os arquivos pertencem a este dispositivo. O espaço é ocupado pelos arquivos recebidos pelo nó IPFS das scans.</span>
          </aside>
        </div>

        <div className={styles.usage}>
          <div className={styles.usageHeader}>
            <span>Em uso no nó</span>
            <div className={styles.usageValues}>
              <strong>
                {groupLoading
                  ? "Consultando…"
                  : displayedUsedBytes == null || displayedMaxBytes == null
                    ? "Não foi possível medir o uso"
                    : `${formatBytes(displayedUsedBytes)} de ${formatBytes(displayedMaxBytes)}`}
              </strong>
              <strong className={styles.percentage}>{groupLoading || remainingPercent == null ? "—" : `${remainingPercent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% restante`}</strong>
            </div>
          </div>
          <UsageProgress percent={displayedUsagePercent} loading={groupLoading} label="Espaço usado no nó IPFS" valueText={displayedUsagePercent == null ? "Uso indisponível" : `${formatBytes(displayedUsedBytes)} de ${formatBytes(displayedMaxBytes)}`} alwaysShowPercent />
        </div>
        {status?.storageError && <p className={styles.startupError} role="alert">Falha ao medir o armazenamento: {status.storageError}</p>}

        {message && <p className={styles.message} role="status">{message}</p>}
      </div>

      <section className={styles.readerPanel} aria-labelledby="reader-collaboration-title">
        <div className={styles.storageRow}>
          <div className={styles.collaborationCopy}>
            <h2 id="reader-collaboration-title">Armazenamento de Leitor Colaborador</h2>
          </div>
          <div className={styles.storageControls}>
            <div className={styles.switch}>
              <button type="button" className={styles.switchControl} role="switch" aria-checked={readerCollaboration} data-active={readerCollaboration} aria-label="Ativar armazenamento voluntário de capítulos lidos" onClick={() => void toggleReaderCollaboration()} disabled={savingCollaboration || (readerStatus != null && readerStatus.configuredStorageGb < MIN_COLLABORATOR_STORAGE_GB)}>
                <span data-active={readerCollaboration} />
              </button>
            </div>
            <div className={`${styles.storageStatus} ${readerCollaboration ? styles.storageStatusActive : ""}`} role="status">
              <span>{savingCollaboration && collaborationPending ? "Ativando…" : readerCollaboration ? "Ativado" : "Desativado"}</span>
            </div>
          </div>
        </div>
        <div className={styles.readerLimit}>
          <label htmlFor="collaborator-storage-limit">Limite de Armazenamento do Colaborador</label>
          <div className={styles.readerLimitControls}>
            <span className={styles.inputWrap}>
              <span className={styles.numberInput}>
                <MdStorage className={styles.inputIcon} aria-hidden="true" />
                <input key={collaboratorLimitInTerabytes ? "collaborator-tb" : "collaborator-gb"} id="collaborator-storage-limit" type="number" min={collaboratorLimitInTerabytes ? MIN_COLLABORATOR_STORAGE_GB / 1_024 : MIN_COLLABORATOR_STORAGE_GB} step="1" disabled={!readerCollaboration || savingCollaboration} value={collaboratorLimitInTerabytes ? collaboratorStorageGb / 1_024 : collaboratorStorageGb} onChange={(event) => { setChangesSaved(false); setCollaboratorStorageGb(Number(event.target.value) * (collaboratorLimitInTerabytes ? 1_024 : 1)); }} />
                <span className={styles.stepper}>
                  <button type="button" aria-label={`Aumentar limite do colaborador em 1 ${collaboratorLimitInTerabytes ? "TB" : "GB"}`} disabled={!readerCollaboration || savingCollaboration} onClick={() => { setChangesSaved(false); setCollaboratorStorageGb((value) => value + (collaboratorLimitInTerabytes ? 1_024 : 1)); }}><RiArrowUpSLine /></button>
                  <button type="button" aria-label={`Reduzir limite do colaborador em 1 ${collaboratorLimitInTerabytes ? "TB" : "GB"}`} disabled={!readerCollaboration || savingCollaboration || collaboratorStorageGb <= MIN_COLLABORATOR_STORAGE_GB} onClick={() => { setChangesSaved(false); setCollaboratorStorageGb((value) => Math.max(MIN_COLLABORATOR_STORAGE_GB, value - (collaboratorLimitInTerabytes ? 1_024 : 1))); }}><RiArrowDownSLine /></button>
                </span>
              </span>
              <span>{collaboratorLimitInTerabytes ? "TB" : "GB"}</span>
            </span>
          </div>
          <aside className={`${styles.info} ${styles.readerInfo}`} role="note">
            <RiInformationLine aria-hidden="true" />
            <span>Este espaço é exclusivo para capítulos lidos como colaborador e separado dos arquivos dos grupos.</span>
          </aside>
        </div>
        <div className={styles.usage}>
          <div className={styles.usageHeader}>
            <span>Em uso no armazenamento do leitor</span>
            <div className={styles.usageValues}>
              <strong>{formatBytes(readerUsedBytes)} de {formatBytes(readerMaxBytes)}</strong>
              <strong className={styles.percentage}>{Math.max(0, 100 - readerUsagePercent).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% restante</strong>
            </div>
          </div>
          <UsageProgress percent={readerUsagePercent} loading={readerLoading} label="Espaço usado no armazenamento do leitor" valueText={`${formatBytes(readerUsedBytes)} de ${formatBytes(readerMaxBytes)}`} alwaysShowPercent />
        </div>
      </section>
      <details className={styles.pathsPanel}>
        <summary><span>Onde os arquivos ficam armazenados?</span><RiArrowDownSLine aria-hidden="true" /></summary>
        <div className={styles.pathsContent}>
          <p>Os arquivos ficam neste computador, dentro do repositório IPFS. Não apague nem altere essas pastas enquanto o Kraken Desktop estiver aberto.</p>
          <div className={styles.pathRow}>
            <div><strong>Armazenamento das scans</strong><code>{storagePaths?.groupRepository ?? "Consultando caminho…"}</code></div>
            <button type="button" aria-label="Copiar caminho do armazenamento das scans" disabled={!storagePaths} onClick={() => storagePaths && void copyStoragePath(storagePaths.groupRepository)}><FiCopy aria-hidden="true" /> Copiar</button>
          </div>
          <div className={styles.pathRow}>
            <div><strong>Armazenamento do leitor colaborador</strong><code>{storagePaths?.collaboratorRepository ?? "Consultando caminho…"}</code></div>
            <button type="button" aria-label="Copiar caminho do armazenamento colaborativo" disabled={!storagePaths} onClick={() => storagePaths && void copyStoragePath(storagePaths.collaboratorRepository)}><FiCopy aria-hidden="true" /> Copiar</button>
          </div>
          <p className={styles.pathsNote}>O tamanho exibido inclui índices e dados internos do IPFS. Depois de uma limpeza, o uso pode não voltar exatamente a zero.</p>
        </div>
      </details>
      {restartRequired && !changesSaved && (
        <div className={styles.restartNotice} role="status">
          <span>As alterações de armazenamento serão aplicadas ao reiniciar os nós IPFS. O Kraken continuará aberto.</span>
          <button type="button" onClick={() => void restartNow()} disabled={restarting}>
            {restarting ? "Aplicando…" : "Salvar alterações"}
          </button>
        </div>
      )}
      {confirmDisableGroupStorage && (
        <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmDisableGroupStorage(false); }}>
          <section className={modalStyles.modal} role="alertdialog" aria-modal="true" aria-labelledby="disable-scan-storage-title" aria-describedby="disable-scan-storage-description">
            <span className={modalStyles.icon} aria-hidden="true"><MdStorage /></span>
            <h2 id="disable-scan-storage-title">Desativar armazenamento das scans?</h2>
            <p id="disable-scan-storage-description">Os capítulos e arquivos armazenados neste dispositivo deixarão de ficar disponíveis para os leitores enquanto o armazenamento estiver desativado.</p>
            <div className={modalStyles.actions}>
              <button className={modalStyles.secondaryButton} type="button" onClick={() => setConfirmDisableGroupStorage(false)}>Manter Ativado</button>
              <button className={modalStyles.primaryButton} type="button" onClick={() => { setConfirmDisableGroupStorage(false); void toggleGroupStorage(false); }}>Desativar Armazenamento</button>
            </div>
          </section>
        </div>
      )}
      {restarting && (
        <div className={modalStyles.backdrop}>
          <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="storage-saving-title">
            <span className={modalStyles.spinnerIcon} aria-hidden="true"><span className={modalStyles.spinner} /></span>
            <h2 id="storage-saving-title">Salvando Alterações...</h2>
          </section>
        </div>
      )}
    </section>
  );
}
