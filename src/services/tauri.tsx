import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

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

export function getIpfsStorageStatus() {
  return invoke<IpfsStorageStatus>("get_ipfs_storage_status");
}

export async function assertScanStorageEnabled() {
  const status = await getIpfsStorageStatus();
  if (!status.enabled) {
    throw new Error("Ative o armazenamento das scans antes de criar grupos, adicionar mangas ou publicar capítulos.");
  }
  if (!status.running) {
    throw new Error("O nó IPFS das scans não está ativo. Reinicie o armazenamento na página de Armazenamento e tente publicar o capítulo novamente.");
  }
  if (status.storageError) {
    throw new Error(`Não foi possível verificar o armazenamento IPFS: ${status.storageError}`);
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
      apiUrl: "http://localhost:5000",
      authToken: token,
    });
  } finally {
    unlisten();
  }
}

export async function inspectMangaFolder(folder: string) {
  return invoke<ChapterFolderInfo[]>("inspect_manga_folder", { folder });
}
