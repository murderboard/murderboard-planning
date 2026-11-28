import { useMemo, useState } from 'react';
import type { Beat, BeatKind, PlannerCard, PlannerData } from '@murderboard/core';
import { BEAT_KINDS, kindChipLabel } from './constants';
import { Maximize, Pencil, Plus } from './icons';

interface Row {
  key: string;
  targetType: 'card' | 'fact';
  targetId: string;
  /** Names the row in labels; the card row shows "Appears" but is named after the card. */
  name: string;
  shown: string;
  /** Facts only: the fact behind the row, for its number and badges. */
  fact?: PlannerCard['facts'][number];
  index?: number;
}

const rowKey = (type: string, id: string) => `${type}:${id}`;

/** The default kind a new beat gets from the "+" button: a card is introduced, a fact surfaces (labelled Introduce). */
const DEFAULT_KIND: Record<'card' | 'fact', BeatKind> = { card: 'introduce', fact: 'surface' };

/**
 * The plan: one card at a time. Pick it from the chips, then place it and its facts across every act and chapter
 * in one sideways-scrolling grid.
 */
export function PlanView({
  data,
  card,
  selectedBeatId,
  onSelectCard,
  onSelectBeat,
  onAddBeat,
  onMoveBeat,
  onOpenCard,
  onAddFact,
  onBringBack,
}: {
  data: PlannerData;
  card: PlannerCard | null;
  selectedBeatId: string | null;
  onSelectCard: (id: string) => void;
  onSelectBeat: (id: string) => void;
  onAddBeat: (targetType: 'card' | 'fact', targetId: string, nodeId: string, kind: BeatKind) => void;
  onMoveBeat: (beatId: string, nodeId: string) => void;
  onOpenCard: (id: string, factId?: string) => void;
  onAddFact: (cardId: string, text: string) => Promise<void>;
  onBringBack: (id: string) => void;
}) {
  const flagged = useMemo(() => new Set(data.attention.flatMap((a) => a.beatIds)), [data.attention]);

  if (!card) {
    return (
      <>
        <section className="empty-state">
          <h2 style={{ margin: '0 0 8px' }}>No cards yet</h2>
          <p className="muted">Add a victim, suspect or piece of evidence in the bar above, then place it chapter by chapter.</p>
        </section>
        <HiddenCards data={data} onOpen={onOpenCard} onBringBack={onBringBack} />
      </>
    );
  }

  return (
    <section aria-label="Plan">
      <div className="page-section">
        <h6 className="muted" style={{ margin: '0 0 8px' }}>
          Cards
        </h6>
      </div>
      <div className="chip-row" style={{ padding: '0 16px 8px' }} role="group" aria-label="Cards">
        {data.cards.map(({ card: c }) => (
          <button key={c.id} type="button" className="card-chip" aria-pressed={c.id === card.card.id} onClick={() => onSelectCard(c.id)}>
            <span className="kicker">{c.type}</span>
            <span className="card-chip-name">{c.name}</span>
          </button>
        ))}
      </div>
      <HiddenCards data={data} onOpen={onOpenCard} onBringBack={onBringBack} />

      <div className="plan-head">
        <div style={{ minWidth: 0 }}>
          <div className="kicker">
            {card.card.type}
            {card.card.culprit && ' · culprit'}
          </div>
          <h2>{card.card.name}</h2>
          <p className="plan-stats">{cardStats(card)}</p>
        </div>
        <button type="button" className="btn btn-cta" aria-label={`Open ${card.card.name}`} onClick={() => onOpenCard(card.card.id)}>
          <Maximize />
          <span className="btn-cta-text">
            Open card
            <span className="btn-cta-sub">Details, facts &amp; notes</span>
          </span>
        </button>
      </div>
      <p className="plan-hint">Tap + to place this in a chapter. Tap a fact to edit it. Scroll sideways through the story.</p>

      <PlanGrid
        data={data}
        card={card}
        selectedBeatId={selectedBeatId}
        flagged={flagged}
        onSelectBeat={onSelectBeat}
        onAddBeat={onAddBeat}
        onMoveBeat={onMoveBeat}
        onOpenFact={(factId) => onOpenCard(card.card.id, factId)}
        onAddFact={(text) => onAddFact(card.card.id, text)}
      />

      <div className="legend" aria-label="Key">
        {BEAT_KINDS.map((k) => (
          <span key={k} className={`legend-swatch kind-${k}`}>
            {k}
          </span>
        ))}
        <span>Dashed border = drafted · double = published</span>
      </div>
    </section>
  );
}

