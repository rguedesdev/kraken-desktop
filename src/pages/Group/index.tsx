import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { getGroup, findGroupTeamCandidates, removeGroupTeamMember, setGroupTeamMember, type Group as GroupData, type Manga as MangaData, type GroupTeamCandidate, type GroupTeamMember, type GroupTeamRole } from "../../services/graphql";
import { useToast } from "../../context/ToastContext";
import { assertScanStorageEnabled } from "../../services/tauri";
import modalStyles from "../../shared/components/modal.module.css";

// Style Sheet CSS
import styles from "./group.module.css";

// Ícones (Adicionei baseado no seu bloco de código)
import { GiEvilBook } from "react-icons/gi";
import { RiQuillPenLine } from "react-icons/ri";
import { FiEdit2, FiMapPin } from "react-icons/fi";
import { RiAddLine } from "react-icons/ri";
import { FiCheck, FiSearch, FiTrash2, FiUserPlus } from "react-icons/fi";
import { MdOutlineGroups } from "react-icons/md";
import { HiOutlineBookOpen } from "react-icons/hi2";

// Imagens Estáticas
import GroupPlaceholder from "../../assets/group-placeholder.svg";
import MangaPlaceholder from "../../assets/manga-placeholder.svg";
import { formatMangakaNames } from "../../shared/mangaka";
import { teamSearchSchema } from "../../shared/validation";
import { MdStorage } from "react-icons/md";
import AppSelect from "../../shared/components/AppSelect";
import { LoadingScreen } from "../../shared/components/LoadingScreen";
import CountryFlag from "../../shared/components/CountryFlag";

