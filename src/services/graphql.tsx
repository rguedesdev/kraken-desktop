import { GraphQLClient, gql, type RequestDocument, type Variables } from "graphql-request";
import { assertScanStorageEnabled } from "./tauri";

const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:5000").replace(/\/$/, "");
const client = new GraphQLClient(`${API_URL}/graphql`);

const LOCAL_COUNTRY_CODES = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(" ");
const localDisplayNames = new Intl.DisplayNames(["pt-BR"], { type: "region" });
const localFlagFromCode = (code: string) => code.replace(/./g, (letter) => String.fromCodePoint(127397 + letter.charCodeAt(0)));
const LOCAL_COUNTRIES: CountryOption[] = LOCAL_COUNTRY_CODES.map((code) => ({
  code,
  name: localDisplayNames.of(code) ?? code,
  flag: localFlagFromCode(code),
})).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

export interface UploadedMedia { id: string; url: string; originalName: string; size: number }
export type TranslationStatus = "ONGOING" | "PAUSED" | "COMPLETED";
export type GroupTeamRole = "TRANSLATOR" | "REVIEWER" | "EDITOR" | "UPLOADER" | "REDRAWER" | "CLEANER" | "RAW_PROVIDER";
export interface GroupTeamMember { id: string; userID: string; username: string; name: string; profilePicture?: string | null; role: GroupTeamRole; addedAt: string }
export interface GroupTeamCandidate { id: string; username: string; name: string; profilePicture?: string | null }
export interface MangaTranslation { mangaID: string; groupID: string; language: string; translationStatus: TranslationStatus; calculatedTranslationStatus: TranslationStatus; translationStatusOverride?: TranslationStatus | null; overridden: boolean; group: { id: string; name: string } }
export interface Trackers { myanimelist?: string | null; anilist?: string | null; animeplanet?: string | null; anidb?: string | null }
export interface Manga { id: string; title: string; aliases: string[]; mangaka: string; mangaCover?: string | null; mangaCoverMedia?: { url: string } | null; description: string; genders: string[]; demographics: string[]; trackers?: Trackers | null; isAdult: boolean; officialPublicationStatus?: "ONGOING" | "COMPLETED" | "HIATUS" | "UNKNOWN"; officialTotalChapters?: number | null; externalMetadata?: { malId?: number | null; lastSyncedAt?: string | null; lastSyncError?: string | null } | null; translations?: MangaTranslation[] }
export interface JikanMangaCandidate { malId: number; title: string; titleEnglish?: string | null; titleJapanese?: string | null; aliases: string[]; synopsis?: string | null; totalChapters?: number | null; publicationStatus: "ONGOING" | "COMPLETED" | "HIATUS" | "UNKNOWN"; rawStatus?: string | null; authors: string[]; genres: string[]; demographics: string[]; imageUrl?: string | null; malUrl?: string | null; type?: string | null; year?: number | null }
export interface SocialMedias { site?: string | null; discord?: string | null; x?: string | null; instagram?: string | null; facebook?: string | null; youtube?: string | null; tiktok?: string | null }
export interface Group { id: string; ownerID?: string; groupImage?: string | null; name: string; description: string; country: string; countryCode: string; countryFlag: string; isThirdParty?: boolean; translationLanguage: string; socialMedias?: SocialMedias | null; stats?: { mangas: number; chapters: number; followers: number; views: number; likes: number }; mangas?: Manga[]; teamMembers?: GroupTeamMember[] }
export interface CountryOption { code: string; name: string; flag: string }
export interface CurrentUser { id: string; name: string; username: string; email: string; profilePicture?: string | null; accountType: string; preferences: { showAdultContent: boolean }; twoFactor: { enabled: boolean; method?: "APP" | "EMAIL" | null }; socialMedias?: Record<string, string | null> | null; trackers?: Trackers | null; groups: Group[] }
export interface Chapter { id: string; chapterNumber: number; chapterTitle: string }
export interface ChapterDeletionData { id: string; pages: string[]; telegramPages: string[] }
export interface ReaderPinRequest { cid: string; telegramUrl?: string | null }
export interface GroupStorageTransferItem { cid: string; telegramUrl?: string | null }
export interface GroupStorageTransfer { id: string; groupID: string; groupName: string; direction: "INCOMING" | "CLEANUP"; status: "PENDING" | "CLEANUP_PENDING" | "COMPLETED"; items: GroupStorageTransferItem[]; lastError?: string | null; createdAt: string; updatedAt: string }
export interface AdminDashboard { users: number; groups: number; mangas: number; popularShopItems: { itemId: string; buyers: number }[] }
export interface AdminFinanceFeeTotal { currency: string; totalFees: number; providerFees: number; platformFees: number }
export interface AdminFinanceSummary { transactionCount: number; feeTotals: AdminFinanceFeeTotal[] }
export interface AdminFinanceTransaction { id: string; type: string; direction: "BUY" | "SELL"; asset: string; amount: string; quoteAsset: string; quoteAmount: string; price: string; sequence: number; hash: string; transactionKind: string; feeRate: number; feeAmount: number; feeCurrency: string; providerFeeRate: number; providerFeeAmount: number; providerFeeCurrency: string; paymentProvider: string; providerTransactionId?: string | null; createdAt: string }
export interface AdminAnalyticsDay { date: string; uniqueVisitors: number; sessions: number; pageViews: number }
export type AdminAnalyticsPeriod = "TODAY" | "LAST_7_DAYS" | "LAST_30_DAYS" | "CURRENT_MONTH";
export interface AdminAnalytics { days: number; from: string; to: string; uniqueVisitors: number; sessions: number; pageViews: number; averageSessionSeconds: number; averageChapterSeconds: number; daily: AdminAnalyticsDay[] }
export interface AdminGroup { id: string; name: string; description: string; country: string; suspended: boolean; ownerName: string; ownerUsername: string }
export interface AdminManga { id: string; title: string; description: string; mangaka: string; aliases: string[]; genders: string[]; demographics: string[]; trackers?: Trackers | null; mangaCover?: string | null; mangaCoverID?: string | null; mangaCoverMedia?: { url: string } | null; isAdult: boolean }
export interface AdminGroupClaim { id: string; groupID: string; groupName: string; groupImage?: string | null; claimantName: string; claimantUsername: string; contactEmail: string; proof: string; createdAt: string; socialMedias?: Record<string, string | null> | null }
export interface MangaChangeRequest { id: string; mangaID: string; mangaTitle: string; groupID: string; groupName: string; requesterName: string; requesterUsername: string; requesterID: string; changes: { title?: string; aliases?: string[]; description?: string; mangaka?: string; genders?: string[]; demographics?: string[]; trackers?: Trackers; trackerFields: string[]; isAdult?: boolean; mangaCoverID?: string; removeCover?: boolean }; status: "PENDING" | "PROCESSING" | "APPROVED" | "REJECTED"; createdAt: string | null; reviewNote?: string | null }
export interface AdminDeletionRequest { id: string; targetType: "MANGA" | "CHAPTER"; targetID: string; mangaID: string; mangaTitle: string; chapterNumber?: number | null; chapterTitle?: string | null; groupID: string; groupName: string; requesterName: string; requesterUsername: string; justification: string; status: "PENDING" | "APPROVED" | "REJECTED"; createdAt: string; reviewNote?: string | null }

