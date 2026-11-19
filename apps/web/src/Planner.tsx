import { useMemo, useState } from 'react';
import type { Beat, BeatKind, PlannerCard, PlannerColumn, PlannerData } from '@murderboard/core';
import { kindChipLabel, kindsFor } from './constants';

export interface PlannerHandlers {
  onAddBeat: (targetType: 'card' | 'fact', targetId: string, nodeId: string, kind: BeatKind) => void;
  onMoveBeat: (beatId: string, nodeId: string) => void;
  onSelectBeat: (beatId: string) => void;
  onAddChapter: (actId: string) => void;
  onReorderNode: (nodeId: string, direction: 'earlier' | 'later') => void;
  onDeleteNode: (nodeId: string) => void;
  onAddFact: (cardId: string, surfaceText: string) => void;
  onOpenCard: (cardId: string) => void;
  onFocusCard: (cardId: string) => void;
  onHideCard: (cardId: string) => void;
}

interface Row {
  key: string;
  targetType: 'card' | 'fact';
  targetId: string;
  label: string;
  card: PlannerCard;
}

const rowKey = (type: string, id: string) => `${type}:${id}`;

function buildRows(cards: PlannerCard[]): Row[] {
  return cards.flatMap((pc) => [
    { key: rowKey('card', pc.card.id), targetType: 'card' as const, targetId: pc.card.id, label: pc.card.name, card: pc },
    ...pc.facts.map((f) => ({ key: rowKey('fact', f.id), targetType: 'fact' as const, targetId: f.id, label: f.surfaceText, card: pc })),
  ]);
}

export function PlannerGrid({
  data,
  selectedBeatId,
  flaggedBeatIds,
  handlers,
}: {
  data: PlannerData;
  selectedBeatId: string | null;
  flaggedBeatIds: ReadonlySet<string>;
  handlers: PlannerHandlers;
}) {
  const [dragging, setDragging] = useState<Beat | null>(null);
  const rows = useMemo(() => buildRows(data.cards), [data.cards]);
  const beatsByCell = useMemo(() => {
    const map = new Map<string, Beat[]>();
    for (const b of data.beats) {
      const key = `${rowKey(b.targetType, b.targetId)}|${b.nodeId}`;
      map.set(key, [...(map.get(key) ?? []), b]);
    }
    return map;
  }, [data.beats]);

  if (data.cards.length === 0) {
    return <p className="muted">No cards yet. Add a victim, suspect or piece of evidence to start planning when it appears.</p>;
  }

  const style = { gridTemplateColumns: `minmax(180px, 220px) repeat(${data.columns.length}, minmax(120px, 1fr))` };

  return (
    <div className="grid" role="grid" aria-label="Beat planner" style={style}>
      <div className="corner" role="columnheader" />
      {data.columns.map((col) => (
        <ColumnHeader key={col.node.id} col={col} handlers={handlers} siblingCount={siblingCount(data, col)} />
      ))}
      {rows.map((row) => (
        <RowCells
          key={row.key}
          row={row}
          data={data}
          beatsByCell={beatsByCell}
          selectedBeatId={selectedBeatId}
          flaggedBeatIds={flaggedBeatIds}
          dragging={dragging}
          setDragging={setDragging}
          handlers={handlers}
        />
      ))}
    </div>
  );
}

function siblingCount(data: PlannerData, col: PlannerColumn): number {
  return data.columns.filter((c) => c.node.parentId === col.node.parentId && c.node.kind === col.node.kind).length;
}

function ColumnHeader({ col, handlers, siblingCount: n }: { col: PlannerColumn; handlers: PlannerHandlers; siblingCount: number }) {
  const { node } = col;
  return (
    <div className={`col-head depth-${col.depth}`} role="columnheader">
      <strong>{node.title}</strong>
      {node.kind === 'act' ? (
        <>
          <span className="muted small">somewhere in the act</span>
          <button type="button" className="link" onClick={() => handlers.onAddChapter(node.id)}>
            + chapter
          </button>
        </>
      ) : (
        <span className="head-actions">
          <button type="button" className="icon" aria-label={`Move ${node.title} earlier`} disabled={n < 2} onClick={() => handlers.onReorderNode(node.id, 'earlier')}>
            ‹
          </button>
          <button type="button" className="icon" aria-label={`Move ${node.title} later`} disabled={n < 2} onClick={() => handlers.onReorderNode(node.id, 'later')}>
            ›
          </button>
          <button type="button" className="icon" aria-label={`Delete ${node.title}`} onClick={() => handlers.onDeleteNode(node.id)}>
            ✕
          </button>
        </span>
      )}
    </div>
  );
}

