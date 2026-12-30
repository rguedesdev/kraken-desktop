import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiBarChart2, FiRefreshCw, FiShield } from "react-icons/fi";
import { FiAlertTriangle } from "react-icons/fi";
import { FaShieldHalved } from "react-icons/fa6";
import { RiCopperCoinLine } from "react-icons/ri";
import { ImMakeGroup } from "react-icons/im";
import { MdOutlinePeopleAlt } from "react-icons/md";
import { HiOutlineBookOpen } from "react-icons/hi2";
import MangaPlaceholder from "../../assets/manga-placeholder.svg";

import { useToast } from "../../context/ToastContext";
import {
  getAdminDashboard, getAdminGroups, getAdminMangas, getAdminGroupClaims, getAdminDeletionRequests, reviewAdminDeletionRequest,
  reviewAdminGroupClaim, reviewAdminMangaChangeRequest, getAdminMangaChangeRequests, setAdminGroupSuspended, updateAdminGroup, updateAdminManga,
  deleteAdminManga, deleteAdminGroup,
  getMe, getMedia, getMangaDeletionData, getChapterDeletionData, getAdminAnalytics, type AdminAnalytics, type AdminAnalyticsPeriod, type AdminDashboard, type AdminGroup, type AdminGroupClaim, type AdminManga, type MangaChangeRequest, type AdminDeletionRequest,
  getAdminFinanceSummary, getAdminFinanceTransactions, type AdminFinanceSummary, type AdminFinanceTransaction,
} from "../../services/graphql";
import styles from "./admin.module.css";
import { LoadingScreen } from "../../shared/components/LoadingScreen";
import modalStyles from "../../shared/components/modal.module.css";
import { removeChapterPagesFromIpfs } from "../../services/tauri";

type Section = "overview" | "analytics" | "finance" | "groups" | "mangas" | "claims" | "mangaRequests" | "deletions";

function RequestCoverPreview({ mediaID, url }: { mediaID?: string | null; url?: string | null }) {
  const [mediaURL, setMediaURL] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    setMediaURL(null);
    setFailed(false);
    if (mediaID) getMedia(mediaID).then((media) => { if (active) setMediaURL(media?.url ?? null); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [mediaID, url]);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("keydown", onKeyDown); document.body.style.overflow = previousOverflow; };
  }, [expanded]);

  const src = mediaURL || url;
  const displaySrc = src && !failed ? src : MangaPlaceholder;
  return <>
    <button className={styles.requestCoverButton} style={{ display: "block", flex: "0 0 64px", width: 64, minWidth: 64, maxWidth: 64, height: 96, minHeight: 96, maxHeight: 96, padding: 0, overflow: "hidden", borderRadius: 8, cursor: "zoom-in" }} type="button" aria-label="Ampliar capa" onClick={() => setExpanded(true)}>
      <img src={displaySrc} alt="" aria-hidden="true" style={{ display: "block", width: 64, minWidth: 64, maxWidth: 64, height: 96, objectFit: "cover" }} onError={() => setFailed(true)} />
    </button>
    {expanded && createPortal(<div className={styles.coverLightbox} style={{ position: "fixed", inset: 0, zIndex: 2147483647, width: "100vw", height: "100vh", display: "grid", placeItems: "center", padding: 20, boxSizing: "border-box", background: "rgba(8,10,16,.88)" }} role="presentation" onClick={() => setExpanded(false)}><div className={styles.coverLightboxPanel} style={{ position: "relative", display: "grid", placeItems: "center", maxWidth: "min(88vw,560px)", maxHeight: "88vh", padding: 12, boxSizing: "border-box" }} role="dialog" aria-modal="true" aria-label="Capa ampliada" onClick={(event) => event.stopPropagation()}><button className={styles.coverLightboxClose} type="button" aria-label="Fechar imagem ampliada" onClick={() => setExpanded(false)}>×</button><img src={displaySrc} alt="Capa ampliada" style={{ display: "block", maxWidth: "min(82vw,520px)", maxHeight: "82vh", width: "auto", height: "auto", objectFit: "contain" }} /></div></div>, document.body)}
  </>;
}