async function request<T>(document: RequestDocument, variables?: Variables): Promise<T> {
  try {
    return await client.request<T>(document, variables);
  } catch (error) {
    const responseErrors = typeof error === "object" && error !== null && "response" in error
      ? (error as { response?: { errors?: Array<{ message?: string }> } }).response?.errors
      : undefined;
    const message = responseErrors?.[0]?.message;
    if (message) throw new Error(message, { cause: error });
    throw error;
  }
}

function setAuthHeader() {
  const token = localStorage.getItem("token");
  client.setHeader("Authorization", token ? `Bearer ${token}` : "");
}

export async function signIn(login: string, password: string) {
  return request<{ signIn: { token?: string | null; requiresTwoFactor: boolean; challengeID?: string | null; twoFactorMethod?: "APP" | "EMAIL" | null } }>(gql`mutation ($data: SignInInput!) { signIn(data: $data) { token requiresTwoFactor challengeID twoFactorMethod } }`, { data: { login, password } });
}

export async function completeTwoFactorSignIn(challengeID: string, code?: string, recoveryCode?: string) {
  return request<{ completeTwoFactorSignIn: { token?: string | null } }>(gql`mutation($challengeID:String!,$code:String,$recoveryCode:String){completeTwoFactorSignIn(challengeID:$challengeID,code:$code,recoveryCode:$recoveryCode){token}}`, { challengeID, code: code || null, recoveryCode: recoveryCode || null });
}