function RowCells({
  row,
  data,
  beatsByCell,
  selectedBeatId,
  flaggedBeatIds,
  dragging,
  setDragging,
  handlers,
}: {
  row: Row;
  data: PlannerData;
  beatsByCell: Map<string, Beat[]>;
  selectedBeatId: string | null;
  flaggedBeatIds: ReadonlySet<string>;
  dragging: Beat | null;
  setDragging: (b: Beat | null) => void;
  handlers: PlannerHandlers;
}) {
  const isCard = row.targetType === 'card';
  const kinds = kindsFor(isCard);
  const canDropHere = (nodeId: string) => !!dragging && rowKey(dragging.targetType, dragging.targetId) === row.key && dragging.nodeId !== nodeId;

  return (
    <>
      <div className={`row-label ${isCard ? 'card-row' : 'fact-row'}`} role="rowheader">
        {isCard ? (
          <>
            <button type="button" className="link name" aria-label={`Open ${row.card.card.name}`} onClick={() => handlers.onOpenCard(row.card.card.id)}>
              <strong>{row.card.card.name}</strong>
            </button>
            <span className="muted small">
              {row.card.card.type}
              <button type="button" className="link" aria-label={`Focus on ${row.card.card.name}`} onClick={() => handlers.onFocusCard(row.card.card.id)}>
                focus
              </button>
              <button type="button" className="link" aria-label={`Hide ${row.card.card.name} from this story`} onClick={() => handlers.onHideCard(row.card.card.id)}>
                hide
              </button>
            </span>
            <AddFact onAdd={(text) => handlers.onAddFact(row.card.card.id, text)} cardName={row.card.card.name} />
          </>
        ) : (
          <span className="small">{row.label}</span>
        )}
      </div>
      {data.columns.map((col) => {
        const beats = beatsByCell.get(`${row.key}|${col.node.id}`) ?? [];
        const droppable = canDropHere(col.node.id);
        return (
          <div
            key={col.node.id}
            role="gridcell"
            className={`cell${droppable ? ' droppable' : ''}`}
            data-testid={`cell:${row.key}|${col.node.id}`}
            onDragOver={(e) => droppable && e.preventDefault()}
            onDrop={(e) => {
              if (!droppable || !dragging) return;
              e.preventDefault();
              handlers.onMoveBeat(dragging.id, col.node.id);
              setDragging(null);
            }}
          >
            {beats.map((b) => (
              <button
                key={b.id}
                type="button"
                draggable
                className={`beat kind-${b.kind} status-${b.status}${b.id === selectedBeatId ? ' selected' : ''}${flaggedBeatIds.has(b.id) ? ' flagged' : ''}`}
                aria-label={`${kindChipLabel(b.kind, !isCard)} ${row.label} in ${col.node.title} (${b.status})`}
                aria-pressed={b.id === selectedBeatId}
                onClick={() => handlers.onSelectBeat(b.id)}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', b.id);
                  e.dataTransfer.effectAllowed = 'move';
                  setDragging(b);
                }}
                onDragEnd={() => setDragging(null)}
              >
                {kindChipLabel(b.kind, !isCard)}
                {b.status !== 'planned' && <span className="badge">{b.status}</span>}
              </button>
            ))}
            <select
              className="add-beat"
              aria-label={`Add beat for ${row.label} in ${col.node.title}`}
              value=""
              onChange={(e) => e.target.value && handlers.onAddBeat(row.targetType, row.targetId, col.node.id, e.target.value as BeatKind)}
            >
              <option value="">+</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {kindChipLabel(k, !isCard)}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </>
  );
}

function AddFact({ onAdd, cardName }: { onAdd: (text: string) => void; cardName: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return (
      <button type="button" className="link" onClick={() => setOpen(true)} aria-label={`Add fact to ${cardName}`}>
        + fact
      </button>
    );
  }
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text);
        setText('');
        setOpen(false);
      }}
    >
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What the reader sees" aria-label={`New fact for ${cardName}`} />
      <button type="submit" disabled={!text.trim()}>
        Add
      </button>
      <button type="button" className="link" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}
