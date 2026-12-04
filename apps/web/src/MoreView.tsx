import { AccountMenu } from './AuthGate';
import type { PlannerData } from '@murderboard/core';
import { ExportView } from './ExportView';
import { ChevronRight } from './icons';
import { ImportView } from './ImportView';
import { TimelineView } from './TimelineView';

export type MoreSub = 'timeline' | 'export' | 'import';

const ITEMS: { sub: MoreSub; title: string; desc: string }[] = [
  { sub: 'timeline', title: 'Timeline', desc: 'What really happened, in order' },
  { sub: 'export', title: 'Export', desc: 'Publish a chapter, briefings, answer key' },
  { sub: 'import', title: 'Import', desc: 'Turn existing notes into cards' },
];

/** The less frequent tools, one list row each, each opening its own screen. */
export function MoreView({ data, sub, onSub, reload }: { data: PlannerData; sub: MoreSub | null; onSub: (s: MoreSub | null) => void; reload: () => Promise<void> }) {
  if (!sub) {
    return (
      <section className="page-section">
        <h2 className="page-head" style={{ marginBottom: 12 }}>
          More
        </h2>
        <ul className="menu-list">
          {ITEMS.map((m) => (
            <li key={m.sub}>
              <button type="button" className="list-row" onClick={() => onSub(m.sub)}>
                <span>
                  <span className="list-row-title">{m.title}</span>
                  <span className="list-row-desc">{m.desc}</span>
                </span>
                <ChevronRight />
              </button>
            </li>
          ))}
        </ul>
        <AccountMenu />
      </section>
    );
  }
  const title = ITEMS.find((m) => m.sub === sub)!.title;
  return (
    <section className="page-section">
      <button type="button" className="btn btn-ghost" style={{ marginLeft: -4 }} onClick={() => onSub(null)}>
        ‹ More
      </button>
      <h2 className="page-head" style={{ marginBottom: 12 }}>
        {title}
      </h2>
      {sub === 'timeline' && <TimelineView data={data} />}
      {sub === 'export' && <ExportView data={data} />}
      {sub === 'import' && <ImportView projectId={data.project.id} onImported={reload} />}
    </section>
  );
}