export async function getMe() {
  setAuthHeader();
  const result = await request<{ me: CurrentUser }>(gql`
    query {
      me {
        id name username email profilePicture accountType preferences { showAdultContent } twoFactor { enabled method } socialMedias { site discord telegram x instagram facebook youtube tiktok bluesky } trackers { myanimelist anilist animeplanet anidb }
        groups { id groupImage name description country countryCode countryFlag translationLanguage socialMedias { site discord x instagram facebook youtube tiktok } stats { mangas chapters followers views likes } mangas { id title aliases mangaka mangaCover description genders demographics trackers{myanimelist anilist animeplanet anidb} isAdult officialPublicationStatus officialTotalChapters externalMetadata{malId lastSyncedAt lastSyncError} translations{mangaID groupID language translationStatus calculatedTranslationStatus translationStatusOverride overridden group{id name}} } }
      }
    }
  `);
  return result.me;
}

export async function setReaderNodeOnline(online: boolean) {
  setAuthHeader();
  const result = await request<{ setReaderNodeOnline: boolean }>(gql`mutation($online:Boolean!){setReaderNodeOnline(online:$online)}`, { online });
  return result.setReaderNodeOnline;
}

export async function getReaderPinRequests() {
  setAuthHeader();
  const result = await request<{ readerPinRequests: ReaderPinRequest[] }>(gql`query{readerPinRequests(limit:100){cid telegramUrl}}`);
  return result.readerPinRequests;
}

export async function acknowledgeReaderPinRequests(cids: string[]) {
  if (!cids.length) return 0;
  setAuthHeader();
  const result = await request<{ acknowledgeReaderPinRequests: number }>(gql`mutation($cids:[String!]!){acknowledgeReaderPinRequests(cids:$cids)}`, { cids });
  return result.acknowledgeReaderPinRequests;
}

export async function getGroupStorageTransfers() {
  setAuthHeader();
  const result = await request<{ groupStorageTransfers: GroupStorageTransfer[] }>(gql`query{groupStorageTransfers{id groupID groupName direction status items{cid telegramUrl} lastError createdAt updatedAt}}`);
  return result.groupStorageTransfers;
}

export async function finishGroupStorageTransfer(id: string, error?: string | null) {
  setAuthHeader();
  const result = await request<{ finishGroupStorageTransfer: GroupStorageTransfer }>(gql`mutation($id:ID!,$error:String){finishGroupStorageTransfer(id:$id,error:$error){id status lastError}}`, { id, error: error ?? null });
  return result.finishGroupStorageTransfer;
}

export async function finishGroupStorageCleanup(id: string, error?: string | null) {
  setAuthHeader();
  const result = await request<{ finishGroupStorageCleanup: GroupStorageTransfer }>(gql`mutation($id:ID!,$error:String){finishGroupStorageCleanup(id:$id,error:$error){id status lastError}}`, { id, error: error ?? null });
  return result.finishGroupStorageCleanup;
}

export async function uploadImage(file: File, purpose: "USER_AVATAR" | "GROUP_IMAGE" | "MANGA_COVER") {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(`${API_URL}/uploads/images?purpose=${purpose}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${localStorage.getItem("token") ?? ""}` },
    body: form,
  });
  const body = await response.json() as { error?: string; media?: UploadedMedia };
  if (!response.ok || !body.media) throw new Error(body.error ?? "Falha no upload.");
  return body.media;
}

export async function getMedia(id: string) {
  setAuthHeader();
  const result = await request<{ media: UploadedMedia | null }>(gql`query($id:ID!){media(id:$id){id url originalName size}}`, { id });
  return result.media;
}

export async function discardImage(id: string) {
  const response = await fetch(`${API_URL}/uploads/images/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${localStorage.getItem("token") ?? ""}` },
  });
  if (!response.ok && response.status !== 404) throw new Error("Falha ao descartar a imagem.");
}

