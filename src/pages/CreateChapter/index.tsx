// Imports Principais
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { chapterSchema } from "../../shared/validation";
import type { z } from "zod";
import { assertScanStorageEnabled, uploadFolder } from "../../services/tauri";
import { useToast } from "../../context/ToastContext";
import { open } from "@tauri-apps/plugin-dialog"; // 👈 Importa o gerenciador de janelas nativas

// Requisições GraphQL
import { createChapter } from "../../services/graphql";

// Style Sheet CSS
import styles from "./createchapter.module.css";
import modalStyles from "../../shared/components/modal.module.css";
import { MdTitle } from "react-icons/md";
import { BiHash } from "react-icons/bi";
import { LuBookOpen, LuFolderOpen } from "react-icons/lu";
import BatchImport from "./BatchImport";

interface CreateChapterProps { mangaID: string; groupID: string; back: () => void }
type ChapterValues = z.infer<typeof chapterSchema>;

function CreateChapter({ mangaID, groupID, back }: CreateChapterProps) {
  const { showToast } = useToast();
  const { register, handleSubmit, setValue, watch, control, formState: { errors } } = useForm<ChapterValues>({
    resolver: zodResolver(chapterSchema), mode: "onTouched",
    defaultValues: { folder: "", chapterNumber: "", chapterTitle: "", chapterType: "MAIN" },
  });
  const folder = watch("folder");
  const folderParts = folder.split(/[\\/]/).filter(Boolean);
  const folderName = folderParts.at(-1) ?? folder;
  const folderParent = folder.replace(/[\\/][^\\/]*[\\/]*$/, "") || "/";
  const [loading, setLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ completed: number; total: number; fileName: string; stage: string } | null>(null);
  const [operationMessage, setOperationMessage] = useState("");
  const [operationError, setOperationError] = useState("");
  const [mode, setMode] = useState<"single" | "batch">("single");

  // 👈 Função para abrir a janela nativa de seleção de pasta
  async function handleSelectFolder() {
    try {
      const selected = await open({
        directory: true, // 👈 Força a selecionar apenas pastas, não arquivos individuais
        multiple: false, // Não precisa selecionar mais de uma pasta por vez
        title: "Selecione a pasta do capítulo",
      });

      // Se o usuário não cancelou a janela, joga o caminho no estado 'folder'
      if (selected && typeof selected === "string") {
        setValue("folder", selected, { shouldValidate: true, shouldDirty: true });
      }
    } catch (err) {
      console.error("Erro ao abrir seletor de pastas:", err);
    }
  }

  async function handleSend(values: ChapterValues) {
    setLoading(true);
    setUploadProgress(null);
    setOperationError("");
    setOperationMessage("Preparando o envio do capítulo…");
    let stage = "enviar as páginas para IPFS e Telegram";
    try {
      await assertScanStorageEnabled();
      const uploaded = await uploadFolder(folder, (progress) => {
        setUploadProgress(progress);
        const currentImage = progress.stage === "completed"
          ? progress.completed
          : Math.min(progress.completed + 1, progress.total);
        const message = progress.stage === "completed"
          ? `Imagem ${currentImage} de ${progress.total} enviada.`
          : progress.stage === "failed"
            ? `Falha ao enviar imagem ${currentImage}: ${progress.fileName}.`
            : progress.stage === "ipfs"
              ? `Adicionando imagem ${currentImage} de ${progress.total} ao IPFS: ${progress.fileName}…`
              : `Enviando cópia de reserva ${currentImage} de ${progress.total}: ${progress.fileName}…`;
        setOperationMessage(message);
      });

      stage = "publicar o capítulo no backend";
      setOperationMessage("Páginas enviadas. Publicando capítulo no banco de dados…");
      await createChapter({
        manga: mangaID,
        group: groupID,
        chapterNumber: Number(values.chapterNumber),
        chapterTitle: values.chapterTitle,
        chapterType: values.chapterType,
        pages: uploaded.map((x) => x.cid),
        telegramPages: uploaded.map((x) => x.telegramUrl),
      });
      showToast("Capítulo criado com sucesso!", "success");
      back();
    } catch (e) {
      console.error(`Falha ao ${stage}:`, e);
      const reason = e instanceof Error ? e.message : typeof e === "string" ? e : "Falha inesperada.";
      setOperationError(reason.startsWith("※ ") ? reason : `Falha ao ${stage}: ${reason}`);
      setOperationMessage("");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.createChapterPage}>
      <div className={styles.createChapterContainer}>
        {/* <button className={styles.backBtn} onClick={back} disabled={loading}>
          Voltar
        </button> */}

        <header className={styles.chapterHeader}><span className={styles.chapterHeaderIcon}><LuBookOpen aria-hidden="true" /></span><div><h1 className={styles.createChapterTitle}>Criar Capítulo</h1><p>Publique um capítulo individual ou importe uma obra completa.</p></div></header>

        <div className={`${styles.modeTabs} ${mode === "batch" ? styles.modeTabsBatch : ""}`} role="tablist" aria-label="Modo de publicação">
          <button type="button" role="tab" aria-selected={mode === "single"} className={mode === "single" ? styles.activeTab : ""} onClick={() => setMode("single")} disabled={loading}>Capítulo individual</button>
          <button type="button" role="tab" aria-selected={mode === "batch"} className={mode === "batch" ? styles.activeTab : ""} onClick={() => setMode("batch")} disabled={loading}>Importar Pasta da Obra</button>
        </div>

        {mode === "single" ? <form className={styles.createChapterForm} autoComplete="off" noValidate onSubmit={handleSubmit(handleSend)}>
          <div className={styles.inputsContainer}>
            <div className={styles.inputsLineOne}>
              <div className={styles.fieldWrapper}>
                <label className={styles.fieldLabel}>Título</label>
                <div className={styles.inputRelativeContainer}>
                  <input
                    className={styles.createChapterInput}
                    type="text"
                    placeholder="Título do capítulo"
                    disabled={loading}
                    autoComplete="off"
                    {...register("chapterTitle")}
                  />
                  <div className={styles.iconContainer}>
                    <MdTitle size={20} />
                  </div>
                </div>
                <p className={styles.helpText} role={errors.chapterTitle ? "alert" : undefined}>{errors.chapterTitle?.message ?? "※ Opcional"}</p>
              </div>

              <div className={styles.fieldWrapper}>
                <label className={styles.fieldLabel}>Nº do Capítulo</label>
                <div className={styles.inputRelativeContainer}>
                  <input
                    className={styles.createChapterInput}
                    type="text"
                    placeholder="Exemplo: 09"
                    disabled={loading}
                    inputMode="decimal"
                    autoComplete="off"
                    aria-invalid={Boolean(errors.chapterNumber)}
                    {...register("chapterNumber")}
                  />
                  <div className={styles.iconContainer}>
                    <BiHash size={20} />
                  </div>
                </div>
                <p className={styles.helpText} role={errors.chapterNumber ? "alert" : undefined}>{errors.chapterNumber?.message ?? ""}</p>
              </div>
            </div>

            <fieldset className={`${styles.fieldWrapper} ${styles.typeFieldset}`}>
              <legend className={styles.fieldLabel}>Tipo do capítulo</legend>
              <Controller control={control} name="chapterType" render={({ field }) => <div className={styles.typeOptions} role="radiogroup" aria-label="Tipo do capítulo">{[{ value: "MAIN", label: "Principal" }, { value: "EXTRA", label: "Extra" }, { value: "SPECIAL", label: "Especial" }, { value: "ONESHOT", label: "Oneshot" }].map((option) => <button key={option.value} type="button" className={`${styles.typeOption} ${field.value === option.value ? styles.typeOptionSelected : ""}`} aria-pressed={field.value === option.value} onClick={() => field.onChange(option.value)} disabled={loading}>{option.label}</button>)}</div>} />
              <p className={styles.helpText}>※ Somente capítulos principais inteiros avançam o progresso.</p>
            </fieldset>

            <fieldset className={`${styles.fieldWrapper} ${styles.folderFieldset}`}>
              <legend className={styles.fieldLabel}>Caminho das Páginas</legend>
              <div className={styles.folderPicker}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={handleSelectFolder}
                  disabled={loading}
                >
                  <LuFolderOpen />
                  {folder ? "Alterar Pasta do Capítulo" : "Selecionar Pasta do Capítulo"}
                </button>
                {folder && <div className={styles.selectedFolder} title={folder} aria-label={`Pasta selecionada: ${folder}`}>
                  <LuFolderOpen className={styles.selectedFolderIcon} aria-hidden="true" />
                  <span className={styles.selectedFolderText}>
                    <strong>{folderName}</strong>
                    <small>{folderParent}</small>
                  </span>
                </div>}
              </div>
              <p className={styles.helpText} role={errors.folder ? "alert" : undefined}>
                {errors.folder?.message ?? "※ Selecione a pasta onde estão as imagens do capítulo"}
              </p>
            </fieldset>
          </div>

          <button className={styles.createBtn} disabled={loading}>
            {loading ? "Salvando capítulo…" : "Criar capítulo"}
          </button>
          {loading && <div className={modalStyles.backdrop}>
            <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="chapter-upload-title" aria-describedby="chapter-upload-description">
              <span className={modalStyles.spinnerIcon} aria-hidden="true"><span className={modalStyles.spinner} /></span>
              <h2 id="chapter-upload-title">Criando capítulo</h2>
              <p id="chapter-upload-description">{operationMessage || "Preparando o envio do capítulo…"}</p>
              <div className={styles.modalUploadProgress}>
                <div className={styles.uploadProgressTrack} role="progressbar" aria-label="Progresso do envio das páginas" aria-valuemin={0} aria-valuemax={uploadProgress?.total ?? 100} aria-valuenow={uploadProgress ? uploadProgress.completed : undefined} aria-valuetext={operationMessage}>
                  {uploadProgress && <span className={styles.uploadProgressFill} style={{ width: `${uploadProgress.total ? Math.min(100, uploadProgress.completed / uploadProgress.total * 100) : 0}%` }} />}
                </div>
                {uploadProgress && <small className={styles.uploadProgressMeta}>
                  <span>{uploadProgress.completed} de {uploadProgress.total} imagens enviadas</span>
                  <strong>{uploadProgress.total ? Math.min(100, Math.floor(uploadProgress.completed / uploadProgress.total * 100)) : 0}%</strong>
                </small>}
              </div>
            </section>
          </div>}
          {operationError && <p className={styles.uploadError} role="alert">{operationError}</p>}
        </form> : <BatchImport mangaID={mangaID} groupID={groupID} />}
      </div>
    </div>
  );
}

export default CreateChapter;
