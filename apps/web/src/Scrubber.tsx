import { useEffect, useRef } from 'react';
import type { PlannerColumn } from '@murderboard/core';

export const OVERVIEW = 'overview';

/** Chapters and scenes, in story order: the things a board or knowledge view can be taken "at". */
export const scopeColumns = (columns: PlannerColumn[]) => columns.filter((c) => c.node.kind !== 'act');

/**
 * Pick a chapter (or the whole story) from a row of chips that scrolls sideways.
 * Shared by every view that works "at chapter N".
 */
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
  const row = useRef<HTMLDivElement>(null);
  // Keep the chosen chip in view when it changes.
  useEffect(() => {
    row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [value]);

  let chapter = 0;
  return (
    <div>
      <div className="chip-row" role="group" aria-label={label} ref={row}>
        {scopes.map((s) => {
          const isChapter = s.node.kind === 'chapter';
          if (isChapter) chapter += 1;
          return (
            <button key={s.node.id} type="button" className="chip" aria-pressed={value === s.node.id} onClick={() => onChange(s.node.id)}>
              {isChapter ? `${chapter}. ${s.node.title}` : `· ${s.node.title}`}
            </button>
          );
        })}
        <button type="button" className="chip" aria-pressed={value === OVERVIEW} onClick={() => onChange(OVERVIEW)}>
          {overviewLabel}
        </button>
      </div>
      <p className="page-lede">{hint}</p>
    </div>
  );
}