export async function getCountries() {
  setAuthHeader();
  try {
    const result = await request<{ countries: CountryOption[] }>(gql`query { countries { code name flag } }`);
    return result.countries;
  } catch (error) {
    console.warn("Não foi possível carregar os países pela API. Usando a lista local.", error);
    return LOCAL_COUNTRIES;
  }
}

export async function searchMangas(query: string) {
  setAuthHeader();
  const result = await request<{ searchMangas: Manga[] }>(gql`query($query:String!){searchMangas(query:$query){id title aliases mangaka mangaCover mangaCoverMedia{url} description genders demographics trackers{myanimelist anilist animeplanet anidb} isAdult officialPublicationStatus officialTotalChapters externalMetadata{malId lastSyncedAt lastSyncError} translations{mangaID groupID language translationStatus calculatedTranslationStatus translationStatusOverride overridden group{id name}}}}`, { query });
  return result.searchMangas;
}

export async function searchJikanMangas(query: string) {
  setAuthHeader();
  const result = await request<{ searchJikanMangas: JikanMangaCandidate[] }>(gql`query($query:String!){searchJikanMangas(query:$query){malId title titleEnglish titleJapanese aliases synopsis totalChapters publicationStatus rawStatus authors genres demographics imageUrl malUrl type year}}`, { query });
  return result.searchJikanMangas;
}

export async function getJikanManga(malId: number) {
  setAuthHeader();
  const result = await request<{ jikanManga: JikanMangaCandidate }>(gql`query($malId:Int!){jikanManga(malId:$malId){malId title titleEnglish titleJapanese aliases synopsis totalChapters publicationStatus rawStatus authors genres demographics imageUrl malUrl type year}}`, { malId });
  return result.jikanManga;
}

export async function createManga(groupID: string, data: Record<string, unknown>) {
  await assertScanStorageEnabled();
  setAuthHeader();
  const result = await request<{ createManga: Manga }>(gql`mutation($groupID:ID!,$data:CreateMangaInput!){createManga(groupID:$groupID,data:$data){id title aliases mangaka mangaCover description genders trackers{myanimelist anilist animeplanet anidb} isAdult}}`, { groupID, data });
  return result.createManga;
}

export async function updateManga(id: string, data: Record<string, unknown>) {
  setAuthHeader();
  const result = await request<{ updateManga: Manga }>(gql`mutation($id:ID!,$data:UpdateMangaInput!){updateManga(id:$id,data:$data){id title aliases mangaka mangaCover description genders trackers{myanimelist anilist animeplanet anidb} isAdult}}`, { id, data });
  return result.updateManga;
}

export async function createMangaChangeRequest(groupID: string, mangaID: string, changes: Record<string, unknown>) {
  setAuthHeader();
  const result = await request<{ createMangaChangeRequest: MangaChangeRequest }>(gql`mutation($groupID:ID!,$mangaID:ID!,$changes:MangaChangeRequestInput!){createMangaChangeRequest(groupID:$groupID,mangaID:$mangaID,changes:$changes){id mangaID mangaTitle groupID groupName requesterName requesterUsername requesterID changes{title aliases description mangaka genders demographics trackers{myanimelist anilist animeplanet anidb} trackerFields isAdult mangaCoverID removeCover} status createdAt reviewNote}}`, { groupID, mangaID, changes });
  return result.createMangaChangeRequest;
}

export async function updateGroupManga(groupID: string, mangaID: string, data: { description?: string; mangaCoverID?: string }) {
  setAuthHeader();
  const result = await request<{ updateGroupManga: Manga }>(gql`mutation($groupID:ID!,$mangaID:ID!,$data:UpdateGroupMangaInput!){updateGroupManga(groupID:$groupID,mangaID:$mangaID,data:$data){id title mangaCover description}}`, { groupID, mangaID, data });
  return result.updateGroupManga;
}

export async function addMangaToGroup(mangaID: string, groupID: string, translationLanguage?: string) {
  await assertScanStorageEnabled();
  setAuthHeader();
  const result = await request<{ addMangaToGroup: Pick<Manga, "id" | "title"> }>(gql`mutation($mangaID:ID!,$groupID:ID!,$language:String){addMangaToGroup(mangaID:$mangaID,groupID:$groupID,translationLanguage:$language){id title}}`, { mangaID, groupID, language: translationLanguage });
  return result.addMangaToGroup;
}