export default function Admin() {
  const { showToast } = useToast();
  const [accountState, setAccountState] = useState<"loading" | "admin" | "denied">("loading");
  const [section, setSection] = useState<Section>("overview");
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [analyticsPeriod, setAnalyticsPeriod] = useState<AdminAnalyticsPeriod>("LAST_7_DAYS");
  const [analyticsPeriodOpen, setAnalyticsPeriodOpen] = useState(false);
  const analyticsPeriodRef = useRef<HTMLDivElement>(null);
  const [groups, setGroups] = useState<AdminGroup[]>([]);
  const [mangas, setMangas] = useState<AdminManga[]>([]);
  const [claims, setClaims] = useState<AdminGroupClaim[]>([]);
  const [mangaRequests, setMangaRequests] = useState<MangaChangeRequest[]>([]);
  const [deletionRequests, setDeletionRequests] = useState<AdminDeletionRequest[]>([]);
  const [financeSummary, setFinanceSummary] = useState<AdminFinanceSummary | null>(null);
  const [financeTransactions, setFinanceTransactions] = useState<AdminFinanceTransaction[]>([]);
  const [financeTransactionID, setFinanceTransactionID] = useState("");
  const [editGroup, setEditGroup] = useState<AdminGroup | null>(null);
  const [editManga, setEditManga] = useState<AdminManga | null>(null);
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyID, setBusyID] = useState("");
  const [loading, setLoading] = useState(false);
  const [mangaToDelete, setMangaToDelete] = useState<AdminManga | null>(null);
  const [groupToDelete, setGroupToDelete] = useState<AdminGroup | null>(null);
  const [deletionToApprove, setDeletionToApprove] = useState<AdminDeletionRequest | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await getMe();
      if (me.accountType !== "HADES") {
        setAccountState("denied");
        return;
      }
      const [overview, allAnalytics, allGroups, allMangas, pendingClaims, pendingMangaRequests, pendingDeletions, summary, transactions] = await Promise.all([
        getAdminDashboard(), getAdminAnalytics(analyticsPeriod), getAdminGroups(), getAdminMangas(), getAdminGroupClaims(), getAdminMangaChangeRequests(), getAdminDeletionRequests(), getAdminFinanceSummary(), getAdminFinanceTransactions(),
      ]);
      setAccountState("admin");
      setDashboard(overview);
      setAnalytics(allAnalytics);
      setGroups(allGroups);
      setMangas(allMangas);
      setClaims(pendingClaims);
      setMangaRequests(pendingMangaRequests);
      setDeletionRequests(pendingDeletions);
      setFinanceSummary(summary);
      setFinanceTransactions(transactions);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível carregar o painel administrativo.";
      showToast(message, "error");
    } finally { setLoading(false); }
  }, [showToast, analyticsPeriod]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!analyticsPeriodRef.current?.contains(event.target as Node)) setAnalyticsPeriodOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function changeAnalyticsPeriod(period: AdminAnalyticsPeriod) {
    setAnalyticsPeriod(period);
  }

  const filteredGroups = useMemo(() => groups.filter((group) => `${group.name} ${group.ownerName} ${group.ownerUsername}`.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR"))), [groups, query]);
  const filteredMangas = useMemo(() => mangas.filter((manga) => `${manga.title} ${manga.mangaka}`.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR"))), [mangas, query]);

  async function saveGroup() {
    if (!editGroup || busyID) return;
    setBusyID(editGroup.id);
    try {
      const updated = await updateAdminGroup(editGroup.id, editGroup.name, editGroup.description);
      setGroups((current) => current.map((item) => item.id === updated.id ? updated : item));
      setEditGroup(null);
      showToast("Grupo atualizado.", "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao salvar o grupo.", "error"); }
    finally { setBusyID(""); }
  }

  async function toggleGroup(group: AdminGroup) {
    if (busyID) return;
    setBusyID(group.id);
    try {
      const updated = await setAdminGroupSuspended(group.id, !group.suspended);
      setGroups((current) => current.map((item) => item.id === updated.id ? updated : item));
      showToast(updated.suspended ? `Grupo ${updated.name} suspenso.` : `Grupo ${updated.name} reativado.`, "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao alterar status do grupo.", "error"); }
    finally { setBusyID(""); }
  }

  async function removeGroup(group: AdminGroup) {
    if (busyID) return;
    setBusyID(group.id);
    try {
      await deleteAdminGroup(group.id);
      setGroups((current) => current.filter((item) => item.id !== group.id));
      setGroupToDelete(null);
      showToast(`Grupo “${group.name}” excluído.`, "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Falha ao excluir o grupo.", "error");
    } finally { setBusyID(""); }
  }

  async function saveManga() {
    if (!editManga || busyID) return;
    setBusyID(editManga.id);
    try {
      const originalManga = mangas.find((item) => item.id === editManga.id) ?? editManga;
      const updated = await updateAdminManga(editManga, originalManga);
      setMangas((current) => current.map((item) => item.id === updated.id ? updated : item));
      setEditManga(null);
      showToast("Metadados do manga atualizados.", "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao salvar manga.", "error"); }
    finally { setBusyID(""); }
  }

  async function removeManga(manga: AdminManga) {
    if (busyID) return;
    setBusyID(manga.id);
    try {
      const chapters = await getMangaDeletionData(manga.id);
      const cids = chapters.flatMap((chapter) => chapter.pages ?? []);
      let storageCleanupFailed = false;
      if (cids.length) {
        try {
          await removeChapterPagesFromIpfs(cids);
        } catch (error) {
          // A stale/malformed pin must not block deleting the catalog record.
          // The backend still removes the Telegram copies and database data.
          storageCleanupFailed = true;
          console.warn("Não foi possível limpar todos os pins IPFS da obra antes da exclusão.", error);
        }
      }
      await deleteAdminManga(manga.id);
      setMangas((current) => current.filter((item) => item.id !== manga.id));
      setEditManga(null);
      setMangaToDelete(null);
      showToast(
        storageCleanupFailed
          ? `Obra “${manga.title}” excluída. Alguns arquivos locais não puderam ser limpos.`
          : `Obra “${manga.title}” excluída.`,
        storageCleanupFailed ? "info" : "success",
      );
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao excluir a obra.", "error"); }
    finally { setBusyID(""); }
  }

  async function reviewClaim(claim: AdminGroupClaim, approve: boolean) {
    if (busyID) return;
    setBusyID(claim.id);
    try {
      await reviewAdminGroupClaim(claim.id, approve, notes[claim.id]);
      setClaims((current) => current.filter((item) => item.id !== claim.id));
      showToast(approve ? `Reivindicação aprovada; ${claim.groupName} agora pertence a @${claim.claimantUsername}.` : `Reivindicação de ${claim.groupName} recusada.`, "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao revisar reivindicação.", "error"); }
    finally { setBusyID(""); }
  }

  async function reviewMangaRequest(request: MangaChangeRequest, approve: boolean) {
    if (busyID) return;
    setBusyID(request.id);
    try {
      await reviewAdminMangaChangeRequest(request.id, approve, notes[request.id]);
      setMangaRequests((current) => current.filter((item) => item.id !== request.id));
      if (approve) setMangas(await getAdminMangas());
      showToast(approve ? `Alterações em “${request.mangaTitle}” aprovadas.` : `Pedido de “${request.mangaTitle}” recusado.`, "success");
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao revisar o pedido.", "error"); }
    finally { setBusyID(""); }
  }

  async function reviewDeletion(request: AdminDeletionRequest, approve: boolean) {
    if (busyID) return;
    setBusyID(request.id);
    try {
      let cids: string[] = [];
      if (approve) {
        const chapters = request.targetType === "MANGA" ? await getMangaDeletionData(request.mangaID) : [await getChapterDeletionData(request.targetID)].filter(Boolean);
        cids = chapters.flatMap((chapter) => chapter?.pages ?? []);
      }
      await reviewAdminDeletionRequest(request.id, approve, notes[request.id]);
      setDeletionRequests((current) => current.filter((item) => item.id !== request.id));
      let storageCleanupFailed = false;
      if (approve && cids.length) {
        try {
          await removeChapterPagesFromIpfs(cids);
        } catch (cleanupError) {
          storageCleanupFailed = true;
          console.warn("A exclusão foi aprovada, mas a limpeza local do IPFS não foi concluída.", cleanupError);
        }
      }
      showToast(
        approve
          ? storageCleanupFailed
            ? "Exclusão aprovada. A limpeza do IPFS local ficou pendente neste computador."
            : "Exclusão aprovada."
          : "Solicitação de exclusão recusada.",
        "success",
      );
    } catch (error) { showToast(error instanceof Error ? error.message : "Falha ao revisar a solicitação.", "error"); } finally { setBusyID(""); }
  }

  async function searchFinanceTransactions() {
    try {
      setFinanceTransactions(await getAdminFinanceTransactions(financeTransactionID));
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Não foi possível consultar a transação.", "error");
    }
  }

  function formatChangeValue(key: string, value: unknown): string {
    if (key === "mangaCoverID") return "Substituir pela capa enviada";
    if (key === "removeCover") return value === true ? "Remover capa" : "Manter capa";
    if (typeof value === "boolean") return value ? "Sim" : "Não";
    if (Array.isArray(value)) {
      if (value.length) return value.join(", ");
      if (key === "aliases") return "Remover todos os nomes alternativos";
      if (key === "demographics") return "Remover demografia";
      if (key === "genders") return "Remover todos os gêneros";
      return "Lista vazia";
    }
    return value == null || value === "" ? "Sem valor informado" : String(value);
  }

  function formatRequestDate(value: string | null | undefined): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toLocaleString("pt-BR");
  }

  function changeComparison(key: string, value: unknown, request: MangaChangeRequest): { before: string; after: string }[] {
    const current = mangas.find((manga) => manga.id === request.mangaID);
    const oldValue = current ? (current as unknown as Record<string, unknown>)[key] : undefined;
    if (key === "mangaCoverID") return [{ before: "Capa atual do catálogo", after: "Nova capa enviada" }];
    if (key === "removeCover") return [{ before: "Capa atual do catálogo", after: value === true ? "Remover capa" : "Manter capa" }];
    if (key === "trackers" && value && typeof value === "object") {
      const labels: Record<string, string> = { myanimelist: "MyAnimeList", anilist: "AniList", animeplanet: "Anime-Planet", anidb: "AniDB" };
      const proposed = value as Record<string, unknown>;
      return request.changes.trackerFields.map((field) => ({
        before: `${labels[field] ?? field}: ${formatChangeValue(field, (current?.trackers as Record<string, unknown> | undefined)?.[field] ?? "")}`,
        after: `${labels[field] ?? field}: ${formatChangeValue(field, proposed[field] ?? "")}`,
      }));
    }
    return [{ before: formatChangeValue(key, oldValue ?? (Array.isArray(value) ? [] : "")), after: formatChangeValue(key, value) }];
  }

  const changeLabels: Record<string, string> = { title: "Título", aliases: "Nomes alternativos", description: "Sinopse", mangaka: "Autor", genders: "Gêneros", demographics: "Demografia", trackers: "Links", isAdult: "Conteúdo +18", mangaCoverID: "Capa", removeCover: "Capa" };

  if (accountState === "loading") return <LoadingScreen label="Verificando acesso administrativo" />;
  if (accountState === "denied") return <main className={styles.page}><section className={styles.denied}><FiShield /><h1>Acesso restrito</h1><p>Este painel é exclusivo para administradores HADES.</p></section></main>;

  const shopNames: Record<string, string> = {
    "berkshire-swash": "Berkshire Swash", pixel: "Pixel", "wild-world": "Wild World",
    "jupitex-sans-serif": "Jupitex Sans Serif", "jupitex-serif": "Jupitex Serif", "headache-font": "Headache",
    "arkhip-font": "Arkhip", "fredoka-condensed": "Fredoka Condensed", "cornerstone-font": "Cornerstone",
    "sequel-demo": "Sequel", "big-john-font": "Big John", "azonix-font": "Azonix", "odachi-font": "Odachi",
    "bondi-font": "Bondi", "anurati-font": "Anurati", "ykar-font": "Ykar", "codec-cold-fat-1000": "Codec",
    "minimalust-font": "Minimalust", "facon-font": "Facon", "quantum-font": "Quantum", "blanka-font": "Blanka",
    "avoin-demo-bold": "Avoin", "zujin-bold": "Zujin", "artaro-demo": "Artaro", "estrella-early": "Estrella Early",
    "dream-to-berich": "Dream to Berich", "upshift-font": "Upshift", "heyam-font": "Bluey", "saint-font": "Saint",
    "blade-font": "Blade", "magton-demo-bold": "Magton", "nekta-font": "Nekta", "kelsi-font": "Kelsi",
    "wakis-font": "Wakis", "aduh-scary-font": "Aduh Scary", "tilakia-bernout-font": "Tilakia Bernout",
    "holiday-snowflakes-font": "Holiday Snowflakes", "engray-danton-font": "Engray Danton", "lozange-font": "Lozange",
    "animated-gradient": "Animated Gradient", "light-sweep": "Light Sweep", "neon-glow": "Neon Glow", "neon-pulse": "Neon Pulse",
    scramble: "Scramble", "poppins-pop": "Poppins Pop", waviy: "Waviy Flip", bizzy: "Bizzy Stretch", "escape-reveal": "Escape Reveal",
    "dang-shadow": "Dang! Shadow", "flicker-reveal": "Flicker Reveal", "svg-glitter": "Glitter", "gradient-draw": "Gradient Stroke",
    "3d-shadows": "3D Shadows", melting: "Melted", meta: "Meta", "city-nights": "City Nights", typewriter: "Gradient Typing",
    "glitch-effect": "Glitch Effect", "neon-glitch": "Neon Glitch", "matrix-rain": "Matrix Rain", "pixel-break": "Pixel Break",
    "verge-glitch": "Glitched Text", "loading-text": "Loading Text", "blur-loading": "Blur Loading", "shining-text": "Shining Text",
    "bouncing-ball": "Bouncing Ball",
    "font-color-quentes": "Warm Gradient", "font-color-frias": "Cool Gradient", "font-color-nitro": "Nitro Gradient",
    "font-color-cyberpunk": "Cyberpunk Gradient", "font-color-matrix": "Matrix Gradient", "font-color-gold": "Gold Gradient",
    "font-color-mono": "Monochrome Gradient", "font-color-synthwave": "Synthwave Gradient", "font-color-vaporwave": "Vaporwave Gradient",
    "font-color-vampire": "Vampire Gradient", "font-color-aurora": "Aurora Gradient", "font-color-diamond": "Diamond Gradient",
    "font-color-rgb": "RGB Gradient", "font-color-dracula": "Dracula Gradient", "font-color-forest-canopy": "Forest Canopy Gradient",
    "font-color-ocean-depths": "Ocean Depths Gradient", "font-color-labradorite": "Labradorite Gradient", "font-color-bloodstone": "Bloodstone Gradient",
    "font-color-holographic": "Holographic Gradient", "font-color-prismatic": "Prismatic Gradient",
    "font-color-crimson": "Crimson", "font-color-tangerine": "Tangerine", "font-color-lemon": "Lemon",
    "font-color-neon-green": "Neon Green", "font-color-mint": "Mint", "font-color-ice-blue": "Ice Blue",
    "font-color-sky-blue": "Sky Blue", "font-color-electric-blue": "Electric Blue", "font-color-hot-pink": "Hot Pink",
    "font-color-coral": "Coral", "font-color-neon-violet": "Neon Violet", "font-color-fluorite": "Fluorite",
    "font-color-bronze": "Bronze", "font-color-silver": "Silver", "font-color-gold-solid": "Gold",
    "font-color-pearl": "Pearl", "font-color-morganite": "Morganite", "font-color-peridot": "Peridot",
    "font-color-amber": "Amber", "font-color-aquamarine": "Aquamarine", "font-color-ice-glow": "Ice Glow",
    "font-color-obsidian": "Obsidian", "font-color-emerald": "Emerald", "font-color-sapphire": "Sapphire",
    "font-color-ruby": "Ruby", "font-color-amethyst": "Amethyst", "font-color-garnet": "Garnet",
    "font-color-topaz": "Topaz", "font-color-tanzanite": "Tanzanite", "font-color-tourmaline": "Tourmaline",
    "font-color-jade": "Jade", "font-color-lapis-lazuli": "Lapis Lazuli", "font-color-moonstone": "Moonstone",
    "font-color-alexandrite": "Alexandrite", "font-color-opal": "Opal", "font-color-fire-opal": "Fire Opal", "font-color-jasper": "Jasper",
    aurora: "Aurora", "glitch-frame": "Glitch Frame", "orbit-frame": "Neon Orbit", "solar-frame": "Solar Spiral",
    "status-online-frame": "Status Online", "status-available-frame": "Status Available", "status-offline-frame": "Status Offline",
    "status-busy-frame": "Status Busy", "status-sleeping-frame": "Status Dormindo", starlight: "Starlight Gradient", sakura: "Sakura Gradient",
    "frame-quentes": "Warm Gradient Frame", "frame-frias": "Cool Gradient Frame", "frame-nitro": "Nitro Gradient Frame",
    "frame-cyberpunk": "Cyberpunk Gradient Frame", "frame-matrix": "Matrix Gradient Frame", "frame-gold": "Gold Gradient Frame",
    "frame-mono": "Monochrome Gradient Frame", "frame-synthwave": "Synthwave Gradient Frame", "frame-vaporwave": "Vaporwave Gradient Frame",
    "frame-vampire": "Vampire Gradient Frame", "frame-aurora": "Aurora Gradient Frame", "frame-diamond": "Diamond Gradient Frame",
    "frame-rgb": "RGB Gradient Frame", "frame-dracula": "Dracula Gradient Frame", "frame-forest-canopy": "Forest Canopy Gradient Frame",
    "frame-ocean-depths": "Ocean Depths Gradient Frame", "frame-labradorite": "Labradorite Gradient Frame", "frame-bloodstone": "Bloodstone Gradient Frame",
    "frame-holographic": "Holographic Gradient Frame", "frame-prismatic": "Prismatic Gradient Frame",
  };
  const animationShopItemIDs = new Set(["animated-gradient", "light-sweep", "neon-glow", "neon-pulse", "scramble", "poppins-pop", "waviy", "bizzy", "escape-reveal", "dang-shadow", "flicker-reveal", "svg-glitter", "gradient-draw", "3d-shadows", "melting", "meta", "city-nights", "typewriter", "glitch-effect", "neon-glitch", "matrix-rain", "pixel-break", "verge-glitch", "loading-text", "blur-loading", "shining-text", "bouncing-ball"]);
  function getShopItemType(itemID: string) {
    if (itemID.startsWith("font-color-")) return "Cor de fonte";
    if (itemID.startsWith("frame-") || itemID.endsWith("-frame") || ["aurora", "starlight", "sakura"].includes(itemID)) return "Moldura";
    if (animationShopItemIDs.has(itemID)) return "Animação";
    return "Estilo de fonte";
  }
  const popularNames = new Map((dashboard?.popularShopItems ?? []).map((item) => [item.itemId, shopNames[item.itemId] ?? "Item não listado na loja"]));
  const popularTypes = new Map((dashboard?.popularShopItems ?? []).map((item) => [item.itemId, getShopItemType(item.itemId)]));
  const formatDuration = (seconds: number | undefined) => {
    const total = Math.max(0, Math.round(seconds ?? 0));
    if (total < 60) return `${total}s`;
    const hours = Math.floor(total / 3600);
    if (hours > 0) {
      const minutes = Math.floor((total % 3600) / 60);
      const remainder = total % 60;
      return [
        `${hours}h`,
        minutes ? `${minutes}min` : "",
        remainder ? `${remainder}s` : "",
      ].filter(Boolean).join(" ");
    }
    return `${Math.floor(total / 60)}min ${String(total % 60).padStart(2, "0")}s`;
  };
  const sections = [
    { id: "overview" as Section, label: "Visão geral", icon: <FaShieldHalved aria-hidden="true" /> },
    { id: "analytics" as Section, label: "Acessos", icon: <FiBarChart2 aria-hidden="true" /> },
    { id: "finance" as Section, label: "Auditoria financeira", icon: <RiCopperCoinLine aria-hidden="true" /> },
    { id: "groups" as Section, label: `Grupos (${groups.length})`, icon: <ImMakeGroup aria-hidden="true" /> },
    { id: "mangas" as Section, label: `Mangas (${mangas.length})`, icon: <HiOutlineBookOpen aria-hidden="true" /> },
    { id: "mangaRequests" as Section, label: `Pedidos de alteração (${mangaRequests.length})`, icon: <FiRefreshCw aria-hidden="true" /> },
    { id: "deletions" as Section, label: `Exclusões (${deletionRequests.length})`, icon: <FiAlertTriangle aria-hidden="true" /> },
    { id: "claims" as Section, label: `Reivindicações (${claims.length})`, icon: <FiShield aria-hidden="true" /> },
  ];

  return <main className={styles.page}>
    {loading && <div className={modalStyles.backdrop}><section className={modalStyles.modal} role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="admin-refresh-title"><span className={modalStyles.spinnerIcon} aria-hidden="true"><span className={modalStyles.spinner} /></span><h2 id="admin-refresh-title">Atualizando Painel Administrativo</h2></section></div>}
    <header className={styles.header}>
      <div className={styles.headerIdentity}><span className={styles.headerIcon}><FaShieldHalved aria-hidden="true" /></span><div><h1>Painel administrativo</h1><p>Métricas da comunidade, grupos, catálogo e reivindicações.</p></div></div>
        <button className={styles.refresh} type="button" onClick={() => void load()} disabled={loading}><FiRefreshCw aria-hidden="true" /> Atualizar</button>
    </header>
    <nav className={styles.tabs} aria-label="Seções administrativas">
      {sections.map((item) => <button type="button" key={item.id} className={section === item.id ? styles.activeTab : ""} aria-current={section === item.id ? "page" : undefined} aria-pressed={section === item.id} onClick={() => { setSection(item.id); setQuery(""); }}><span className={styles.tabIcon}>{item.icon}</span><span>{item.label}</span></button>)}
    </nav>

    {section === "overview" && <>
      <div className={styles.metrics}>
        {[{ label: "Usuários cadastrados", value: dashboard?.users, icon: <MdOutlinePeopleAlt /> }, { label: "Grupos", value: dashboard?.groups, icon: <ImMakeGroup /> }, { label: "Mangas", value: dashboard?.mangas, icon: <HiOutlineBookOpen /> }].map((metric) => <article className={styles.metric} key={metric.label}><span>{metric.icon}</span><div><p>{metric.label}</p><strong>{metric.value?.toLocaleString("pt-BR") ?? "—"}</strong></div></article>)}
      </div>
      <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>OTAMART</span><h2>Itens mais comprados</h2><p>Quantidade de contas que possuem cada item.</p></div><RiCopperCoinLine /></div>
        {dashboard?.popularShopItems.length ? <ol className={styles.popularList}>{dashboard.popularShopItems.map((item, index) => <li key={item.itemId}><span>{String(index + 1).padStart(2, "0")}</span><strong>{popularNames.get(item.itemId)}<span className={styles.itemType}> · {popularTypes.get(item.itemId)}</span></strong><small>{item.buyers.toLocaleString("pt-BR")} {item.buyers === 1 ? "comprador" : "compradores"}</small></li>)}</ol> : <p className={styles.notice}>Ainda não há compras registradas.</p>}
      </section>
    </>}

    {section === "analytics" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>AUDIÊNCIA</span><h2>Acessos ao site</h2><p>Visitante único é identificado por um identificador anônimo do navegador.</p></div><div className={styles.analyticsControls}><label id="analytics-period-label">Período</label><div className={styles.analyticsSelectWrap} ref={analyticsPeriodRef}><button className={styles.analyticsSelectButton} type="button" aria-labelledby="analytics-period-label" aria-haspopup="listbox" aria-expanded={analyticsPeriodOpen} onClick={() => setAnalyticsPeriodOpen((open) => !open)}>{({ TODAY: "Hoje", LAST_7_DAYS: "Últimos 7 dias", LAST_30_DAYS: "Últimos 30 dias", CURRENT_MONTH: "Mês atual" } as Record<AdminAnalyticsPeriod, string>)[analyticsPeriod]}<span aria-hidden="true" /></button>{analyticsPeriodOpen && <div className={styles.analyticsOptions} role="listbox" aria-label="Período dos acessos">{([{ value: "TODAY", label: "Hoje" }, { value: "LAST_7_DAYS", label: "Últimos 7 dias" }, { value: "LAST_30_DAYS", label: "Últimos 30 dias" }, { value: "CURRENT_MONTH", label: "Mês atual" }] as const).map((option) => <button className={analyticsPeriod === option.value ? styles.analyticsOptionActive : styles.analyticsOption} key={option.value} type="button" role="option" aria-selected={analyticsPeriod === option.value} onClick={() => { changeAnalyticsPeriod(option.value); setAnalyticsPeriodOpen(false); }}>{option.label}<span aria-hidden="true">{analyticsPeriod === option.value ? "✓" : ""}</span></button>)}</div>}</div><FiBarChart2 /></div></div>
      <div className={styles.metrics}>
        {[{ label: "Visitantes únicos", value: analytics?.uniqueVisitors }, { label: "Sessões", value: analytics?.sessions }, { label: "Páginas acessadas", value: analytics?.pageViews }, { label: "Tempo médio no site", value: formatDuration(analytics?.averageSessionSeconds) }, { label: "Tempo médio em capítulos", value: formatDuration(analytics?.averageChapterSeconds) }].map((metric) => <article className={styles.metric} key={metric.label}><span><FiBarChart2 /></span><div><p>{metric.label}</p><strong>{typeof metric.value === "number" ? metric.value.toLocaleString("pt-BR") : metric.value}</strong></div></article>)}
      </div>
      <div className={styles.list}>{analytics?.daily.length ? analytics.daily.slice().reverse().map((day) => <article className={styles.row} key={day.date}><div className={styles.rowText}><strong>{new Date(`${day.date}T12:00:00`).toLocaleDateString("pt-BR")}</strong><small>{day.uniqueVisitors.toLocaleString("pt-BR")} visitantes únicos · {day.sessions.toLocaleString("pt-BR")} sessões</small></div><span className={styles.status}>{day.pageViews.toLocaleString("pt-BR")} páginas</span></article>) : <p className={styles.notice}>Ainda não há dados de acesso registrados.</p>}</div>
    </section>}

    {section === "finance" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>AUDITORIA</span><h2>Auditoria financeira</h2><p>Taxas cobradas, custo estimado do provedor e margem da plataforma. O ID abaixo é o identificador público imutável da transação.</p></div><RiCopperCoinLine /></div>
      <div className={styles.metrics}>{financeSummary?.feeTotals.map((total) => <article className={styles.metric} key={total.currency}><span><RiCopperCoinLine /></span><div><p>Taxas em {total.currency}</p><strong>{total.totalFees.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 8 })}</strong><small>Provedor: {total.providerFees.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 8 })} · Plataforma: {total.platformFees.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 8 })}</small></div></article>)}</div>
      <form className={styles.search} onSubmit={(event) => { event.preventDefault(); void searchFinanceTransactions(); }}><span>Buscar pelo ID da transação</span><div className={styles.financeSearch}><input value={financeTransactionID} onChange={(event) => setFinanceTransactionID(event.target.value)} placeholder="UUID da transação" /><button type="submit">Buscar</button><button type="button" onClick={() => { setFinanceTransactionID(""); void searchFinanceTransactions(); }}>Todas</button></div></form>
      <div className={styles.list}>{financeTransactions.length ? financeTransactions.map((transaction) => <article className={styles.row} key={transaction.id}><div className={styles.rowText}><strong>{transaction.id}</strong><small>{transaction.transactionKind === "REAL_PAYMENT" ? "Compra via pagamento externo" : "Troca interna"} · {transaction.asset} · {new Date(transaction.createdAt).toLocaleString("pt-BR")}</small><small>Valor: {transaction.amount} {transaction.asset} · Taxa: {transaction.feeAmount.toLocaleString("pt-BR", { maximumFractionDigits: 8 })} {transaction.feeCurrency} ({transaction.feeRate.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%) · Provedor: {transaction.providerFeeAmount.toLocaleString("pt-BR", { maximumFractionDigits: 8 })} {transaction.providerFeeCurrency}</small></div><span className={styles.status}>{transaction.paymentProvider}</span></article>) : <p className={styles.notice}>Nenhuma transação financeira registrada.</p>}</div>
      <p className={styles.notice}>Total de transações auditáveis: {financeSummary?.transactionCount.toLocaleString("pt-BR") ?? "0"}. O custo Stripe exibido é uma estimativa até a integração do webhook de pagamento confirmar a tarifa efetivamente cobrada.</p>
    </section>}

    {section === "groups" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>GERENCIAMENTO</span><h2>Grupos</h2><p>Suspensão reversível: oculta o grupo e bloqueia novas publicações.</p></div></div>
      <label className={styles.search}>Buscar por grupo ou proprietário<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome da scan, usuário…" /></label>
      <div className={styles.list}>{filteredGroups.map((group) => <article className={styles.row} key={group.id}>{editGroup?.id === group.id ? <div className={styles.editor}>
        <label>Nome<input value={editGroup.name} maxLength={120} onChange={(event) => setEditGroup({ ...editGroup, name: event.target.value })} /></label>
        <label>Descrição<textarea value={editGroup.description} maxLength={1200} rows={3} onChange={(event) => setEditGroup({ ...editGroup, description: event.target.value })} /></label>
        <div className={styles.actions}><button type="button" onClick={() => setEditGroup(null)}>Cancelar</button><button type="button" disabled={Boolean(busyID)} onClick={() => void saveGroup()}>{busyID === group.id ? "Salvando…" : "Salvar"}</button></div>
      </div> : <><div className={styles.rowText}><strong>{group.name}</strong><small>{group.country} · {group.ownerName}{group.ownerUsername ? ` (@${group.ownerUsername})` : ""}</small></div><span className={`${styles.status} ${group.suspended ? styles.suspended : ""}`}>{group.suspended ? "Suspenso" : "Ativo"}</span><div className={styles.actions}><button type="button" onClick={() => setEditGroup(group)}>Editar</button><button type="button" disabled={Boolean(busyID)} onClick={() => void toggleGroup(group)}>{busyID === group.id ? "Aguarde…" : group.suspended ? "Reativar" : "Suspender"}</button><button className={styles.deleteMangaButton} data-variant="danger" type="button" disabled={Boolean(busyID)} onClick={() => setGroupToDelete(group)}>{busyID === group.id ? "Excluindo…" : "Excluir"}</button></div></>}</article>)}{!filteredGroups.length && <p className={styles.notice}>Nenhum grupo encontrado.</p>}</div>
    </section>}

    {section === "mangas" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>CATÁLOGO GLOBAL</span><h2>Mangas</h2><p>Alterações globais aplicadas a todas as scans.</p></div></div>
      <label className={styles.search}>Buscar por título ou mangaká<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Digite para filtrar" /></label>
      <div className={styles.list}>{filteredMangas.map((manga) => <article className={styles.row} key={manga.id}>{editManga?.id === manga.id ? <div className={styles.editor}>
        <label>Título<input value={editManga.title} maxLength={180} onChange={(event) => setEditManga({ ...editManga, title: event.target.value })} /></label>
        <label>Mangaká<input value={editManga.mangaka} maxLength={180} onChange={(event) => setEditManga({ ...editManga, mangaka: event.target.value })} /></label>
        <label>Sinopse<textarea value={editManga.description} minLength={120} maxLength={600} rows={5} onChange={(event) => setEditManga({ ...editManga, description: event.target.value })} /></label>
        <label className={styles.checkbox}><input type="checkbox" checked={editManga.isAdult} onChange={(event) => { const isAdult = event.currentTarget.checked; setEditManga((current) => current ? { ...current, isAdult } : current); }} /> Marcar conteúdo adulto (+18)</label>
        <div className={styles.actions}><button type="button" onClick={() => setEditManga(null)}>Cancelar</button><button type="button" disabled={Boolean(busyID) || (editManga.description.trim().length < 120 && editManga.description !== mangas.find((item) => item.id === editManga.id)?.description)} onClick={() => void saveManga()}>{busyID === manga.id ? "Salvando…" : "Salvar"}</button></div>
      </div> : <><div className={styles.rowText}><strong>{manga.title}</strong><small>{manga.mangaka} · {manga.isAdult ? "+18" : "Livre"}</small></div><div className={styles.actions}><button type="button" onClick={() => setEditManga(manga)}>Editar</button><button className={styles.deleteMangaButton} data-variant="danger" type="button" disabled={Boolean(busyID)} onClick={() => setMangaToDelete(manga)}>{busyID === manga.id ? "Excluindo…" : "Excluir"}</button></div></>}</article>)}{!filteredMangas.length && <p className={styles.notice}>Nenhum manga encontrado.</p>}</div>
    </section>}

    {section === "mangaRequests" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>CATÁLOGO GLOBAL</span><h2>Pedidos de alteração</h2><p>Revise as propostas enviadas pelas scans. A aprovação altera os dados globais do manga.</p></div></div>
      {mangaRequests.length ? <div className={styles.list}>{mangaRequests.map((request) => <article className={styles.claim} key={request.id}><div className={styles.rowText}><strong>{request.mangaTitle}</strong><small>{[`Scan: ${request.groupName}`, `Solicitante: ${request.requesterName}${request.requesterUsername ? ` (@${request.requesterUsername})` : ""}`, formatRequestDate(request.createdAt)].filter(Boolean).join(" · ")}</small></div><div className={styles.proposedChanges}><strong>Alterações propostas</strong>{Object.entries(request.changes).filter(([key, value]) => key !== "trackerFields" && value !== null && value !== undefined && value !== "" && !(key === "removeCover" && value === false)).map(([key, value]) => { const current = mangas.find((manga) => manga.id === request.mangaID); return <div className={styles.changeRow} key={key}><span>{changeLabels[key] ?? key}</span>{key === "mangaCoverID" ? <div className={styles.changeValues}><p><small>Atual</small><RequestCoverPreview mediaID={current?.mangaCoverID} url={current?.mangaCoverMedia?.url ?? current?.mangaCover} /></p><p><small>Proposto</small><RequestCoverPreview mediaID={String(value)} /></p></div> : changeComparison(key, value, request).map((comparison, index) => <div className={styles.changeValues} key={`${key}-${index}`}><p><small>Atual</small>{comparison.before}</p><p><small>Proposto</small>{comparison.after}</p></div>)}</div>; })}</div><label>Nota administrativa<textarea maxLength={1000} rows={2} value={notes[request.id] ?? ""} onChange={(event) => setNotes({ ...notes, [request.id]: event.target.value })} /></label><div className={styles.actions}><button type="button" disabled={Boolean(busyID)} onClick={() => void reviewMangaRequest(request, false)}>{busyID === request.id ? "Salvando…" : "Recusar"}</button><button type="button" disabled={Boolean(busyID)} onClick={() => void reviewMangaRequest(request, true)}>{busyID === request.id ? "Salvando…" : "Aprovar alterações"}</button></div></article>)}</div> : <p className={styles.notice}>Nenhum pedido pendente.</p>}
    </section>}

    {section === "deletions" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>MODERAÇÃO</span><h2>Solicitações de exclusão</h2><p>As scans não excluem conteúdo diretamente. Revise a justificativa antes de remover a obra ou capítulo.</p></div></div>
      {deletionRequests.length ? <div className={styles.list}>{deletionRequests.map((request) => <article className={styles.claim} key={request.id}><div className={styles.rowText}><strong>{request.targetType === "MANGA" ? request.mangaTitle : `Capítulo ${request.chapterNumber ?? ""} · ${request.mangaTitle}`}</strong><small>{`Scan: ${request.groupName} · Solicitante: ${request.requesterName}${request.requesterUsername ? ` (@${request.requesterUsername})` : ""}`}</small></div><p><strong>Justificativa:</strong> {request.justification}</p><label>Nota administrativa<textarea maxLength={1000} rows={2} value={notes[request.id] ?? ""} onChange={(event) => setNotes({ ...notes, [request.id]: event.target.value })} /></label><div className={styles.actions}><button type="button" disabled={Boolean(busyID)} onClick={() => void reviewDeletion(request, false)}>Recusar</button><button type="button" disabled={Boolean(busyID)} onClick={() => setDeletionToApprove(request)}>{busyID === request.id ? "Processando…" : "Aprovar e excluir"}</button></div></article>)}</div> : <p className={styles.notice}>Nenhuma solicitação pendente.</p>}
    </section>}

    {section === "claims" && <section className={styles.panel}><div className={styles.panelHeading}><div><span className={styles.eyebrow}>REIVINDICAÇÕES</span><h2>Solicitações pendentes</h2><p>Revise as provas e decida sobre a propriedade do grupo.</p></div></div>
      {claims.length ? <div className={styles.list}>{claims.map((claim) => <article className={styles.claim} key={claim.id}><div className={styles.rowText}><strong>{claim.groupName}</strong><small>Solicitante: {claim.claimantName} (@{claim.claimantUsername}) · {new Date(claim.createdAt).toLocaleDateString("pt-BR")}</small></div><p><strong>Contato:</strong> {claim.contactEmail}</p><blockquote>{claim.proof}</blockquote><label>Nota administrativa<textarea maxLength={1000} rows={2} value={notes[claim.id] ?? ""} onChange={(event) => setNotes({ ...notes, [claim.id]: event.target.value })} /></label><div className={styles.actions}><button type="button" disabled={Boolean(busyID)} onClick={() => void reviewClaim(claim, false)}>{busyID === claim.id ? "Salvando…" : "Recusar"}</button><button type="button" disabled={Boolean(busyID)} onClick={() => void reviewClaim(claim, true)}>{busyID === claim.id ? "Salvando…" : "Aprovar e transferir"}</button></div></article>)}</div> : <p className={styles.notice}>Nenhuma reivindicação pendente.</p>}
    </section>}
    {mangaToDelete && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMangaToDelete(null); }}>
      <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="delete-manga-title" aria-describedby="delete-manga-description">
        <span className={modalStyles.icon} aria-hidden="true"><FiAlertTriangle /></span>
        <h2 id="delete-manga-title">Excluir obra?</h2>
        <p id="delete-manga-description">A obra “{mangaToDelete.title}” e todos os seus capítulos serão excluídos permanentemente. Essa ação não pode ser desfeita.</p>
        <div className={modalStyles.actions}>
          <button className={modalStyles.secondaryButton} type="button" onClick={() => setMangaToDelete(null)}>Cancelar</button>
          <button className={modalStyles.deleteConfirmButton} data-variant="danger" type="button" disabled={Boolean(busyID)} onClick={() => void removeManga(mangaToDelete)}>{busyID === mangaToDelete.id ? "Excluindo…" : "Excluir obra"}</button>
        </div>
      </section>
    </div>}
    {groupToDelete && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setGroupToDelete(null); }}>
      <section className={modalStyles.modal} role="alertdialog" aria-modal="true" aria-labelledby="delete-group-title" aria-describedby="delete-group-description">
        <span className={modalStyles.icon} aria-hidden="true"><FiAlertTriangle /></span>
        <h2 id="delete-group-title">Excluir grupo?</h2>
        <p id="delete-group-description">O grupo “{groupToDelete.name}”, seus capítulos, comentários e vínculos serão excluídos permanentemente. Essa ação não pode ser desfeita.</p>
        <div className={modalStyles.actions}>
          <button className={modalStyles.secondaryButton} type="button" onClick={() => setGroupToDelete(null)}>Cancelar</button>
          <button className={modalStyles.deleteConfirmButton} data-variant="danger" type="button" disabled={Boolean(busyID)} onClick={() => void removeGroup(groupToDelete)}>{busyID === groupToDelete.id ? "Excluindo…" : "Excluir grupo"}</button>
        </div>
      </section>
    </div>}
    {deletionToApprove && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeletionToApprove(null); }}>
      <section className={modalStyles.modal} role="alertdialog" aria-modal="true" aria-labelledby="approve-deletion-title" aria-describedby="approve-deletion-description">
        <span className={modalStyles.icon} aria-hidden="true"><FiAlertTriangle /></span>
        <h2 id="approve-deletion-title">Confirmar exclusão?</h2>
        <p id="approve-deletion-description">
          {deletionToApprove.targetType === "MANGA"
            ? <>A obra <strong>“{deletionToApprove.mangaTitle}”</strong> e todos os seus capítulos serão removidos permanentemente. Ela pode estar sendo utilizada por outras scans.</>
            : <>O capítulo <strong>{deletionToApprove.chapterNumber ?? ""}</strong> de <strong>“{deletionToApprove.mangaTitle}”</strong> será removido permanentemente.</>}
        </p>
        <p>Essa ação não pode ser desfeita. Confirme somente após verificar a justificativa e o impacto para a comunidade.</p>
        <div className={modalStyles.actions}>
          <button className={modalStyles.secondaryButton} type="button" onClick={() => setDeletionToApprove(null)}>Cancelar</button>
          <button className={modalStyles.deleteConfirmButton} data-variant="danger" type="button" disabled={Boolean(busyID)} onClick={() => { const request = deletionToApprove; setDeletionToApprove(null); void reviewDeletion(request, true); }}>Aprovar e excluir</button>
        </div>
      </section>
    </div>}
  </main>;
}
