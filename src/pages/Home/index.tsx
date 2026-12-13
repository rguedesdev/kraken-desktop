// Imports Principais
import { useEffect, useState } from "react";

// Requisições GraphQL
import { getMe, type CurrentUser } from "../../services/graphql";

// Style Sheet CSS
import styles from "./home.module.css";

// Imagens
import GroupPlaceholder from "../../assets/group-placeholder.svg";

// Icones
import { HiOutlineBookOpen } from "react-icons/hi2";
import { BiHash } from "react-icons/bi";
import { MdVerified } from "react-icons/md";
import { ImMakeGroup } from "react-icons/im";
import { LoadingScreen } from "../../shared/components/LoadingScreen";

const scanBadgeTiers = [
  { name: "Sapphire", hex: "#0F52BA", minimumMangas: 100 },
  { name: "Ruby", hex: "#E0115F", minimumMangas: 60 },
  { name: "Emerald", hex: "#00674F", minimumMangas: 50 },
  { name: "Obsidian", hex: "#0B0B0B", minimumMangas: 45 },
  { name: "Amethyst", hex: "#4C1D95", minimumMangas: 40 },
  { name: "Aquamarine", hex: "#13B3AC", minimumMangas: 35 },
  { name: "Amber", hex: "#FF9C33", minimumMangas: 30 },
  { name: "Peridot", hex: "#A2D86B", minimumMangas: 25 },
  { name: "Morganite", hex: "#F7A8B8", minimumMangas: 20 },
  { name: "Pearl", hex: "#EAE0C8", minimumMangas: 15 },
  { name: "Gold", hex: "#DAA520", minimumMangas: 10 },
  { name: "Silver", hex: "#C0C0C0", minimumMangas: 5 },
  { name: "Bronze", hex: "#CD7F32", minimumMangas: 3 },
  { name: "Blue", hex: "#2196F3", minimumMangas: 1 },
] as const;

type ScanBadgeTier = (typeof scanBadgeTiers)[number];

function getScanBadgeTier(mangaCount: number): ScanBadgeTier | undefined {
  return scanBadgeTiers.reduce<ScanBadgeTier | undefined>((highestTier, tier) => {
    if (mangaCount < tier.minimumMangas) return highestTier;
    if (!highestTier || tier.minimumMangas > highestTier.minimumMangas) return tier;
    return highestTier;
  }, undefined);
}

function ScanBadge({ mangaCount }: { mangaCount: number }) {
  const badgeTier = getScanBadgeTier(mangaCount);
  if (!badgeTier) return null;

  return (
    <span
      className={styles.verifiedBadge}
      style={{ color: badgeTier.hex }}
      role="img"
      aria-label={`Selo ${badgeTier.name}: ${badgeTier.minimumMangas} ou mais mangas traduzidos`}
    >
      <MdVerified aria-hidden="true" />
    </span>
  );
}

function Home({ onSelectGroup }: { onSelectGroup: (groupID: string) => void }) {
  const [user, setUser] = useState<CurrentUser | null>(() => {
    const saved = localStorage.getItem("user");
    return saved ? JSON.parse(saved) as CurrentUser : null;
  });

  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const me = await getMe();

        setUser(me);
        localStorage.setItem("user", JSON.stringify(me));
      } catch (err) {
        console.error("getMe error:", err);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  if (loading) return <LoadingScreen label="Carregando início" />;
  if (!user) return <div>Usuário não encontrado</div>;

  return (
    <div className={styles.homePage}>
      <div className={styles.homeContainer}>
        <div className={styles.scansTitle}><span className={styles.scansIcon}><ImMakeGroup aria-hidden="true" /></span><h2>Minhas Scans</h2></div>

        <div className={styles.scansGrid}>
          {user.groups?.length ? (
            user.groups.map((scan) => (
              <article
                onClick={() => onSelectGroup(scan.id)}
                key={scan.id}
                className={styles.scanCard}
              >
                <figure className={styles.scanContent}>
                  <img
                    className={styles.scanPicture}
                    src={scan.groupImage || GroupPlaceholder}
                    alt={`Imagem de ${scan.name}`}
                  />
                  <figcaption className={styles.scanInfo}>
                    <div>
                      <h2 className={styles.scanNameWrapper}>
                        <span className={styles.scanName}>{scan.name}</span>
                        <ScanBadge mangaCount={scan.stats?.mangas ?? scan.mangas?.length ?? 0} />
                      </h2>
                      <p className={styles.scanDescription}>
                        {scan.description}
                      </p>
                    </div>

                    <div className={styles.scanMoreInfo}>
                      <div className={styles.scanManga}>
                        <HiOutlineBookOpen
                          className={styles.scanMangaIcon}
                          size={17}
                        />
                        <span>{`${scan.stats?.mangas ?? 0} Mangas`}</span>
                      </div>

                      <div className={styles.scanManga}>
                        <BiHash className={styles.scanMangaIcon} size={17} />
                        <span>{`${scan.stats?.chapters ?? 0} Caps`}</span>
                      </div>
                    </div>
                  </figcaption>
                </figure>
              </article>
            ))
          ) : (
            <div>Você ainda não possui nenhuma Scan cadastrada.</div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Home;
