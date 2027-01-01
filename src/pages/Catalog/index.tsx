import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { FiInfo } from "react-icons/fi";
import { VscArrowSwap } from "react-icons/vsc";
import { HiOutlineBookOpen } from "react-icons/hi2";

import {
  addMangaToGroup,
  createManga,
  createMangaChangeRequest,
  discardImage,
  getJikanManga,
  getMe,
  searchJikanMangas,
  searchMangas,
  uploadImage,
  type Group,
  type JikanMangaCandidate,
  type Manga,
  type Trackers,
  type UploadedMedia,
} from "../../services/graphql";
import styles from "../admin.module.css";
import { useObjectUrl } from "../../hooks/useObjectUrl";
import { catalogFormSchema, catalogMangaSchema } from "../../shared/validation";
import { assertScanStorageEnabled, getIpfsStorageStatus } from "../../services/tauri";
import { formatMangakaNames } from "../../shared/mangaka";
import MangaPlaceholder from "../../assets/manga-placeholder.svg";
import CountryFlag from "../../shared/components/CountryFlag";

type TrackerForm = Required<Record<keyof Trackers, string>>;
type CatalogFormInput = z.input<typeof catalogFormSchema>;
type CatalogFormValues = z.output<typeof catalogFormSchema>;
const EMPTY_TRACKERS: TrackerForm = { myanimelist: "", anilist: "", animeplanet: "", anidb: "" };
const FALLBACK_DEMOGRAPHIC_OPTIONS = ["Shounen", "Shoujo", "Seinen", "Josei", "Yaoi", "Yuri", "Hentai"];

function trackerForm(values?: Trackers | null): TrackerForm {
  return Object.fromEntries(
    Object.keys(EMPTY_TRACKERS).map((key) => [key, values?.[key as keyof Trackers] ?? ""]),
  ) as TrackerForm;
}