function PlanGrid({
  data,
  card,
  selectedBeatId,
  flagged,
  onSelectBeat,
  onAddBeat,
  onMoveBeat,
  onOpenFact,
  onAddFact,
}: {
  data: PlannerData;
  card: PlannerCard;
  selectedBeatId: string | null;
  flagged: ReadonlySet<string>;
  onSelectBeat: (id: string) => void;
  onAddBeat: (targetType: 'card' | 'fact', targetId: string, nodeId: string, kind: BeatKind) => void;
  onMoveBeat: (beatId: string, nodeId: string) => void;
  onOpenFact: (factId: string) => void;
  onAddFact: (text: string) => Promise<void>;
}) {
  const [dragging, setDragging] = useState<Beat | null>(null);
  const rows: Row[] = [
    { key: rowKey('card', card.card.id), targetType: 'card', targetId: card.card.id, name: card.card.name, shown: 'Appears' },
    ...card.facts.map((f, index) => ({ key: rowKey('fact', f.id), targetType: 'fact' as const, targetId: f.id, name: f.surfaceText, shown: f.surfaceText, fact: f, index })),
  ];
  const beatsByCell = useMemo(() => {
    const map = new Map<string, Beat[]>();
    for (const b of data.beats) {
      const key = `${rowKey(b.targetType, b.targetId)}|${b.nodeId}`;
      map.set(key, [...(map.get(key) ?? []), b]);
    }
    return map;
  }, [data.beats]);

  return (
    <div className="plan-scroll">
      <div className="plan-grid" role="grid" aria-label="Beat planner">
        <div className="plan-heads" role="row">
          {data.columns.map(({ node }) => (
            <div key={node.id} role="columnheader" className={`plan-head-cell${node.kind === 'act' ? ' act' : ''}`}>
              <span className="kicker">{node.kind}</span>
              <span className="plan-head-title">{node.title}</span>
            </div>
          ))}
        </div>
        {rows.map((row) => {
          const isCard = row.targetType === 'card';
          const canDropHere = (nodeId: string) => !!dragging && rowKey(dragging.targetType, dragging.targetId) === row.key && dragging.nodeId !== nodeId;
          return (
            <div key={row.key} className={`plan-row${isCard ? '' : ' fact'}`} role="row">
              <div className="plan-row-label" role="rowheader" aria-label={row.name}>
                {row.fact ? (
                  <button type="button" className="plan-fact" aria-label={`Edit fact: ${row.name}`} onClick={() => onOpenFact(row.targetId)}>
                    <span className="plan-fact-num">{(row.index ?? 0) + 1}</span>
                    <span className="plan-fact-text">{row.shown}</span>
                    {row.fact.trueText && <span className="fact-badge fact-badge-twist">twist</span>}
                    {row.fact.tag !== 'true' && <span className="fact-badge">{row.fact.tag.replace('_', ' ')}</span>}
                    <span className="plan-fact-edit">
                      <Pencil />
                    </span>
                  </button>
                ) : (
                  row.shown
                )}
              </div>
              <div className="plan-cells">
                {data.columns.map(({ node }) => {
                  const beats = beatsByCell.get(`${row.key}|${node.id}`) ?? [];
                  const droppable = canDropHere(node.id);
                  return (
                    <div
                      key={node.id}
                      role="gridcell"
                      className={`plan-cell${node.kind === 'act' ? ' act' : ''}${droppable ? ' droppable' : ''}`}
                      data-testid={`cell:${row.key}|${node.id}`}
                      onDragOver={(e) => droppable && e.preventDefault()}
                      onDrop={(e) => {
                        if (!droppable || !dragging) return;
                        e.preventDefault();
                        onMoveBeat(dragging.id, node.id);
                        setDragging(null);
                      }}
                    >
                      {beats.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          draggable
                          className={`beat kind-${b.kind} status-${b.status}${b.id === selectedBeatId ? ' selected' : ''}${flagged.has(b.id) ? ' flagged' : ''}`}
                          aria-label={`${kindChipLabel(b.kind, !isCard)} ${row.name} in ${node.title} (${b.status})`}
                          aria-pressed={b.id === selectedBeatId}
                          onClick={() => onSelectBeat(b.id)}
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', b.id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDragging(b);
                          }}
                          onDragEnd={() => setDragging(null)}
                        >
                          {kindChipLabel(b.kind, !isCard)}
                          {b.status !== 'planned' && <span className="badge">&nbsp;· {b.status}</span>}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="add-beat"
                        aria-label={`Add beat for ${row.name} in ${node.title}`}
                        onClick={() => onAddBeat(row.targetType, row.targetId, node.id, DEFAULT_KIND[row.targetType])}
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <AddFactRow cardName={card.card.name} onAdd={onAddFact} />
    </div>
  );
}

/** "3 facts · 2 notes", so it's clear there's more inside the card than the grid shows. */
function cardStats(card: PlannerCard): string {
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const parts = [n(card.facts.length, 'fact'), n(card.card.sections.length, 'reference note')];
  if (card.card.aliases.length > 0) parts.push(`aka ${card.card.aliases.join(', ')}`);
  return parts.join(' · ');
}

/** The last row of the plan: type a fact and it joins the list, ready to place. Stays focused for the next one. */
function AddFactRow({ cardName, onAdd }: { cardName: string; onAdd: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="plan-add-fact"
      aria-label={`Add a fact to ${cardName}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || busy) return;
        setBusy(true);
        void onAdd(text.trim()).finally(() => {
          setBusy(false);
          setText('');
        });
      }}
    >
      <span className="plan-fact-num plan-add-fact-icon" aria-hidden="true">
        <Plus size={16} />
      </span>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a fact: what the reader sees…" aria-label={`New fact on the plan for ${cardName}`} />
      <button type="submit" className="btn btn-primary" aria-label={`Add fact to ${cardName}`} disabled={!text.trim() || busy}>
        Add fact
      </button>
    </form>
  );
}

/** Cards kept for reference but left out of this story. They stay off the plan, board and published boards until brought back. */
function HiddenCards({ data, onOpen, onBringBack }: { data: PlannerData; onOpen: (id: string) => void; onBringBack: (id: string) => void }) {
  const cards = data.hiddenCards;
  if (cards.length === 0) return null;
  return (
    <details className="hidden-cards">
      <summary>
        Hidden cards <span className="tag tag-neutral">{cards.length}</span>
      </summary>
      <p className="muted small">Kept for reference, but not in this story: not on the plan, board or published boards.</p>
      <ul>
        {cards.map((c) => (
          <li key={c.id}>
            <button type="button" className="link" aria-label={`Open hidden card ${c.name}`} onClick={() => onOpen(c.id)}>
              {c.name}
            </button>
            <span className="muted small">{c.type}</span>
            <button type="button" className="btn btn-ghost" aria-label={`Bring back ${c.name}`} onClick={() => onBringBack(c.id)}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