export async function createGroup(data: Record<string, unknown>) {
  await assertScanStorageEnabled();
  setAuthHeader();
  const result = await request<{ createGroup: Group }>(gql`mutation($data:CreateGroupInput!){createGroup(data:$data){id name description country countryCode countryFlag isThirdParty translationLanguage groupImage socialMedias{site discord x instagram facebook youtube tiktok}}}`, { data });
  return result.createGroup;
}

export async function updateGroup(id: string, data: Record<string, unknown>) {
  setAuthHeader();
  const result = await request<{ updateGroup: Group }>(gql`mutation($id:ID!,$data:UpdateGroupInput!){updateGroup(id:$id,data:$data){id name description country countryCode countryFlag translationLanguage groupImage socialMedias{site discord x instagram facebook youtube tiktok}}}`, { id, data });
  return result.updateGroup;
}

export async function updateMyProfile(data: Record<string, unknown>) {
  setAuthHeader();
  const result = await request<{ updateMyProfile: CurrentUser }>(gql`mutation($data:UpdateProfileInput!){updateMyProfile(data:$data){id name username email profilePicture accountType preferences{showAdultContent} socialMedias{site discord telegram x instagram facebook youtube tiktok bluesky} trackers{myanimelist anilist animeplanet anidb} groups{id}}}`, { data });
  return result.updateMyProfile;
}

export async function changePassword(currentPassword: string, newPassword: string, confirmPassword: string, twoFactorCode?: string) {
  setAuthHeader();
  return request<{ changePassword: boolean }>(gql`mutation($currentPassword:String!,$newPassword:String!,$confirmPassword:String!,$twoFactorCode:String){changePassword(currentPassword:$currentPassword,newPassword:$newPassword,confirmPassword:$confirmPassword,twoFactorCode:$twoFactorCode)}`, { currentPassword, newPassword, confirmPassword, twoFactorCode: twoFactorCode || null });
}

export async function beginTwoFactorSetup(method: "APP" | "EMAIL") {
  setAuthHeader();
  return (await request<{ beginTwoFactorSetup: { method: "APP" | "EMAIL"; secret?: string | null; otpauthURI?: string | null; recoveryCodes: string[] } }>(gql`mutation($method:TwoFactorMethod!){beginTwoFactorSetup(method:$method){method secret otpauthURI recoveryCodes}}`, { method })).beginTwoFactorSetup;
}

export async function confirmTwoFactorSetup(code: string) {
  setAuthHeader();
  return (await request<{ confirmTwoFactorSetup: CurrentUser }>(gql`mutation($code:String!){confirmTwoFactorSetup(code:$code){id name username email profilePicture accountType preferences{showAdultContent} twoFactor{enabled method} groups{id}}}`, { code })).confirmTwoFactorSetup;
}

export async function disableTwoFactor(password: string, code?: string) {
  setAuthHeader();
  return (await request<{ disableTwoFactor: CurrentUser }>(gql`mutation($password:String!,$code:String){disableTwoFactor(password:$password,code:$code){id name username email profilePicture accountType preferences{showAdultContent} twoFactor{enabled method} groups{id}}}`, { password, code: code || null })).disableTwoFactor;
}

export async function getGroup(id: string) {
  setAuthHeader();
  const result = await request<{ group: Group }>(gql`
      query GetGroup($id: ID!) {
      group(id: $id) { id ownerID name description groupImage country countryCode countryFlag translationLanguage teamMembers { id userID username name profilePicture role addedAt } socialMedias { site discord x instagram facebook youtube tiktok } mangas { id title aliases description mangaka genders mangaCover trackers{myanimelist anilist animeplanet anidb} isAdult officialPublicationStatus officialTotalChapters externalMetadata{malId lastSyncedAt lastSyncError} translations{mangaID groupID language translationStatus calculatedTranslationStatus translationStatusOverride overridden group{id name}} } }
    }
  `, { id });
  return result.group;
}

export async function findGroupTeamCandidates(groupID: string, search: string) {
  setAuthHeader();
  const result = await request<{ groupTeamCandidates: GroupTeamCandidate[] }>(
    gql`query($groupID:ID!,$search:String!){groupTeamCandidates(groupID:$groupID,search:$search){id name username profilePicture}}`,
    { groupID, search },
  );
  return result.groupTeamCandidates;
}

