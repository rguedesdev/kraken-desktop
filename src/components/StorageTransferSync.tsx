import { useEffect } from "react";

import {
  finishGroupStorageCleanup,
  finishGroupStorageTransfer,
  getGroupStorageTransfers,
} from "../services/graphql";
import {
  getIpfsStorageStatus,
  compactGroupStorage,
  pinGroupContent,
  removeGroupContent,
} from "../services/tauri";

const POLL_INTERVAL_MS = 20_000;

export default function StorageTransferSync() {
  useEffect(() => {
    let stopped = false;
    let running = false;
    let initialCompactionChecked = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const processTransfers = async () => {
      if (stopped || running || !localStorage.getItem("token")) return;
      running = true;
      try {
        const storage = await getIpfsStorageStatus();
        if (!storage.enabled || !storage.running) return;
        if (!initialCompactionChecked) {
          initialCompactionChecked = true;
          await compactGroupStorage().catch((error) => console.warn("Não foi possível compactar o repositório IPFS ao iniciar.", error));
        }
        const transfers = await getGroupStorageTransfers();
        for (const transfer of transfers) {
          if (stopped) break;
          try {
            if (transfer.direction === "INCOMING") {
              await pinGroupContent(transfer.items);
              await finishGroupStorageTransfer(transfer.id);
            } else {
              await removeGroupContent(transfer.items.map((item) => item.cid));
              await finishGroupStorageCleanup(transfer.id);
              await compactGroupStorage().catch((error) => console.warn("Não foi possível compactar o repositório IPFS após a limpeza.", error));
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : "Não foi possível concluir a transferência de armazenamento.";
            if (transfer.direction === "INCOMING") await finishGroupStorageTransfer(transfer.id, message).catch(() => undefined);
            else await finishGroupStorageCleanup(transfer.id, message).catch(() => undefined);
            console.warn("Falha na transferência de armazenamento do grupo.", transfer.groupName, error);
          }
        }
      } catch (error) {
        console.warn("Falha ao consultar transferências de armazenamento.", error);
      } finally {
        running = false;
        if (!stopped) timer = setTimeout(() => void processTransfers(), POLL_INTERVAL_MS);
      }
    };

    void processTransfers();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