export default function Catalog({ initialGroupID, initialMangaID, initialRequestChange, onBackToCatalog, onNavigateGroup }: { initialGroupID?: string; initialMangaID?: string; initialRequestChange?: boolean; onBackToCatalog: () => void; onNavigateGroup: (groupID: string) => void }) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupID, setGroupID] = useState(initialGroupID ?? "");
  const [title, setTitle] = useState("");
  const [results, setResults] = useState<Manga[]>([]);
  const [jikanResults, setJikanResults] = useState<JikanMangaCandidate[]>([]);
  const [externalState, setExternalState] = useState<"idle" | "loading" | "results" | "empty" | "error">("idle");
  const [localBypassed, setLocalBypassed] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [selectedMalId, setSelectedMalId] = useState<number | null>(null);
  const [translationLanguage, setTranslationLanguage] = useState("Português");
  const [searching, setSearching] = useState(false);
  const [loadingJikanDetails, setLoadingJikanDetails] = useState(false);
  const [editing, setEditing] = useState<Manga | null>(null);
  const [requestingChange, setRequestingChange] = useState(false);
  const [demographicOptions, setDemographicOptions] = useState<string[]>([]);
  const [cover, setCover] = useState<File | null>(null);
  const coverPreview = useObjectUrl(cover);
  const [message, setMessage] = useState("");
  const [submittedRequestTitle, setSubmittedRequestTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanStorageEnabled, setScanStorageEnabled] = useState<boolean | null>(null);
  const { register, handleSubmit, reset, setValue, getValues, watch, formState: { errors } } = useForm<CatalogFormInput, unknown, CatalogFormValues>({
    resolver: zodResolver(catalogFormSchema),
    defaultValues: { title: "", description: "", mangaka: "", genders: "", demographics: [], aliases: "", trackers: EMPTY_TRACKERS, isAdult: false },
    mode: "onSubmit",
  });
  const catalogForm = watch();
  const selectedGroup = groups.find((group) => group.id === groupID);

  useEffect(() => {
    if (selectedGroup?.translationLanguage) setTranslationLanguage(selectedGroup.translationLanguage);
  }, [selectedGroup?.translationLanguage]);

  async function reloadGroups() {
    const user = await getMe();
    setGroups(user.groups ?? []);
  }

  useEffect(() => {
    getMe().then((user) => {
      setGroups(user.groups ?? []);
      setGroupID(initialGroupID ?? "");
      if (initialMangaID) {
        const manga = user.groups?.find((group) => group.id === initialGroupID)?.mangas?.find((item) => item.id === initialMangaID);
        if (manga) {
          beginRequest(manga);
        } else setMessage("Este manga não está relacionado ao grupo selecionado.");
      } else {
        setEditing(null);
        setRequestingChange(false);
        setManualMode(false);
        setSelectedMalId(null);
        setMessage("");
      }
    }).catch((error: Error) => setMessage(error.message));
  }, [initialGroupID, initialMangaID, initialRequestChange]);

  useEffect(() => {
    let active = true;
    getIpfsStorageStatus().then((status) => {
      if (active) setScanStorageEnabled(status.enabled);
    }).catch(() => {
      if (active) setScanStorageEnabled(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (title.trim().length < 2) {
      setSearching(false);
      setExternalState("idle");
      return () => { cancelled = true; };
    }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      let externalAttempted = false;
      try {
        const local = await searchMangas(title);
        if (cancelled) return;
        setResults(local);
        if (local.length && !localBypassed) {
          setJikanResults([]);
          setExternalState("idle");
          if (!editing) {
            setSelectedMalId(null);
            setManualMode(false);
          }
        } else {
          externalAttempted = true;
          setExternalState("loading");
          const external = await searchJikanMangas(title);
          if (cancelled) return;
          setJikanResults(external);
          setExternalState(external.length ? "results" : "empty");
        }
      }
      catch (error) {
        if (cancelled) return;
        setJikanResults([]);
        setExternalState(externalAttempted ? "error" : "idle");
        setMessage(error instanceof Error ? `${externalAttempted ? "Consulta externa indisponível" : "Falha ao consultar o catálogo local"}: ${error.message}` : "Falha na busca.");
      }
      finally { if (!cancelled) setSearching(false); }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [title, localBypassed, searchNonce, editing]);

  async function handleUseExisting(id: string) {
    if (!groupID) return setMessage("Selecione um grupo.");
    setBusy(true);
    try {
      await assertScanStorageEnabled();
      await addMangaToGroup(id, groupID, translationLanguage);
      await reloadGroups();
      setMessage("Manga relacionado ao grupo sem criar uma cópia.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao relacionar.");
    } finally { setBusy(false); }
  }

  function beginEdit(manga: Manga) {
    setEditing(manga);
    setTitle(manga.title);
    reset({ title: manga.title, description: manga.description, mangaka: manga.mangaka, genders: manga.genders.join(", "), aliases: manga.aliases.join(", "), demographics: manga.demographics ?? [], trackers: trackerForm(manga.trackers), isAdult: manga.isAdult });
    setRequestingChange(false);
    setDemographicOptions(manga.demographics ?? []);
    setSelectedMalId(manga.externalMetadata?.malId ?? null);
    setManualMode(false);
    setLocalBypassed(!manga.externalMetadata?.malId);
    setCover(null);
  }

  function beginRequest(manga: Manga) {
    beginEdit(manga);
    setRequestingChange(true);
    setManualMode(false);
  }

  async function selectJikan(candidate: JikanMangaCandidate) {
    setBusy(true);
    setLoadingJikanDetails(true);
    try {
      const selected = !candidate.synopsis || !candidate.authors.length || !candidate.genres.length || !candidate.demographics.length
        ? await getJikanManga(candidate.malId)
        : candidate;
      setSelectedMalId(selected.malId);
      setManualMode(false);
      setTitle(candidate.title);
      reset({ ...getValues(), title: selected.title, description: selected.synopsis?.slice(0, 600) ?? "", mangaka: selected.authors.join("; "), genders: selected.genres.join(", "), aliases: selected.aliases.join(", "), demographics: selected.demographics ?? [], trackers: { ...getValues().trackers, myanimelist: selected.malUrl ?? `https://myanimelist.net/manga/${selected.malId}` }, isAdult: false });
      setDemographicOptions(selected.demographics?.length ? selected.demographics : FALLBACK_DEMOGRAPHIC_OPTIONS);
      setJikanResults([selected]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível carregar os detalhes da obra.");
    } finally {
      setBusy(false);
      setLoadingJikanDetails(false);
    }
  }

  function startManualRegistration() {
    setManualMode(true);
    setSelectedMalId(null);
    reset({ title, description: "", mangaka: "", genders: "", aliases: "", demographics: [], trackers: EMPTY_TRACKERS, isAdult: false });
    setDemographicOptions(FALLBACK_DEMOGRAPHIC_OPTIONS);
    setCover(null);
  }

  async function submit(values: CatalogFormValues) {
    if (!groupID) return setMessage("Crie ou selecione um grupo.");
    if (isProposalMode && !editing) return setMessage("Selecione o manga que deseja propor alterações.");
    const validation = catalogMangaSchema.safeParse({
      title: values.title, description: values.description, mangaka: values.mangaka,
      genders: values.genders.split(",").map((value) => value.trim()).filter(Boolean),
      demographics: values.demographics,
      aliases: values.aliases.split(",").map((value) => value.trim()).filter(Boolean),
      trackers: values.trackers, isAdult: values.isAdult,
      ...(!editing && selectedMalId ? { malId: selectedMalId } : {}),
      ...(!editing ? { translationLanguage } : {}),
    });
    if (!validation.success) {
      setMessage(validation.error.issues[0]?.message ?? "Confira os dados da obra.");
      return;
    }
    setBusy(true);
    let uploaded: UploadedMedia | null = null;
    try {
      if (!editing) await assertScanStorageEnabled();
      if (cover) uploaded = await uploadImage(cover, "MANGA_COVER");
      const data = { ...validation.data, ...(uploaded ? { mangaCoverID: uploaded.id } : {}) };
      if (editing) {
        const proposedChanges = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "title"));
        await createMangaChangeRequest(groupID, editing.id, proposedChanges);
        uploaded = null;
        setSubmittedRequestTitle(editing.title);
      } else {
        const manga = await createManga(groupID, data);
        await reloadGroups();
        if (selectedMalId) {
          onNavigateGroup(groupID);
          return;
        }
        setMessage(`“${manga.title}” cadastrado e relacionado ao grupo.`);
      }
      setEditing(null);
      setRequestingChange(false);
        setCover(null);
    } catch (error) {
      if (uploaded) await discardImage(uploaded.id).catch(() => undefined);
      setMessage(error instanceof Error ? error.message : "Falha ao salvar.");
    } finally { setBusy(false); }
  }

  const visibleResults = title.trim().length >= 2 ? results : [];
  const selectedCandidate = jikanResults.find((candidate) => candidate.malId === selectedMalId);
  const displayedCover = coverPreview || editing?.mangaCover;
  const isProposalMode = requestingChange || Boolean(editing) || Boolean(initialRequestChange) || Boolean(initialMangaID);
  const openedFromMangaPage = Boolean(initialMangaID);
  const hideAdminOnlyDetails = isProposalMode || openedFromMangaPage;
  const showCatalogBrowser = !editing && !isProposalMode;
  const hasCatalogActivity = searching || loadingJikanDetails || visibleResults.length > 0 || externalState === "loading" || externalState === "error" || externalState === "empty";

  if (submittedRequestTitle) return <div className={`${styles.page} ${styles.requestSuccessPage}`}>
    <section className={styles.requestSuccess} role="status" aria-live="polite">
      <span className={styles.requestSuccessIcon} aria-hidden="true">✓</span>
      <span className={styles.requestSuccessEyebrow}>SOLICITAÇÃO ENVIADA</span>
      <h1>Proposta recebida</h1>
      <p>A proposta para <strong>{submittedRequestTitle}</strong> foi encaminhada à administração. Os dados atuais permanecem até a decisão.</p>
      <button type="button" onClick={() => { setSubmittedRequestTitle(""); setMessage(""); setTitle(""); setResults([]); setJikanResults([]); setExternalState("idle"); setSelectedMalId(null); setManualMode(false); setEditing(null); setRequestingChange(false); onBackToCatalog(); }}>Voltar ao Catálogo</button>
    </section>
  </div>;

  return <div className={styles.page}>
    <header className={styles.heading}><span className={styles.headingIcon}><HiOutlineBookOpen aria-hidden="true" /></span><div><h1>{isProposalMode ? "Propor alteração" : "Mangas"}</h1>{!isProposalMode && <p>Pesquise no catálogo global antes de cadastrar uma obra.</p>}</div></header>
    {isProposalMode && <div className={styles.proposalGuidance} role="note"><FiInfo aria-hidden="true" /><p>Revise os dados e envie a solicitação. Nada será alterado até a aprovação da administração.</p></div>}
    {!initialGroupID && <fieldset className={styles.groupPicker}><legend>1. Escolha o grupo que receberá a obra</legend><div className={styles.groupCards}>{groups.map((group) => <button type="button" key={group.id} className={`${styles.groupCard} ${groupID === group.id ? styles.groupCardSelected : ""}`} aria-pressed={groupID === group.id} onClick={() => { setGroupID(group.id); setTitle(""); setResults([]); setJikanResults([]); setExternalState("idle"); setManualMode(false); setSelectedMalId(null); setEditing(null); setRequestingChange(false); setMessage(""); }}><strong>{group.name}</strong><span><CountryFlag code={group.countryCode} title={group.country} /> {group.country} · {group.mangas?.length ?? group.stats?.mangas ?? 0} {(group.mangas?.length ?? group.stats?.mangas ?? 0) === 1 ? "manga" : "mangas"}</span><small>{groupID === group.id ? "Grupo selecionado" : "Selecionar grupo"}</small></button>)}</div></fieldset>}
    {selectedGroup && showCatalogBrowser && scanStorageEnabled === false && <p className={styles.notice} role="status">Ative o armazenamento das scans para criar mangas ou adicioná-los a este grupo.</p>}
    {selectedGroup && showCatalogBrowser && <fieldset className={styles.groupPicker}><legend>{initialGroupID ? `Adicionar Obra a ${selectedGroup.name}` : "2. Pesquisar Obra"}</legend><label>Pesquisar Obra<input value={title} onChange={(event) => { setTitle(event.target.value); setSearching(false); setEditing(null); setRequestingChange(false); setSelectedMalId(null); setManualMode(false); setLocalBypassed(false); setExternalState("idle"); setResults([]); setJikanResults([]); reset({ ...getValues(), trackers: EMPTY_TRACKERS }); setMessage(""); }} placeholder="Comece a digitar…" /></label></fieldset>}
    {showCatalogBrowser && hasCatalogActivity && <fieldset className={styles.panel}>{visibleResults.length > 0 && !localBypassed && <legend>Kraken Catálogo</legend>}
      {selectedGroup ? <>
      {(searching || externalState === "loading" || loadingJikanDetails) ? <div className={styles.loadingStatus} role="status" aria-live="polite"><span className={styles.loadingSpinner} aria-hidden="true"/><span><strong>{loadingJikanDetails ? "Carregando dados da obra" : externalState === "loading" ? "Consultando o My Anime List" : "Pesquisando no catálogo"}</strong><small>{loadingJikanDetails ? "Buscando sinopse, gêneros e demografia para revisão." : externalState === "loading" ? "O Jikan está procurando resultados no catálogo do My Aanime List. Por favor aguarde!" : "Verificando se a obra já existe no catálogo."}</small></span></div> : visibleResults.length && !localBypassed ? <p className={styles.catalogMessage}>※ Verifique se esse manga já está catalogado no Kraken. Se já estiver, utilize o mesmo registro.</p> : null}
      <div className={styles.results}>{visibleResults.map((manga) => { const coverUrl = manga.mangaCoverMedia?.url ?? manga.mangaCover ?? MangaPlaceholder; return <div className={`${styles.result} ${styles.localResult} ${styles.catalogResult}`} key={manga.id}><img className={styles.externalCover} src={coverUrl} alt={`Capa de ${manga.title}`} /><span><strong>{manga.title}</strong><small>{formatMangakaNames(manga.mangaka)}{manga.isAdult ? " · +18" : ""}</small></span><div className={styles.actions}><button className={`${styles.button} ${styles.secondary} ${styles.useExisting}`} type="button" disabled={busy || scanStorageEnabled !== true} onClick={() => void handleUseExisting(manga.id)}>Usar registro existente</button></div></div>; })}</div>
      {externalState === "error" && <div className={styles.notice}><span>A consulta ao MyAnimeList falhou; isso não confirma que a obra não exista.</span><button className={`${styles.button} ${styles.secondary}`} type="button" onClick={() => setSearchNonce((value) => value + 1)}>Tentar novamente</button></div>}
      {externalState === "empty" && !manualMode && <div className={styles.notice}><span>Nenhuma obra foi encontrada localmente nem no MyAnimeList.</span><button className={styles.button} type="button" onClick={startManualRegistration}>Cadastrar manualmente</button></div>}
      </> : <p className={styles.muted}>{groups.length ? "Selecione um grupo acima. A busca e o cadastro serão exibidos depois da seleção." : "Você ainda não possui grupos cadastrados. Crie um grupo antes de adicionar mangas."}</p>}
    </fieldset>}
    {selectedGroup && showCatalogBrowser && visibleResults.length > 0 && !localBypassed && <div className={styles.catalogActions}><button className={`${styles.button} ${styles.secondary}`} type="button" onClick={() => setLocalBypassed(true)}>Nenhum desses corresponde? Busque no My Anime List</button></div>}
      {selectedGroup && showCatalogBrowser && jikanResults.length > 0 && <fieldset className={`${styles.panel} ${styles.jikanResults}`}><legend>My Anime List (Jikan)</legend><div className={styles.results}>{jikanResults.map((candidate) => <div className={`${styles.result} ${styles.jikanResult} ${styles.catalogResult}`} key={candidate.malId}>{candidate.imageUrl && <img className={styles.externalCover} src={candidate.imageUrl} alt="" />}<span><strong>{candidate.title}</strong><small>{[candidate.titleEnglish !== candidate.title ? candidate.titleEnglish : null, candidate.titleJapanese, candidate.authors.join(", "), candidate.type, candidate.year, candidate.rawStatus].filter(Boolean).join(" · ")}</small></span><button className={`${styles.button} ${styles.secondary}`} type="button" disabled={busy} onClick={() => void selectJikan(candidate)}>{selectedMalId === candidate.malId ? "Selecionado" : busy ? "Carregando…" : "Selecionar"}</button></div>)}</div></fieldset>}
    {selectedGroup && showCatalogBrowser && jikanResults.length > 0 && externalState === "results" && !selectedMalId && !manualMode && <button className={`${styles.button} ${styles.secondary} ${styles.manualAction}`} type="button" onClick={startManualRegistration}>Nenhum resultado correspondente? Cadastre manualmente</button>}
    {(editing || manualMode || selectedMalId) && <fieldset className={`${styles.panel} ${styles.stepPanel}`}><legend>{requestingChange ? `Solicitar alteração · ${editing?.title}` : editing ? `Editar ${editing.title}` : "Novo registro global"}</legend><form className={styles.stepForm} autoComplete="off" noValidate onSubmit={handleSubmit(submit, (formErrors) => setMessage((Object.values(formErrors)[0]?.message as string | undefined) ?? "Confira os dados da obra."))}>
      {selectedCandidate && !editing && <p className={styles.muted}>Revise os dados importados. A sinopse é editável e não será substituída nas sincronizações futuras.</p>}
      {manualMode && <p className={styles.muted}>Este cadastro ficará sem MAL ID e poderá ser associado posteriormente.</p>}
      {hideAdminOnlyDetails
        ? <div className={styles.lockedTitleGroup}><span className={styles.lockedTitleLabel}>Título</span><div className={styles.lockedTitle} role="note"><strong>{catalogForm.title}</strong><small>Alterações de título só podem ser feitas pela administração.</small></div></div>
        : <label>Título<input maxLength={180} readOnly={Boolean(selectedMalId && !editing)} className={selectedMalId && !editing ? styles.lockedInput : undefined} aria-invalid={Boolean(errors.title)} {...register("title")} /></label>}
      {!editing && <div className={styles.lockedTitleGroup}><span className={styles.lockedTitleLabel}>Idioma da tradução</span><div className={styles.lockedTitle} role="note"><strong>{selectedGroup?.translationLanguage ?? translationLanguage}</strong><small>※ Definido automaticamente pelo país da scan.</small></div></div>}
      <label>Descrição<textarea maxLength={600} aria-invalid={Boolean(errors.description)} {...register("description")} /></label>
      <label>Mangaka (Autor)<input maxLength={180} readOnly={Boolean(selectedMalId && !editing)} className={selectedMalId && !editing ? styles.lockedInput : undefined} aria-invalid={Boolean(errors.mangaka)} {...register("mangaka")} /></label>
      <label>Gêneros (separados por vírgula)<input aria-invalid={Boolean(errors.genders)} {...register("genders")} /><small className={styles.muted}>※ Traduza os gêneros se necessário, separando-os por vírgula.</small></label>
      {!editing && !isProposalMode && (<fieldset className={styles.demographics} aria-required="true"><legend>Demografia</legend>{demographicOptions.length ? <div>{demographicOptions.map((value) => { const importedDemographic = Boolean(selectedMalId && jikanResults.find((candidate) => candidate.malId === selectedMalId)?.demographics.includes(value)); return <label key={value}><input type="checkbox" checked={catalogForm.demographics?.includes(value) ?? false} disabled={importedDemographic} onChange={(event) => { const current = catalogForm.demographics ?? []; setValue("demographics", event.target.checked ? [...current, value] : current.filter((item) => item !== value), { shouldValidate: true }); }}/><span>{value}</span></label>; })}</div> : <small>Selecione uma obra do MyAnimeList ou cadastre manualmente para escolher uma demografia.</small>}<small>※ Selecione pelo menos uma demografia para cadastrar a obra. Se o My Anime List não informou uma demografia, escolha uma das opções sugeridas.</small><small>※ Se a obra for BL (Boys Love) marque Yaoi; se for GL (Girls Love) marque Yuri; se for uma obra +18 com sexo explícito marque Hentai.</small></fieldset>
      )}
      <label>Títulos alternativos<input placeholder="Separe os títulos por vírgula" {...register("aliases")} /></label>
      <fieldset className={styles.trackerFieldset}><legend>Links externos</legend>
        <div className={styles.trackerIntro}><span aria-hidden="true">↗</span><p><strong>Referências da obra</strong><small>O MyAnimeList vem da obra selecionada. Os outros links podem ser adicionados manualmente e são opcionais.</small></p></div>
        <div className={styles.trackerGrid}>
          <label className={styles.trackerAutomatic}>MyAnimeList<input type="url" maxLength={500} placeholder="Selecione uma obra do MyAnimeList" readOnly {...register("trackers.myanimelist")} /><span>※ Preenchido automaticamente</span></label>
          <label>AniList<input type="url" maxLength={500} placeholder="https://anilist.co/manga/..." {...register("trackers.anilist")} /><span>※ Opcional</span></label>
          <label>Anime-Planet<input type="url" maxLength={500} placeholder="https://www.anime-planet.com/manga/..." {...register("trackers.animeplanet")} /><span>※ Opcional</span></label>
          <label>AniDB<input type="url" maxLength={500} placeholder="https://anidb.net/manga/..." {...register("trackers.anidb")} /><span>※ Opcional</span></label>
        </div>
      </fieldset>
      <label className={styles.adultCheck}><input type="checkbox" {...register("isAdult")}/><span><strong>Esta obra contém conteúdo adulto (+18)</strong><small>Classificação separada dos gêneros.</small></span></label>
      <fieldset className={styles.trackerFieldset}><legend>Capa</legend><div className={styles.coverChoices}>
        {selectedCandidate?.imageUrl && <><div className={styles.coverChoice}><small>Capa do My Anime List</small><div className={styles.malCover}><img src={selectedCandidate.imageUrl} alt="Miniatura da capa do MyAnimeList" /></div></div><VscArrowSwap className={styles.coverSwapIcon} aria-hidden="true" /></>}
        <div className={styles.coverChoice}><small>Nova Capa</small><label className={styles.coverPicker}>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => setCover(event.target.files?.[0] ?? null)} />
          {displayedCover ? <img src={displayedCover} alt="Prévia da capa enviada" /> : <span className={styles.coverPickerEmpty}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m20.5 15-5-5L5 20.5"/></svg><strong>Selecionar capa</strong><small>JPG, PNG ou WebP</small></span>}
          {displayedCover && <span className={styles.coverPickerAction}>Trocar capa</span>}
        </label></div>
      </div><small className={styles.muted}>{cover ? "A nova capa será enviada ao salvar." : selectedCandidate?.imageUrl ? "※ Se não enviar uma nova imagem, será usada a capa do My Anime List." : editing?.mangaCover ? "A capa atual será mantida se você não enviar outra." : "Opcional. Sem imagem, a obra será cadastrada sem capa."}</small></fieldset>


      <div className={`${styles.actions} ${styles.submitActions}`}><button className={`${styles.button} ${styles.primaryAction}`} disabled={busy || (!editing && scanStorageEnabled !== true) || (!editing && (!selectedMalId && !manualMode))}>{busy ? "Salvando…" : isProposalMode ? "Enviar solicitação" : editing ? "Salvar alterações" : selectedMalId ? "Importar e relacionar" : "Cadastrar manualmente"}</button>{editing && <button className={`${styles.button} ${styles.secondary}`} type="button" onClick={() => { setEditing(null); setRequestingChange(false); setSelectedMalId(null); setCover(null); }}>Cancelar</button>}</div>
    </form></fieldset>}
    {selectedGroup && !editing && !isProposalMode && <fieldset className={styles.panel}><legend>Mangas Relacionados ao Grupo</legend>{selectedGroup.mangas?.length ? <div className={styles.results}>{selectedGroup.mangas.map((manga) => <div className={`${styles.result} ${styles.localResult} ${styles.relatedMangaResult}`} key={manga.id}><img className={styles.externalCover} src={manga.mangaCoverMedia?.url ?? manga.mangaCover ?? MangaPlaceholder} alt={`Capa de ${manga.title}`} /><span><strong>{manga.title}{manga.isAdult ? " · +18" : ""}</strong><small>{formatMangakaNames(manga.mangaka)}</small></span><button className={`${styles.button} ${styles.secondary}`} type="button" onClick={() => beginRequest(manga)}>Solicitar alteração</button></div>)}</div> : <p className={styles.muted}>Nenhum manga relacionado.</p>}</fieldset>}
    {message && <p className={styles.message}>{message}</p>}
  </div>;
}
