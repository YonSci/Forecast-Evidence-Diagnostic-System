import { useId, type ReactNode } from "react";

/**
 * One section of a tab: a heading with an optional hint and actions, and an
 * anchor id for links and the in-page menu (SectionNav). The spacing comes
 * from the stylesheet, not from inline margins. Focusable from script only
 * (tabIndex -1), so a jump from SectionNav moves the keyboard here too.
 */
export function Section({
  id,
  title,
  hint,
  actions,
  children,
  className,
}: {
  id?: string;
  title: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const auto = useId();
  const headId = `${id ?? auto}-h`;
  return (
    <section id={id} className={`ui-section${className ? ` ${className}` : ""}`} aria-labelledby={headId} tabIndex={-1}>
      <div className="ui-section-head">
        <div>
          <h3 id={headId}>{title}</h3>
          {hint != null && <p className="hint">{hint}</p>}
        </div>
        {actions != null && <div className="ui-section-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
