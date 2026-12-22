import { useEffect, useRef } from "react";
import { Chevron, SectionIcon } from "./icons";
import { hasBackButton, onBack } from "./telegram";

interface ScreenHeaderProps {
  title: string;
  note?: string;
  icon?: string;
  /** Must keep its identity between renders. */
  onBack: () => void;
  /** Where a list was left, to come back to the same row. */
  scrollTo?: number;
}

/** Title and the way back: Telegram's own button, or ours where it has none. */
export function ScreenHeader({ title, note, icon, onBack: goBack, scrollTo = 0 }: ScreenHeaderProps) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    window.scrollTo(0, scrollTo);
    heading.current?.focus({ preventScroll: true });
    // Only on arrival, not while the list is being read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => onBack(goBack), [goBack]);

  return (
    <header className="top">
      {!hasBackButton && (
        <button type="button" className="back" onClick={goBack}>
          <Chevron />
          Orqaga
        </button>
      )}
      <div className="title">
        {icon && <SectionIcon id={icon} />}
        <div>
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {note && <p className="muted small">{note}</p>}
        </div>
      </div>
    </header>
  );
}
