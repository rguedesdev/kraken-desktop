interface CountryFlagProps {
  code?: string | null;
  title?: string;
}

/** Uses bundled SVG flags instead of system-dependent Unicode emoji flags. */
export default function CountryFlag({ code, title }: CountryFlagProps) {
  const normalizedCode = code?.trim().toLowerCase();
  if (!normalizedCode || normalizedCode.length !== 2) return null;

  return <span
    className={`fi fi-${normalizedCode}`}
    aria-label={title}
    title={title}
    role={title ? "img" : undefined}
    aria-hidden={title ? undefined : true}
  />;
}