export async function setGroupTeamMember(groupID: string, memberID: string, role: GroupTeamRole) {
  setAuthHeader();
  const result = await request<{ setGroupTeamMember: GroupTeamMember }>(
    gql`mutation($groupID:ID!,$memberID:ID!,$role:GroupTeamRole!){setGroupTeamMember(groupID:$groupID,memberID:$memberID,role:$role){id userID username name profilePicture role addedAt}}`,
    { groupID, memberID, role },
  );
  return result.setGroupTeamMember;
}

export async function removeGroupTeamMember(groupID: string, memberID: string) {
  setAuthHeader();
  const result = await request<{ removeGroupTeamMember: boolean }>(
    gql`mutation($groupID:ID!,$memberID:ID!){removeGroupTeamMember(groupID:$groupID,memberID:$memberID)}`,
    { groupID, memberID },
  );
  return result.removeGroupTeamMember;
}

export async function getGroupOwnerID(groupID: string) {
  setAuthHeader();
  const result = await request<{ group: { id: string; ownerID: string } | null }>(gql`
    query GetGroupOwner($id: ID!) { group(id: $id) { id ownerID } }
  `, { id: groupID });
  return result.group?.ownerID ?? null;
}

export async function getMangaChapters(mangaId: string, groupId: string) {
  setAuthHeader();
  const result = await request<{ chaptersByManga: Chapter[] }>(gql`
    query GetChapters($mangaId: ID!, $groupId: ID!) {
      chaptersByManga(mangaId: $mangaId, groupId: $groupId) { id chapterNumber chapterTitle }
    }
  `, { mangaId, groupId });
  return result.chaptersByManga;
}

export async function getExistingChapterNumbers(mangaID: string, groupID: string) {
  setAuthHeader();
  const result = await request<{ existingChapterNumbers: number[] }>(gql`query($mangaID:ID!,$groupID:ID!){existingChapterNumbers(mangaID:$mangaID,groupID:$groupID)}`, { mangaID, groupID });
  return result.existingChapterNumbers;
}

export async function createChapter(input: { manga: string; group: string; chapterNumber: number; chapterTitle: string; chapterType: "MAIN" | "EXTRA" | "SPECIAL" | "ONESHOT"; pages: string[]; telegramPages: string[] }) {
  await assertScanStorageEnabled();
  setAuthHeader();
  return request<{ createChapter: { id: string } }>(gql`
    mutation ($manga: ID!, $group: ID!, $data: CreateChapterInput!) {
      createChapter(mangaID: $manga, groupID: $group, data: $data) { id }
    }
  `, { manga: input.manga, group: input.group, data: { chapterNumber: input.chapterNumber, chapterTitle: input.chapterTitle, chapterType: input.chapterType, pages: input.pages, telegramPages: input.telegramPages } });
}

export async function setTranslationStatusOverride(mangaID: string, groupID: string, status: TranslationStatus | null) {
  setAuthHeader();
  const result = await request<{ setTranslationStatusOverride: MangaTranslation }>(gql`mutation($mangaID:ID!,$groupID:ID!,$status:TranslationStatus){setTranslationStatusOverride(mangaID:$mangaID,groupID:$groupID,status:$status){mangaID groupID language translationStatus calculatedTranslationStatus translationStatusOverride overridden group{id name}}}`, { mangaID, groupID, status });
  return result.setTranslationStatusOverride;
}

export async function syncMangaExternalMetadata(mangaID: string) {
  setAuthHeader();
  const result = await request<{ syncMangaExternalMetadata: Manga }>(gql`mutation($mangaID:ID!){syncMangaExternalMetadata(mangaID:$mangaID){id officialPublicationStatus officialTotalChapters externalMetadata{malId lastSyncedAt lastSyncError}}}`, { mangaID });
  return result.syncMangaExternalMetadata;
}

export async function linkMangaExternalMetadata(mangaID: string, malId: number) {
  setAuthHeader();
  const result = await request<{ linkMangaExternalMetadata: Manga }>(gql`mutation($mangaID:ID!,$malId:Int!){linkMangaExternalMetadata(mangaID:$mangaID,malId:$malId){id officialPublicationStatus officialTotalChapters externalMetadata{malId lastSyncedAt lastSyncError}}}`, { mangaID, malId });
  return result.linkMangaExternalMetadata;
}

