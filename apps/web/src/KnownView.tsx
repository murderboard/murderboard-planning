import { useEffect, useMemo, useState } from 'react';
import type { Audience, KnownData, PlannerData } from '@murderboard/core';
import { api } from './api';
import { kindChipLabel, PHASE_LABEL } from './constants';
import { OVERVIEW, Scrubber, scopeColumns } from './Scrubber';

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: 'reader', label: 'Reader' },
  { value: 'protagonist', label: 'Protagonist' },
];

export function KnownView({ data, onOpenCard }: { data: PlannerData; onOpenCard: (cardId: string) => void }) {
  const projectId = data.project.id;
  const scopes = useMemo(() => scopeColumns(data.columns), [data.columns]);
  const [scope, setScope] = useState<string>(scopes[0]?.node.id ?? OVERVIEW);
  const [audience, setAudience] = useState<Audience>('reader');
  const [known, setKnown] = useState<KnownData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeScope = scope === OVERVIEW || scopes.some((s) => s.node.id === scope) ? scope : (scopes[0]?.node.id ?? OVERVIEW);
  const scopeNodeId = activeScope === OVERVIEW ? null : activeScope;

  // `data` changes whenever the plan does, so this follows the planner.
  useEffect(() => {
    let cancelled = false;
    api
      .known(projectId, scopeNodeId, audience)
      .then((k) => !cancelled && (setKnown(k), setError(null)))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [projectId, scopeNodeId, audience, data]);

  const nodeTitle = (id: string) => data.columns.find((c) => c.node.id === id)?.node.title ?? '';
  const who = audience === 'reader' ? 'the reader' : 'the protagonist';

  return (
    <div className="known-view">
      <Scrubber
        scopes={scopes}
        value={activeScope}
        onChange={setScope}
        label="Known at"
        overviewLabel="Whole story"
        hint={activeScope === OVERVIEW ? `Everything ${who} learns by the end.` : `What ${who} has by the end of this chapter.`}
      />
      <div className="audience" role="radiogroup" aria-label="Whose knowledge">
        {AUDIENCES.map((a) => (
          <label key={a.value} className="check">
            <input type="radio" name="audience" checked={audience === a.value} onChange={() => setAudience(a.value)} /> {a.label}
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {known && (
        <>
          {known.scopeNodeId && (
            <section aria-label="Changed this chapter" className="changes">
              <h3>Changed in {known.scopeTitle}</h3>
              {known.changes.length === 0 ? (
                <p className="muted">Nothing new reaches {who} here.</p>
              ) : (
                <ul>
                  {known.changes.map((c) => (
                    <li key={c.beatId}>
                      <strong>{kindChipLabel(c.kind, c.factId !== null)}</strong> {c.cardName}
                      {c.text && <>: {c.text}</>}
                      {c.broad && <span className="muted small"> (placed at {c.nodeTitle})</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          <section aria-label="Known so far">
            <h3>{known.scopeNodeId ? `${AUDIENCES.find((a) => a.value === audience)!.label} knows so far` : 'Everything learned by the end'}</h3>
            {known.cards.length === 0 ? (
              <p className="muted">Nothing yet. Introduce a card at or before this chapter in the planner.</p>
            ) : (
              <ul className="known-cards">
                {known.cards.map((k) => (
                  <li key={k.card.id} className={`known-card state-${k.state}`}>
                    <button type="button" className="link" onClick={() => onOpenCard(k.card.id)} aria-label={`Open ${k.card.name}`}>
                      <strong>{k.card.name}</strong>
                    </button>{' '}
                    <span className="muted small">
                      {k.card.type}
                      {k.state === 'resolved' && ' · resolved'}
                      {k.state === 'gone' && ' · off the board'}
                    </span>
                    {k.facts.length > 0 && (
                      <ul>
                        {k.facts.map((f) => (
                          <li key={f.factId}>
                            {f.text} <span className={`phase phase-${f.phase}`}>{PHASE_LABEL[f.phase]}</span>
                            <span className="muted small"> since {nodeTitle(f.sinceNodeId)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {known.connections.length > 0 && (
              <>
                <h4>Connections</h4>
                <ul>
                  {known.connections.map((c) => (
                    <li key={c.id}>
                      {c.fromName} → {c.toName}: {c.label ?? c.type.replace('_', ' ')}
                      <span className="muted small"> since {nodeTitle(c.revealedAt)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
