import type { ReactNode } from "react";

/** One stroke style for every icon; always next to a text label. */
const PATHS: Record<string, ReactNode> = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4Z" />,
  reports: <path d="M4 20V11M10 20V4M16 20v-6M21 20H3" />,
  ai: <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4A8 8 0 1 1 20 12ZM9 12h.01M12 12h.01M15 12h.01" />,
  team: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
    </>
  ),
  company: <path d="M5 21V4h9v17M14 10h5v11M3 21h18M8 8h3M8 12h3M8 16h3" />,
  phoenix: <path d="M12 3c.5 3.5 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2 1-3.5 2-4.5.3 1.5 1 2.3 2 2.5-.5-3.5 0-6.5 1.5-9Z" />,
  users: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="9" cy="11" r="2" />
      <path d="M5.8 16a3.3 3.3 0 0 1 6.4 0M15 10h3M15 14h3" />
    </>
  ),
  calls: <path d="M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3Z" />,
  attendance: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M3 10h18M8 3v4M16 3v4M8.5 15.5l2.5 2 4.5-4.5" />
    </>
  ),
  rating: <path d="M9 21V5h6v16M9 12H3v9h18v-6h-6" />,
  plans: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12h.01" />
    </>
  ),
  salary: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01" />
    </>
  ),
  sync: <path d="M20 11a8 8 0 0 0-14.5-3.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 3.5L20 15M20 20v-5h-5" />,
};

export function SectionIcon({ id }: { id: string }) {
  return (
    <span className="icon" aria-hidden="true">
      <Glyph id={id} />
    </span>
  );
}

/** The drawing alone, without the tinted square. */
export function Glyph({ id }: { id: string }) {
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true">{PATHS[id] ?? PATHS.reports}</svg>;
}

export function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 8 14" aria-hidden="true">
      <path d="M1 1l6 6-6 6" />
    </svg>
  );
}
