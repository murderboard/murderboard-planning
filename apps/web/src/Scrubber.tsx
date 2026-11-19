import type { PlannerColumn } from '@murderboard/core';

export const OVERVIEW = 'overview';

/** Chapters and scenes, in story order: the things a board or knowledge view can be taken "at". */
export const scopeColumns = (columns: PlannerColumn[]) => columns.filter((c) => c.node.kind !== 'act');

/** Pick a chapter (or the whole story) and step through them. Shared by every view that works "at chapter N". */
export function Scrubber({
  scopes,
  value,
  onChange,
  label,
  overviewLabel,
  hint,
}: {
  scopes: PlannerColumn[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  overviewLabel: string;
  hint: string;
}) {
  const i = scopes.findIndex((s) => s.node.id === value);
  const step = (delta: number) => {
    const next = scopes[Math.min(scopes.length - 1, Math.max(0, i + delta))];
    if (next) onChange(next.node.id);
  };
  return (
    <div className="scrubber" role="group" aria-label="Chapter scrubber">
      <button type="button" onClick={() => step(-1)} disabled={value === OVERVIEW || i <= 0} aria-label="Previous chapter">
        ‹
      </button>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value={OVERVIEW}>{overviewLabel}</option>
        {scopes.map((s) => (
          <option key={s.node.id} value={s.node.id}>
            {`${'  '.repeat(s.depth - 1)}${s.node.title}`}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => step(1)} disabled={value === OVERVIEW || i === scopes.length - 1} aria-label="Next chapter">
        ›
      </button>
      <span className="muted small">{hint}</span>
    </div>
  );
}