interface GroupProps { groupId: string; onSelectManga: (manga: MangaData, groupID: string) => void; onEditGroup: (groupID: string) => void; onAddManga: (groupID: string) => void; onNavigateStorage: () => void }
function Group({ groupId, onSelectManga, onEditGroup, onAddManga, onNavigateStorage }: GroupProps) {
  const { showToast } = useToast();
  const [group, setGroup] = useState<GroupData | null>(null);
  const [loading, setLoading] = useState(true);
  const [teamMembers, setTeamMembers] = useState<GroupTeamMember[]>([]);
  const [teamCandidates, setTeamCandidates] = useState<GroupTeamCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<GroupTeamCandidate | null>(null);
  const { register, handleSubmit, watch, formState: { errors } } = useForm<z.input<typeof teamSearchSchema>, unknown, z.output<typeof teamSearchSchema>>({ resolver: zodResolver(teamSearchSchema), defaultValues: { memberSearch: "" }, mode: "onSubmit" });
  const memberSearch = watch("memberSearch", "");
  const [newMemberRole, setNewMemberRole] = useState<GroupTeamRole>("TRANSLATOR");
  const [teamBusy, setTeamBusy] = useState(false);
  const [busyMemberID, setBusyMemberID] = useState("");
  const [editingMemberID, setEditingMemberID] = useState("");
  const [teamMessage, setTeamMessage] = useState("");
  const [teamError, setTeamError] = useState("");
  const [showStorageModal, setShowStorageModal] = useState(false);
  const roleLabels: Record<GroupTeamRole, string> = { TRANSLATOR: "Tradutor", REVIEWER: "Revisor", EDITOR: "Editor", UPLOADER: "Uploader", REDRAWER: "Redrawer", CLEANER: "Cleaner", RAW_PROVIDER: "Raw Provider" };

  useEffect(() => {
    async function load() {
      try {
        const data = await getGroup(groupId);
        setGroup(data);
        setTeamMembers(data.teamMembers ?? []);
      } catch (e) {
        console.error(e);
        setGroup(null);
      } finally {
        setLoading(false);
      }
    }

    if (groupId) {
      load();
    }
  }, [groupId]);

  if (loading) return <LoadingScreen label="Carregando grupo" />;
  if (!group) return <div>Grupo não encontrado</div>;

  async function handleAddManga() {
    try {
      await assertScanStorageEnabled();
      onAddManga(groupId);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Ative o armazenamento")) {
        setShowStorageModal(true);
        return;
      }
      showToast(error instanceof Error ? error.message : "Não foi possível verificar o armazenamento local.", "error");
    }
  }

  async function searchTeamMembers(values: z.output<typeof teamSearchSchema>) {
    if (teamBusy) return;
    setTeamBusy(true);
    setTeamError("");
    setTeamMessage("");
    setTeamCandidates([]);
    setSelectedCandidate(null);
    try {
      const candidates = await findGroupTeamCandidates(groupId, values.memberSearch);
      setTeamCandidates(candidates);
      if (!candidates.length) setTeamMessage("Nenhuma conta encontrada para essa busca.");
    } catch (error) {
      setTeamError(error instanceof Error ? error.message : "Não foi possível buscar contas.");
    } finally {
      setTeamBusy(false);
    }
  }

  async function addTeamMember(candidate: GroupTeamCandidate) {
    if (teamBusy) return;
    setTeamBusy(true);
    setTeamError("");
    setTeamMessage("");
    try {
      const saved = await setGroupTeamMember(groupId, candidate.id, newMemberRole);
      setTeamMembers((current) => current.some((item) => item.userID === saved.userID)
        ? current.map((item) => item.userID === saved.userID ? saved : item)
        : [...current, saved]);
      setTeamCandidates((current) => current.filter((item) => item.id !== candidate.id));
      setSelectedCandidate(null);
      setEditingMemberID("");
      showToast(`${saved.name} foi adicionado à equipe como ${roleLabels[saved.role].toLocaleLowerCase("pt-BR")}.`, "success");
    } catch (error) {
      setTeamError(error instanceof Error ? error.message : "Não foi possível adicionar o membro.");
    } finally {
      setTeamBusy(false);
    }
  }

  async function changeMemberRole(member: GroupTeamMember, role: GroupTeamRole) {
    if (busyMemberID) return;
    if (member.role === role) {
      setEditingMemberID("");
      return;
    }
    setBusyMemberID(member.userID);
    setTeamError("");
    setTeamMessage("");
    try {
      const saved = await setGroupTeamMember(groupId, member.userID, role);
      setTeamMembers((current) => current.map((item) => item.userID === saved.userID ? saved : item));
      setEditingMemberID("");
      showToast(`Função de ${saved.name} atualizada para ${roleLabels[role].toLocaleLowerCase("pt-BR")}.`, "success");
    } catch (error) {
      setTeamError(error instanceof Error ? error.message : "Não foi possível atualizar a função.");
    } finally {
      setBusyMemberID("");
    }
  }

  async function removeTeamMember(member: GroupTeamMember) {
    if (busyMemberID) return;
    setBusyMemberID(member.userID);
    setTeamError("");
    setTeamMessage("");
    try {
      await removeGroupTeamMember(groupId, member.userID);
      setTeamMembers((current) => current.filter((item) => item.userID !== member.userID));
      showToast(`${member.name} foi removido da equipe.`, "success");
    } catch (error) {
      setTeamError(error instanceof Error ? error.message : "Não foi possível remover o membro.");
    } finally {
      setBusyMemberID("");
    }
  }

  return (
    <div className={styles.groupPage}>
      <div className={styles.groupContainer}>
        <div className={styles.groupHeader}>
          <img
            className={styles.profileImage}
            src={group.groupImage || GroupPlaceholder}
            alt="Profile Image"
          />
          <div className={styles.groupHeaderTexts}>
            <h1 className={styles.name}>{group.name}</h1>
            <span className={styles.groupCountry}><FiMapPin aria-hidden="true" /><span><CountryFlag code={group.countryCode} title={group.country} /> {group.country}</span></span>
            <p className={styles.groupDescription}>{group.description}</p>
          </div>
          <button className={styles.editGroupButton} type="button" onClick={() => onEditGroup(group.id)}>
            <FiEdit2 size={16} />
            Editar informações
          </button>
        </div>

        <section className={styles.teamSection} aria-labelledby="team-title">
          <div className={styles.teamHeading}>
            <div><h2 id="team-title"><MdOutlineGroups aria-hidden="true" /> Equipe da Scan</h2><p>Adicione colaboradores e defina a função de cada pessoa.</p></div>
            <span className={styles.teamCount}>{teamMembers.length} {teamMembers.length === 1 ? "membro" : "membros"}</span>
          </div>
          <form className={styles.teamAddForm} autoComplete="off" noValidate onSubmit={handleSubmit(searchTeamMembers)}>
            <label>Username ou email<input type="text" aria-invalid={Boolean(errors.memberSearch)} {...register("memberSearch")} onChange={(event) => { register("memberSearch").onChange(event); setTeamCandidates([]); setSelectedCandidate(null); setTeamMessage(""); }} placeholder="Ex.: usuario123 ou pessoa@email.com" /></label>
            {errors.memberSearch && <small role="alert">{errors.memberSearch.message}</small>}
            <button type="submit" disabled={teamBusy || memberSearch.trim().length < 2}><FiSearch aria-hidden="true" />{teamBusy ? "Buscando…" : "Buscar Contas"}</button>
          </form>
          {teamError && <p className={styles.teamError} role="alert">{teamError}</p>}
          {teamMessage && <p className={styles.teamMessage} role="status">{teamMessage}</p>}
          {teamCandidates.length > 0 && <div className={styles.teamSearchResults} aria-label="Resultados da busca">
            {teamCandidates.map((candidate) => <div className={`${styles.teamCandidate} ${selectedCandidate?.id === candidate.id ? styles.teamCandidateSelected : ""}`} key={candidate.id}>
              {candidate.profilePicture ? <img src={candidate.profilePicture} alt="" /> : <span className={styles.teamAvatar}>{candidate.name.slice(0, 1).toLocaleUpperCase("pt-BR")}</span>}
              <span className={styles.memberIdentity}><strong>{candidate.name}</strong><small>@{candidate.username}</small></span>
              <button type="button" className={styles.candidateSelect} aria-pressed={selectedCandidate?.id === candidate.id} onClick={() => { setSelectedCandidate(candidate); setTeamError(""); setTeamMessage(""); }}><FiCheck aria-hidden="true" />{selectedCandidate?.id === candidate.id ? "Selecionado" : "Selecionar"}</button>
            </div>)}
          </div>}
          {selectedCandidate && <div className={styles.teamSelection}>
            <div className={styles.selectedCandidate}>
              {selectedCandidate.profilePicture ? <img src={selectedCandidate.profilePicture} alt="" /> : <span className={styles.teamAvatar}>{selectedCandidate.name.slice(0, 1).toLocaleUpperCase("pt-BR")}</span>}
              <span className={styles.memberIdentity}><small>Pessoa selecionada</small><strong>{selectedCandidate.name}</strong><small>@{selectedCandidate.username}</small></span>
            </div>
            <label className={styles.newMemberRole}>Função na scan<AppSelect ariaLabel="Função na scan" value={newMemberRole} onChange={(value) => setNewMemberRole(value as GroupTeamRole)} options={[{ value: "TRANSLATOR", label: "Tradutor" }, { value: "REVIEWER", label: "Revisor" }, { value: "EDITOR", label: "Editor" }, { value: "UPLOADER", label: "Uploader" }, { value: "REDRAWER", label: "Redrawer" }, { value: "CLEANER", label: "Cleaner" }, { value: "RAW_PROVIDER", label: "Raw Provider" }]} /></label>
            <button type="button" className={styles.confirmTeamMember} disabled={teamBusy} onClick={() => void addTeamMember(selectedCandidate)}><FiUserPlus aria-hidden="true" />{teamBusy ? "Adicionando…" : "Adicionar à Equipe"}</button>
          </div>}
          {teamMembers.length ? <div className={styles.teamList}>{teamMembers.map((member) => <div className={styles.teamMember} key={member.userID}>
            {member.profilePicture ? <img src={member.profilePicture} alt="" /> : <span className={styles.teamAvatar}>{member.name.slice(0, 1).toLocaleUpperCase("pt-BR")}</span>}
            <span className={styles.memberIdentity}><strong>{member.name}</strong><small>@{member.username}</small></span>
            {editingMemberID === member.userID
              ? <label className={styles.memberRole}><span className={styles.visuallyHidden}>Função de {member.name}</span><AppSelect ariaLabel={`Função de ${member.name}`} value={member.role} disabled={busyMemberID === member.userID} onChange={(value) => void changeMemberRole(member, value as GroupTeamRole)} options={[{ value: "TRANSLATOR", label: "Tradutor" }, { value: "REVIEWER", label: "Revisor" }, { value: "EDITOR", label: "Editor" }, { value: "UPLOADER", label: "Uploader" }, { value: "REDRAWER", label: "Redrawer" }, { value: "CLEANER", label: "Cleaner" }, { value: "RAW_PROVIDER", label: "Raw Provider" }]} /></label>
              : <div className={styles.memberRoleSummary}><span>{roleLabels[member.role]}</span><button type="button" aria-label={`Editar função de ${member.name}`} title="Editar função" disabled={Boolean(busyMemberID)} onClick={() => { setEditingMemberID(member.userID); setTeamError(""); setTeamMessage(""); }}><FiEdit2 aria-hidden="true" /></button></div>}
            <button className={styles.removeMember} data-variant="danger" type="button" aria-label={`Remover ${member.name} da equipe`} title="Remover da equipe" disabled={Boolean(busyMemberID)} onClick={() => void removeTeamMember(member)}><FiTrash2 aria-hidden="true" /></button>
          </div>)}</div> : <p className={styles.teamEmpty}>Esta scan ainda não tem colaboradores cadastrados.</p>}
          {teamMembers.length > 1 && <hr className={styles.hrFaded} />}
        </section>

        <div className={styles.mangasSectionHeader}>
          <div className={styles.mangasHeading}><span className={styles.mangasIcon}><HiOutlineBookOpen aria-hidden="true" /></span><h2 className={styles.mangasTitle}>Mangas</h2></div>
          <button className={styles.addMangaButton} type="button" onClick={() => void handleAddManga()}>
            <RiAddLine size={18} />
            Adicionar manga
          </button>
        </div>

        {/* Inserido o seu layout customizado de cards aqui dentro do Grid */}
        <div className={styles.mangasGrid}>
          {group.mangas?.length ? (
            group.mangas.map((manga) => (
              <div
                key={manga.id}
                role="button"
                tabIndex={0}
                className={styles.cardLink}
                onClick={() => onSelectManga(manga, groupId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    onSelectManga(manga, groupId);
                  }
                }}
                style={{ cursor: "pointer" }} // Garante o feedback visual de clique
              >
                <article className={styles.mangaCard}>
                  <figure>
                    <div className={styles.mangaWraper}>
                      <img
                        className={styles.mangaCover}
                        src={manga.mangaCover || MangaPlaceholder}
                        alt="Manga Cover"
                      />
                    </div>

                    <figcaption className={styles.mangaInfo}>
                      <div className={styles.mangaInfoLine}>
                        <GiEvilBook size={16} />
                        <span>{manga.title}</span>
                      </div>

                      <hr className={styles.hrFaded} />

                      <div className={styles.mangaInfoLine}>
                        <RiQuillPenLine size={16} />
                        <span>{formatMangakaNames(manga.mangaka)}</span>
                      </div>
                    </figcaption>
                  </figure>
                </article>
              </div>
            ))
          ) : (
            <div className={styles.mangasEmptyState} role="status">
              <span className={styles.mangasEmptyIcon} aria-hidden="true"><GiEvilBook /></span>
              <div className={styles.mangasEmptyCopy}>
                <strong>Nenhuma obra adicionada</strong>
                <p>Nenhum manga encontrado neste grupo.</p>
              </div>
            </div>
          )}
        </div>
      </div>
      {showStorageModal && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowStorageModal(false); }}>
        <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="group-storage-required-title" aria-describedby="group-storage-required-description">
          <span className={modalStyles.icon} aria-hidden="true"><MdStorage /></span>
          <h2 id="group-storage-required-title">Armazenamento das scans desativado</h2>
          <p id="group-storage-required-description">Ative o armazenamento das scans para adicionar mangas a este grupo.</p>
          <div className={modalStyles.actions}>
            <button className={modalStyles.secondaryButton} type="button" onClick={() => setShowStorageModal(false)}>Agora não</button>
            <button className={modalStyles.primaryButton} type="button" onClick={() => { setShowStorageModal(false); onNavigateStorage(); }}>Ir para armazenamento</button>
          </div>
        </section>
      </div>}
    </div>
  );
}

export default Group;
