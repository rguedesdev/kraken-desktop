import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { API_URL } from "../api";

export interface ChapterUploadProgress {
  completed: number;
  total: number;
  fileName: string;
  stage: "ipfs" | "telegram" | "completed" | "failed";
  error: string | null;
}

export interface ChapterFolderInfo {
  path: string;
  folderName: string;
  pageNames: string[];
}

export interface IpfsStorageStatus {
  enabled: boolean;
  running: boolean;
  configuredStorageGb: number;
  effectiveStorageMax: string | null;
  usedBytes: number | null;
  storageError: string | null;
}

export interface StoragePaths {
  groupRepository: string;
  collaboratorRepository: string;
}

export function getIpfsStorageStatus() {
  return invoke<IpfsStorageStatus>("get_ipfs_storage_status");
}

export function getStoragePaths() {
  return invoke<StoragePaths>("get_storage_paths");
}

export async function assertScanStorageEnabled() {
  let status = await getIpfsStorageStatus();
  if (!status.enabled) {
    throw new Error("Ative o armazenamento das scans antes de criar grupos, adicionar mangas ou publicar capítulos.");
  }

  // Activating the node starts Kubo asynchronously. The preference is persisted
  // before the daemon finishes opening its API, so give an in-flight startup a
  // short grace period instead of rejecting a valid action immediately.
  if (!status.running) {
    const deadline = Date.now() + 90_000;
    while (!status.running && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      status = await getIpfsStorageStatus();
      if (!status.enabled) {
        throw new Error("Ative o armazenamento das scans antes de criar grupos, adicionar mangas ou publicar capítulos.");
      }
    }
  }
  if (!status.running) {
    throw new Error("O nó IPFS das scans não está ativo. Reinicie o armazenamento na página de Armazenamento e tente publicar o capítulo novamente.");
  }
  if (status.storageError) {
    throw new Error(status.storageError);
  }
  return status;
}

export function setIpfsStorageLimit(storageGb: number) {
  return invoke<number>("set_ipfs_storage_limit", { storageGb });
}

export function setGroupStorageEnabled(enabled: boolean) {
  return invoke<boolean>("set_group_storage_enabled", { enabled });
}

export function setReaderCollaborationEnabled(enabled: boolean) { return invoke<boolean>("set_reader_collaboration_enabled", { enabled }); }

export interface ReaderStorageStatus { enabled: boolean; running: boolean; configuredStorageGb: number; usedBytes: number; }
export function getReaderStorageStatus() { return invoke<ReaderStorageStatus>("get_reader_storage_status"); }
export function setCollaboratorStorageLimit(storageGb: number) { return invoke<number>("set_collaborator_storage_limit", { storageGb }); }
export function isReaderIpfsRunning() { return invoke<boolean>("is_reader_ipfs_running"); }
export function pinReaderContent(cid: string, telegramUrl?: string | null) {
  return invoke<void>("pin_reader_content", { cid, telegramUrl: telegramUrl ?? null });
}
export function restartStorageNodes(groupStorageGb: number, collaboratorStorageGb: number) {
  return invoke<void>("restart_storage_nodes", { groupStorageGb, collaboratorStorageGb });
}

export async function uploadFolder(folder: string, onProgress?: (progress: ChapterUploadProgress) => void) {
  const token = localStorage.getItem("token");
  if (!token) throw new Error("Faça login novamente para publicar o capítulo.");
  const unlisten = await listen<ChapterUploadProgress>("chapter-upload-progress", (event) => onProgress?.(event.payload));
  try {
    return await invoke<
      {
        name: string;
        cid: string;
        telegramUrl: string;
      }[]
    >("upload_folder_to_ipfs", {
      folder,
      apiUrl: API_URL,
      authToken: token,
    });
  } finally {
    unlisten();
  }
}

export function removeChapterPagesFromIpfs(cids: string[]) {
  return invoke<void>("remove_chapter_pages_from_ipfs", { cids });
}

export interface GroupStorageItem { cid: string; telegramUrl?: string | null }
export function pinGroupContent(items: GroupStorageItem[]) {
  return invoke<void>("pin_group_content", { items });
}
export function removeGroupContent(cids: string[]) {
  return invoke<void>("remove_group_content", { cids });
}
export function compactGroupStorage() {
  return invoke<boolean>("compact_group_storage");
}

export async function inspectMangaFolder(folder: string) {
  return invoke<ChapterFolderInfo[]>("inspect_manga_folder", { folder });
}
