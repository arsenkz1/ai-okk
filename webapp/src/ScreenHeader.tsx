import { useEffect, useRef } from "react";
import { Chevron, SectionIcon } from "./icons";
import { hasBackButton, onBack } from "./telegram";

interface ScreenHeaderProps {
  title: string;
  note?: string;
  icon?: string;
  /** Must keep its identity between renders. */
  onBack: () => void;
}

/** Title and the way back: Telegram's own button, or ours where it has none. */
export function ScreenHeader({ title, note, icon, onBack: goBack }: ScreenHeaderProps) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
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