export async function getAdminDashboard() {
  setAuthHeader();
  const result = await request<{ adminDashboard: AdminDashboard }>(gql`query{adminDashboard{users groups mangas popularShopItems{itemId buyers}}}`);
  return result.adminDashboard;
}

export async function getAdminFinanceSummary(from?: string, to?: string) {
  setAuthHeader();
  const result = await request<{ adminFinanceSummary: AdminFinanceSummary }>(gql`query($from:String,$to:String){adminFinanceSummary(from:$from,to:$to){transactionCount feeTotals{currency totalFees providerFees platformFees}}}`, { from: from ?? null, to: to ?? null });
  return result.adminFinanceSummary;
}

export async function getAdminFinanceTransactions(transactionID?: string, limit = 50) {
  setAuthHeader();
  const result = await request<{ adminFinanceTransactions: AdminFinanceTransaction[] }>(gql`query($transactionID:ID,$limit:Int){adminFinanceTransactions(transactionID:$transactionID,limit:$limit){id type direction asset amount quoteAsset quoteAmount price sequence hash transactionKind feeRate feeAmount feeCurrency providerFeeRate providerFeeAmount providerFeeCurrency paymentProvider providerTransactionId createdAt}}`, { transactionID: transactionID?.trim() || null, limit });
  return result.adminFinanceTransactions;
}

export async function getAdminGroups() {
  setAuthHeader();
  const result = await request<{ adminGroups: AdminGroup[] }>(gql`query{adminGroups{id name description country suspended ownerName ownerUsername}}`);
  return result.adminGroups;
}

export async function updateAdminGroup(id: string, name: string, description: string) {
  setAuthHeader();
  const result = await request<{ adminUpdateGroup: AdminGroup }>(gql`mutation($id:ID!,$name:String!,$description:String!){adminUpdateGroup(id:$id,name:$name,description:$description){id name description country suspended ownerName ownerUsername}}`, { id, name, description });
  return result.adminUpdateGroup;
}

export async function setAdminGroupSuspended(id: string, suspended: boolean) {
  setAuthHeader();
  const result = await request<{ adminSetGroupSuspended: AdminGroup }>(gql`mutation($id:ID!,$suspended:Boolean!){adminSetGroupSuspended(id:$id,suspended:$suspended){id name description country suspended ownerName ownerUsername}}`, { id, suspended });
  return result.adminSetGroupSuspended;
}

export async function deleteAdminGroup(id: string) {
  setAuthHeader();
  const result = await request<{ adminDeleteGroup: boolean }>(gql`mutation($id:ID!){adminDeleteGroup(id:$id)}`, { id });
  return result.adminDeleteGroup;
}

export async function deleteAdminManga(id: string) {
  setAuthHeader();
  const result = await request<{ adminDeleteManga: boolean }>(gql`mutation($id:ID!){adminDeleteManga(id:$id)}`, { id });
  return result.adminDeleteManga;
}

export async function deleteAdminChapter(id: string) {
  setAuthHeader();
  const result = await request<{ adminDeleteChapter: boolean }>(gql`mutation($id:ID!){adminDeleteChapter(id:$id)}`, { id });
  return result.adminDeleteChapter;
}

export async function getChapterDeletionData(id: string) {
  setAuthHeader();
  const result = await request<{ chapter: ChapterDeletionData | null }>(gql`query($id:ID!){chapter(id:$id){id pages telegramPages}}`, { id });
  return result.chapter;
}

export async function getMangaDeletionData(id: string) {
  setAuthHeader();
  const result = await request<{ manga: { chapters: ChapterDeletionData[] } | null }>(gql`query($id:ID!){manga(id:$id){chapters{id pages telegramPages}}}`, { id });
  return result.manga?.chapters ?? [];
}

export async function requestDeletion(targetType: "MANGA" | "CHAPTER", targetID: string, justification: string) {
  setAuthHeader();
  const result = await request<{ requestDeletion: { id: string; status: string } }>(gql`mutation($targetType:DeletionTargetType!,$targetID:ID!,$justification:String!){requestDeletion(targetType:$targetType,targetID:$targetID,justification:$justification){id status}}`, { targetType, targetID, justification });
  return result.requestDeletion;
}

