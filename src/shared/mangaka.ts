export function splitMangakaNames(value: string) {
  const normalized = value.trim();
  if (!normalized) return [];
  if (normalized.includes(";")) return normalized.split(";").map((name) => name.trim()).filter(Boolean);

  // Older Jikan imports joined author records with commas, although each name
  // already uses "Surname, Given name". Pair those comma-separated parts.
  const parts = normalized.split(",").map((part) => part.trim());
  if (parts.length >= 4 && parts.length % 2 === 0) {
    return Array.from({ length: parts.length / 2 }, (_, index) => `${parts[index * 2]}, ${parts[index * 2 + 1]}`);
  }
  return [normalized];
}

export function formatMangakaNames(value: string) {
  return splitMangakaNames(value).map((name) => name.replace(/\s*,\s*/g, " ")).join(" · ");
}
