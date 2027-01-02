import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FiMinus } from "react-icons/fi";
import { LuMaximize } from "react-icons/lu";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Group from "./pages/Group";
import Manga from "./pages/Manga";
import CreateChapter from "./pages/CreateChapter";
import Catalog from "./pages/Catalog";
import ManageGroup from "./pages/ManageGroup";
import Profile from "./pages/Profile";
import Storage from "./pages/Storage";
import Admin from "./pages/Admin";
import Security from "./pages/Security";
import Version from "./pages/Version";
import ReaderPinSync from "./components/ReaderPinSync";
import StorageTransferSync from "./components/StorageTransferSync";
import AppUpdater from "./components/AppUpdater";
import { setReaderNodeOnline, type Manga as MangaData } from "./services/graphql";
import "./App.css";

function WindowShell({ children }: { children: ReactNode }) {
  const appWindow = getCurrentWindow();
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const start = dragStart.current;
      if (!start || isDragging) return;

      const distance = Math.hypot(event.screenX - start.x, event.screenY - start.y);
      if (distance < 5) return;

      dragStart.current = null;
      setIsDragging(true);
      void appWindow.startDragging().finally(() => setIsDragging(false));
    };

    const handleMouseUp = () => {
      dragStart.current = null;
      setIsDragging(false);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [appWindow, isDragging]);

  return (
    <div className="windowShell">
      <header
        className={`windowTitlebar${isDragging ? " isDragging" : ""}`}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          if (event.detail === 2) {
            dragStart.current = null;
            void appWindow.toggleMaximize();
            return;
          }
          dragStart.current = { x: event.screenX, y: event.screenY };
        }}
      >
        <span className="windowTitle">Kraken Desktop</span>
        <div className="windowControls" onMouseDown={(event) => event.stopPropagation()}>
          <button type="button" aria-label="Minimizar" title="Minimizar" onClick={() => void appWindow.minimize()}>
            <FiMinus aria-hidden="true" />
          </button>
          <button type="button" aria-label="Maximizar ou restaurar" title="Maximizar ou restaurar" onClick={() => void appWindow.toggleMaximize()}>
            <LuMaximize aria-hidden="true" />
          </button>
          <button type="button" className="windowClose" aria-label="Fechar" title="Fechar" onClick={() => void appWindow.close()}>
            <span aria-hidden="true">⤬</span>
          </button>
        </div>
      </header>
      <div className="windowContent">{children}</div>
      <AppUpdater />
    </div>
  );
}

// Sua Sidebar importada normalmente
import { Sidebar } from "./shared/components/Sidebar/index.tsx";

// Definição estrita do tipo Page para evitar estados inválidos
type Page =
  | { name: "login" }
  | { name: "home" }
  | { name: "group"; groupId: string }
  | { name: "manga"; mangaId: string; groupId: string }
  | { name: "createChapter"; mangaId: string; groupId: string }
  | { name: "catalog"; groupId?: string; mangaID?: string; requestChange?: boolean }
  | { name: "manageGroup"; groupId?: string }
  | { name: "profile" }
  | { name: "security" }
  | { name: "storage" }
  | { name: "version" }
  | { name: "admin" };

export default function App() {
  const [page, setPage] = useState<Page>({ name: "login" });
  const [selectedManga, setSelectedManga] = useState<MangaData | null>(null);

  // 1. Se for a tela de login, renderiza pura (sem sidebar, sem flexbox, ocupa a tela toda)
  if (page.name === "login") {
    return <WindowShell><Login onLogin={() => setPage({ name: "home" })} /></WindowShell>;
  }

  // 2. Para qualquer outra página, o React monta esse bloco com Flexbox estrutural
  return <WindowShell>
    <div
      style={{
        display: "flex",
        width: "100vw",
        height: "100%",
        overflow: "hidden",
      }}
    >
      <ReaderPinSync />
      <StorageTransferSync />
      {/* 💥 AJUSTE AQUI: Passamos a função setPage para a Sidebar conseguir mudar as telas */}
      <Sidebar
        setPage={setPage}
        onAdmin={() => setPage({ name: "admin" })}
        onLogout={async () => {
          await setReaderNodeOnline(false).catch(() => undefined);
          localStorage.removeItem("token");
          localStorage.removeItem("user");
          setPage({ name: "login" });
        }}
      />

      {/* Área da direita que recebe as suas páginas e gerencia o scroll horizontal/vertical */}
      <main
        style={{
          flexGrow: 1,
          height: "100%",
          overflowY: "auto",
          padding: "24px",
        }}
      >
        <div style={{ width: "100%", maxWidth: "1280px", margin: "0 auto" }}>
          {page.name === "home" && (
            <Home
              onSelectGroup={(groupId: string) =>
                setPage({ name: "group", groupId })
              }
            />
          )}

          {page.name === "group" && (
            <Group
              groupId={page.groupId}
              onEditGroup={(groupId) => setPage({ name: "manageGroup", groupId })}
              onAddManga={(groupId) => setPage({ name: "catalog", groupId })}
              onNavigateStorage={() => setPage({ name: "storage" })}
              onSelectManga={(manga: MangaData) => {
                setSelectedManga(manga);
                setPage({ name: "manga", mangaId: manga.id, groupId: page.groupId });
              }}
            />
          )}

          {page.name === "manga" && selectedManga && (
            <Manga
              mangaId={page.mangaId}
              mangaData={selectedManga}
              groupId={page.groupId}
              onNavigateStorage={() => setPage({ name: "storage" })}
              onEditManga={(requestChange) => setPage({ name: "catalog", groupId: page.groupId, mangaID: page.mangaId, requestChange })}
              onCreateChapter={(mangaId: string) =>
                setPage({
                  name: "createChapter",
                  mangaId,
                  groupId: page.groupId,
                })
              }
            />
          )}

          {page.name === "createChapter" && (
            <CreateChapter
              mangaID={page.mangaId}
              groupID={page.groupId}
              back={() =>
                setPage({
                  name: "manga",
                  mangaId: page.mangaId,
                  groupId: page.groupId,
                })
              }
            />
          )}
          {page.name === "catalog" && <Catalog initialGroupID={page.groupId} initialMangaID={page.mangaID} initialRequestChange={page.requestChange} onBackToCatalog={() => setPage({ name: "catalog", groupId: page.groupId })} onNavigateGroup={(groupID) => setPage({ name: "group", groupId: groupID })} />}
          {page.name === "manageGroup" && <ManageGroup initialGroupID={page.groupId} onNavigateStorage={() => setPage({ name: "storage" })} onNavigateScans={() => setPage({ name: "home" })} />}
          {page.name === "profile" && <Profile />}
          {page.name === "security" && <Security />}
          {page.name === "storage" && <Storage />}
          {page.name === "version" && <Version />}
          {page.name === "admin" && <Admin />}
        </div>
      </main>
    </div>
  </WindowShell>;
}
