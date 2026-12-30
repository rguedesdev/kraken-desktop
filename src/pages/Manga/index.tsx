// Imports Principais
import { useEffect, useState } from "react";

// Requisições GraphQL
import { getMangaChapters, getGroupOwnerID, getMe, deleteAdminChapter, getChapterDeletionData, requestDeletion, type Chapter, type Manga as MangaData } from "../../services/graphql";

// Style Sheet CSS
import styles from "./manga.module.css";

// Icones
import { BiHash } from "react-icons/bi";
import { RiAddLine, RiQuillPenLine } from "react-icons/ri";
import { FiEdit2, FiTrash2 } from "react-icons/fi";
import { HiOutlineBookOpen } from "react-icons/hi2";

// Imagens Estáticas
import MangaPlaceholder from "../../assets/manga-placeholder.svg";
import { formatMangakaNames } from "../../shared/mangaka";
import { getIpfsStorageStatus } from "../../services/tauri";
import { removeChapterPagesFromIpfs } from "../../services/tauri";
import { useToast } from "../../context/ToastContext";
import modalStyles from "../../shared/components/modal.module.css";
import { MdStorage } from "react-icons/md";
import { LoadingScreen } from "../../shared/components/LoadingScreen";

interface MangaProps { mangaId: string; mangaData: MangaData; groupId: string; onEditManga: (requestChange: boolean) => void; onCreateChapter: (mangaID: string) => void; onNavigateStorage: () => void }
function Manga({ mangaId, mangaData, groupId, onEditManga, onCreateChapter, onNavigateStorage }: MangaProps) {
  const { showToast } = useToast();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  // Estado para guardar o manga específico filtrado do grupo
  const [manga, setManga] = useState<MangaData>(mangaData);
  const [loading, setLoading] = useState(true);
  const [canRequestChanges, setCanRequestChanges] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [chapterToDelete, setChapterToDelete] = useState<Chapter | null>(null);
  const [deletionJustification, setDeletionJustification] = useState("");
  const [mangaToRequestDelete, setMangaToRequestDelete] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);

        // Os capítulos são independentes dos metadados do manga. Uma falha nessa
        // consulta não deve fazer a obra parecer ausente da scan.
        setManga(mangaData);
        const [chaptersResult, groupResult, user] = await Promise.all([
          getMangaChapters(mangaId, groupId).then((value) => ({ value })).catch((error) => ({ error })),
          getGroupOwnerID(groupId).then((value) => ({ value })).catch((error) => ({ error })),
          getMe().catch(() => null),
        ]);
        if ("value" in chaptersResult) setChapters(chaptersResult.value ?? []);
        else {
          console.error("Erro ao buscar capítulos do manga:", chaptersResult.error);
          setChapters([]);
        }
        if ("value" in groupResult) {
          setCanRequestChanges(Boolean(user && groupResult.value === user.id));
          setIsAdmin(user?.accountType === "HADES");
        } else {
          console.error("Erro ao verificar a propriedade da scan:", groupResult.error);
          setCanRequestChanges(false);
        }
      } catch (e) {
        console.error("Erro ao buscar os mangas da scan:", e);
        setChapters([]);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [mangaId, mangaData, groupId]);

  async function handleCreateChapter() {
    try {
      const storage = await getIpfsStorageStatus();
      if (!storage.enabled) {
        setShowStorageModal(true);
        return;
      }
      onCreateChapter(mangaId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Não foi possível verificar o armazenamento local.", "error");
    }
  }

  async function handleDeleteChapter(chapter: Chapter) {
    if (!isAdmin) {
      if (deletionJustification.trim().length < 10) { showToast("Informe uma justificativa com pelo menos 10 caracteres.", "error"); return; }
      try { await requestDeletion("CHAPTER", chapter.id, deletionJustification); setChapterToDelete(null); setDeletionJustification(""); showToast("Solicitação enviada para análise administrativa.", "success"); } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao enviar a solicitação.", "error"); }
      return;
    }
    try {
      const data = await getChapterDeletionData(chapter.id);
      if (data?.pages?.length) await removeChapterPagesFromIpfs(data.pages);
      await deleteAdminChapter(chapter.id);
      setChapters((current) => current.filter((item) => item.id !== chapter.id));
      setChapterToDelete(null);
      showToast(`Capítulo ${chapter.chapterNumber} excluído.`, "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao excluir o capítulo.", "error"); }
  }

  async function handleDeleteMangaRequest() {
    if (!deletionJustification.trim() || deletionJustification.trim().length < 10) { showToast("Informe uma justificativa com pelo menos 10 caracteres.", "error"); return; }
    try { await requestDeletion("MANGA", mangaId, deletionJustification); setMangaToRequestDelete(false); setDeletionJustification(""); showToast("Solicitação enviada para análise administrativa.", "success"); } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao enviar a solicitação.", "error"); }
  }

  if (loading) return <LoadingScreen label="Carregando mangá" />;

  // Erro de parâmetro vindo do App.tsx
  if (!mangaId || !groupId) {
    return (
      <div>
        {/* <button onClick={back}>Voltar</button> */}
        <h2 style={{ color: "red" }}>Erro de Parâmetro no React:</h2>
        <p>
          mangaId recebido: <strong>{String(mangaId)}</strong>
        </p>
        <p>
          groupId recebido: <strong>{String(groupId)}</strong>
        </p>
        <p>Verifique o estado do componente pai (App.tsx).</p>
      </div>
    );
  }

  return (
    <div className={styles.mangaPage}>
      <div className={styles.mangaContainer}>
        <header className={styles.mangaHeader}>
          <img
            className={styles.mangaCover}
              src={manga.mangaCover || MangaPlaceholder}
            alt="Manga Cover"
          />
          <div className={styles.mangaHeaderTexts}>
            {/* Exibe o título real vindo do grupo */}
            <div className={styles.mangaTitleLine}>
              <h1 className={styles.mangaTitle}>{manga.title}</h1>
              {manga.isAdult && <span className={styles.adultBadge}>+18</span>}
            </div>

            <p className={styles.mangaDescription}>{manga.description}</p>

            {/* Exibe o mangaká real vindo do grupo */}
            <p className={styles.mangaAuthor}><RiQuillPenLine aria-hidden="true" /><span>{formatMangakaNames(manga.mangaka)}</span></p>
          </div>
          {canRequestChanges && <div className={styles.mangaHeaderActions}><button type="button" className={styles.editMangaButton} onClick={() => onEditManga(true)}><FiEdit2 size={16} />Editar Manga</button><button type="button" data-variant="danger" className={styles.deleteMangaRequestButton} aria-label="Solicitar exclusão da obra" title="Solicitar exclusão da obra" onClick={() => setMangaToRequestDelete(true)}><FiTrash2 aria-hidden="true" /></button></div>}
        </header>
        {/* <button className={styles.backBtn} onClick={back} disabled={loading}>
          Voltar
        </button> */}

        <div className={styles.chaptersSectionHeader}>
          <div className={styles.chaptersHeading}><span className={styles.chaptersIcon}><HiOutlineBookOpen aria-hidden="true" /></span><h1 className={styles.chaptersTitle}>Capítulos Traduzidos</h1></div>
          <button className={styles.createChapterBtn} type="button" onClick={() => void handleCreateChapter()}>
            <RiAddLine size={18} />
              <span>Criar Capítulo</span>
          </button>
        </div>

        {chapters && chapters.length ? (
          <div className={styles.chapterList}>{chapters.map((c) => (
            <div className={styles.chapterCard} key={c.id}>
              <BiHash size={20} />
              <span>
                Capítulo {c.chapterNumber} • {c.chapterTitle}
              </span>
              {(isAdmin || canRequestChanges) && <button type="button" data-variant="danger" className={styles.deleteChapterButton} aria-label={isAdmin ? `Excluir capítulo ${c.chapterNumber}` : `Solicitar exclusão do capítulo ${c.chapterNumber}`} title={isAdmin ? "Excluir capítulo" : "Solicitar exclusão do capítulo"} onClick={() => { setDeletionJustification(""); setChapterToDelete(c); }}><FiTrash2 aria-hidden="true" /></button>}
            </div>
          ))}</div>
        ) : (
          <section className={styles.emptyChapters} aria-labelledby="empty-chapters-title">
            <span className={styles.emptyChaptersIcon} aria-hidden="true"><HiOutlineBookOpen /></span>
            <div className={styles.emptyChaptersCopy}>
              <h2 id="empty-chapters-title">Nenhum capítulo cadastrado</h2>
              <p>Esta obra ainda não tem capítulos publicados por esta scan.</p>
            </div>
          </section>
        )}

      </div>
      {showStorageModal && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowStorageModal(false); }}>
        <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="chapter-storage-required-title" aria-describedby="chapter-storage-required-description">
          <span className={modalStyles.icon} aria-hidden="true"><MdStorage /></span>
          <h2 id="chapter-storage-required-title">Armazenamento das scans desativado</h2>
          <p id="chapter-storage-required-description">Ative o armazenamento das scans para criar capítulos desta obra.</p>
          <div className={modalStyles.actions}>
            <button className={modalStyles.secondaryButton} type="button" onClick={() => setShowStorageModal(false)}>Agora não</button>
            <button className={modalStyles.primaryButton} type="button" onClick={() => { setShowStorageModal(false); onNavigateStorage(); }}>Ir para armazenamento</button>
          </div>
        </section>
      </div>}
      {chapterToDelete && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setChapterToDelete(null); }}>
        <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="delete-chapter-title" aria-describedby="delete-chapter-description">
          <span className={modalStyles.icon} aria-hidden="true">⚠</span>
          <h2 id="delete-chapter-title">{isAdmin ? "Excluir capítulo?" : "Solicitar exclusão do capítulo?"}</h2>
          <p id="delete-chapter-description">{isAdmin ? `O capítulo ${chapterToDelete.chapterNumber} será excluído permanentemente. Essa ação não pode ser desfeita.` : "A solicitação será enviada ao administrador para aprovação."}</p>
          {!isAdmin && <textarea className={modalStyles.reasonInput} value={deletionJustification} onChange={(event) => setDeletionJustification(event.target.value)} maxLength={2000} minLength={10} placeholder="Justifique a exclusão…" aria-label="Justificativa da exclusão" />}
          <div className={modalStyles.actions}>
            <button className={modalStyles.secondaryButton} type="button" onClick={() => setChapterToDelete(null)}>Cancelar</button>
            <button className={isAdmin ? modalStyles.deleteConfirmButton : modalStyles.primaryButton} data-variant={isAdmin ? "danger" : undefined} type="button" onClick={() => void handleDeleteChapter(chapterToDelete)}>{isAdmin ? "Excluir capítulo" : "Enviar solicitação"}</button>
          </div>
        </section>
      </div>}
      {mangaToRequestDelete && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMangaToRequestDelete(false); }}><section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="request-manga-delete-title"><span className={modalStyles.icon} aria-hidden="true"><FiTrash2 /></span><h2 id="request-manga-delete-title">Solicitar exclusão da obra?</h2><p>A obra e todos os seus capítulos serão encaminhados ao administrador para aprovação.</p><textarea className={modalStyles.reasonInput} value={deletionJustification} onChange={(event) => setDeletionJustification(event.target.value)} maxLength={2000} minLength={10} placeholder="Justifique a exclusão…" aria-label="Justificativa da exclusão" /><div className={modalStyles.actions}><button className={modalStyles.secondaryButton} type="button" onClick={() => setMangaToRequestDelete(false)}>Cancelar</button><button className={modalStyles.primaryButton} type="button" onClick={() => void handleDeleteMangaRequest()}>Enviar solicitação</button></div></section></div>}
    </div>
  );
}

export default Manga;