export async function getAdminMangas() {
  setAuthHeader();
  const result = await request<{ adminMangas: AdminManga[] }>(gql`query{adminMangas{id title description mangaka aliases genders demographics trackers{myanimelist anilist animeplanet anidb} mangaCover mangaCoverID mangaCoverMedia{url} isAdult}}`);
  return result.adminMangas;
}

export async function getAdminAnalytics(period: AdminAnalyticsPeriod = "LAST_7_DAYS") {
  setAuthHeader();
  const result = await request<{ adminAnalytics: AdminAnalytics }>(gql`query($period:AnalyticsPeriod!){adminAnalytics(period:$period){days from to uniqueVisitors sessions pageViews averageSessionSeconds averageChapterSeconds daily{date uniqueVisitors sessions pageViews}}}`, { period });
  return result.adminAnalytics;
}

export async function getAdminMangaChangeRequests() {
  setAuthHeader();
  const result = await request<{ adminMangaChangeRequests: MangaChangeRequest[] }>(gql`query{adminMangaChangeRequests{id mangaID mangaTitle groupID groupName requesterName requesterUsername requesterID changes{title aliases description mangaka genders demographics trackers{myanimelist anilist animeplanet anidb} trackerFields isAdult mangaCoverID removeCover} status createdAt reviewNote}}`);
  return result.adminMangaChangeRequests;
}

export async function getAdminDeletionRequests() {
  setAuthHeader();
  const result = await request<{ adminDeletionRequests: AdminDeletionRequest[] }>(gql`query{adminDeletionRequests{id targetType targetID mangaID mangaTitle chapterNumber chapterTitle groupID groupName requesterName requesterUsername justification status createdAt reviewNote}}`);
  return result.adminDeletionRequests;
}

export async function reviewAdminDeletionRequest(id: string, approve: boolean, note?: string) {
  setAuthHeader();
  const result = await request<{ adminReviewDeletionRequest: AdminDeletionRequest }>(gql`mutation($id:ID!,$approve:Boolean!,$note:String){adminReviewDeletionRequest(id:$id,approve:$approve,note:$note){id status}}`, { id, approve, note: note?.trim() || null });
  return result.adminReviewDeletionRequest;
}

export async function reviewAdminMangaChangeRequest(id: string, approve: boolean, note?: string) {
  setAuthHeader();
  const result = await request<{ adminReviewMangaChangeRequest: MangaChangeRequest }>(gql`mutation($id:ID!,$approve:Boolean!,$note:String){adminReviewMangaChangeRequest(id:$id,approve:$approve,note:$note){id mangaID mangaTitle groupID groupName requesterName requesterUsername requesterID changes{title aliases description mangaka genders demographics trackers{myanimelist anilist animeplanet anidb} trackerFields isAdult mangaCoverID removeCover} status createdAt reviewNote}}`, { id, approve, note: note?.trim() || null });
  return result.adminReviewMangaChangeRequest;
}

export async function updateAdminManga(manga: AdminManga, original: AdminManga) {
  setAuthHeader();
  const data = {
    ...(manga.title !== original.title ? { title: manga.title } : {}),
    ...(manga.description !== original.description ? { description: manga.description } : {}),
    ...(manga.mangaka !== original.mangaka ? { mangaka: manga.mangaka } : {}),
    isAdult: manga.isAdult,
  };
  const result = await request<{ updateManga: AdminManga }>(gql`mutation($id:ID!,$data:UpdateMangaInput!){updateManga(id:$id,data:$data){id title description mangaka isAdult}}`, { id: manga.id, data });
  return result.updateManga;
}

export async function getAdminGroupClaims() {
  setAuthHeader();
  const result = await request<{ groupClaims: AdminGroupClaim[] }>(gql`query{groupClaims{id groupID groupName groupImage claimantName claimantUsername contactEmail proof createdAt socialMedias{site discord telegram x instagram facebook youtube tiktok bluesky orkut}}}`);
  return result.groupClaims;
}

export async function reviewAdminGroupClaim(id: string, approve: boolean, note?: string) {
  setAuthHeader();
  const result = await request<{ reviewGroupClaim: { id: string } }>(gql`mutation($id:ID!,$approve:Boolean!,$note:String){reviewGroupClaim(id:$id,approve:$approve,note:$note){id}}`, { id, approve, note: note?.trim() || null });
  return result.reviewGroupClaim;
}
