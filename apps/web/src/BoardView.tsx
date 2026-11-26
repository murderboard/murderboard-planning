import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BoardCard, BoardConnection, BoardData, ConnectionType, PlannerData } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { BoardCanvas, type BoardSelection } from './BoardCanvas';
import { CONNECTION_TYPES } from './constants';
import { OVERVIEW, Scrubber, scopeColumns } from './Scrubber';

export function BoardView({ data, onOpenCard, onPlaceCard }: { data: PlannerData; onOpenCard: (cardId: string) => void; onPlaceCard: (cardId: string) => void }) {
  const projectId = data.project.id;
  const scopes = useMemo(() => scopeColumns(data.columns), [data.columns]);
  const [scope, setScope] = useState<string>(scopes[0]?.node.id ?? OVERVIEW);
  const [board, setBoard] = useState<BoardData | null>(null);
  const [selection, setSelection] = useState<BoardSelection | null>(null);
  const [error, setError] = useState<string | null>(null);

  // If the chosen chapter was deleted, fall back to the first one.
  const activeScope = scope === OVERVIEW || scopes.some((s) => s.node.id === scope) ? scope : (scopes[0]?.node.id ?? OVERVIEW);
  const scopeNodeId = activeScope === OVERVIEW ? null : activeScope;

  const loadBoard = useCallback(async () => {
    try {
      setBoard(await api.board(projectId, scopeNodeId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [projectId, scopeNodeId]);

  // `data` changes whenever beats move in the planner, so the board follows.
  useEffect(() => {
    void loadBoard();
  }, [loadBoard, data]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await loadBoard();
  };

  const selectedCard = selection?.type === 'card' ? board?.cards.find((c) => c.card.id === selection.id) : undefined;
  const selectedConn = selection?.type === 'connection' ? board?.connections.find((c) => c.connection.id === selection.id) : undefined;
  const cardName = (id: string) => data.cards.find((c) => c.card.id === id)?.card.name ?? 'a card';

  return (
    <section className="board-view page-section">
      <h2 className="page-head">Board</h2>
      <p className="page-lede">What the reader has seen by the end of the chapter.</p>
      <Scrubber
        scopes={scopes}
        value={activeScope}
        onChange={(v) => {
          setScope(v);
          setSelection(null);
        }}
        label="Board at"
        overviewLabel="Overview"
        hint={
          activeScope === OVERVIEW
            ? 'Every card, including ones that leave the board.'
            : 'What the reader has seen by the end of this chapter. Drag to pin positions for this chapter and later ones.'
        }
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {scopes.length === 0 && activeScope !== OVERVIEW && <p className="muted">Add a chapter in Story to pin a board for it.</p>}
      <div>
        <div>
          {board && (
            <>
              {board.cards.length === 0 && <p className="muted">Nothing on the board yet at {board.scopeTitle}. Introduce a card at or before this chapter.</p>}
              <BoardCanvas
                board={board}
                selection={selection}
                onSelect={setSelection}
                onMoveCard={(cardId, x, y) => void act(() => api.pinCard(projectId, scopeNodeId, cardId, x, y))}
                onConnect={(from, to) =>
                  void act(async () => {
                    const { connection } = await api.addConnection(projectId, { fromCardId: from, toCardId: to });
                    // Reveal it at the chapter you are looking at, so it shows up straight away.
                    if (scopeNodeId) await api.revealConnection(connection.id, scopeNodeId);
                    setSelection({ type: 'connection', id: connection.id });
                  })
                }
              />
            </>
          )}
        </div>
        <div className="board-detail">
          {selectedCard && (
            <CardPanel
              card={selectedCard}
              facts={revealedFacts(data, selectedCard.card.id, board?.scopeNodeId ?? null)}
              scopeNodeId={scopeNodeId}
              columns={data.columns}
              onReset={() => void act(() => api.unpinCard(projectId, scopeNodeId, selectedCard.card.id))}
              onOpen={() => onOpenCard(selectedCard.card.id)}
              onPlace={() => onPlaceCard(selectedCard.card.id)}
            />
          )}
          {selectedConn && (
            <ConnectionPanel
              key={selectedConn.connection.id + JSON.stringify(selectedConn)}
              conn={selectedConn}
              data={data}
              names={[cardName(selectedConn.connection.fromCardId), cardName(selectedConn.connection.toCardId)]}
              onSave={(patch) => void act(() => api.updateConnection(selectedConn.connection.id, patch))}
              onReveal={(nodeId) => void act(() => withConfirm((c) => api.revealConnection(selectedConn.connection.id, nodeId, c)))}
              onDelete={() => {
                void act(() => withConfirm((c) => api.deleteConnection(selectedConn.connection.id, c)));
                setSelection(null);
              }}
            />
          )}
          {!selectedCard && !selectedConn && (
            <p className="board-hint">Tap a card to see what's revealed so far. Drag a card to pin it; drag from its right dot to another card to connect them.</p>
          )}
        </div>
      </div>
    </section>
  );
}

/** The surface text of a card's facts that have reached the reader by this chapter (all of them on the overview). */
function revealedFacts(data: PlannerData, cardId: string, scopeNodeId: string | null): string[] {
  const card = data.cards.find((c) => c.card.id === cardId);
  if (!card) return [];
  const order = new Map(data.columns.map((c, i) => [c.node.id, i]));
  const limit = scopeNodeId ? (order.get(scopeNodeId) ?? Infinity) : Infinity;
  return card.facts
    .filter((f) => data.beats.some((b) => b.targetType === 'fact' && b.targetId === f.id && ['surface', 'reframe', 'resolve'].includes(b.kind) && (order.get(b.nodeId) ?? Infinity) <= limit))
    .map((f) => f.surfaceText);
}

function sourceText(card: BoardCard, scopeNodeId: string | null, columns: PlannerData['columns']): string {
  if (card.source === 'pinned') return scopeNodeId ? 'Pinned for this chapter.' : 'Pinned on the overview.';
  if (card.source === 'default') return 'Not pinned anywhere yet; placed automatically. Drag it to pin it.';
  const from = columns.find((c) => c.node.id === card.inheritedFrom)?.node.title;
  return from ? `Following the position pinned at ${from}.` : 'Following the latest chapter position.';
}

function CardPanel({
  card,
  facts,
  scopeNodeId,
  columns,
  onReset,
  onOpen,
  onPlace,
}: {
  card: BoardCard;
  facts: string[];
  scopeNodeId: string | null;
  columns: PlannerData['columns'];
  onReset: () => void;
  onOpen: () => void;
  onPlace: () => void;
}) {
  return (
    <aside className="card" aria-label="Card on board">
      <div className="card-kicker">
        {card.card.type} · {card.state === 'active' ? 'on the board' : card.state === 'resolved' ? 'kept, marked resolved' : 'leaves the board'}
      </div>
      <div className="card-title">{card.card.name}</div>
      <p className="card-body">{facts.length > 0 ? facts.join(' · ') : 'No facts revealed yet.'}</p>
      <p className="card-meta">{sourceText(card, scopeNodeId, columns)}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" onClick={onOpen}>
          Open card
        </button>
        <button type="button" className="btn btn-secondary" onClick={onPlace}>
          Place in plan
        </button>
        {card.source === 'pinned' && (
          <button type="button" className="btn btn-ghost" onClick={onReset}>
            Reset to inherited position
          </button>
        )}
      </div>
    </aside>
  );
}

function ConnectionPanel({
  conn,
  data,
  names,
  onSave,
  onReveal,
  onDelete,
}: {
  conn: BoardConnection;
  data: PlannerData;
  names: [string, string];
  onSave: (patch: { type: ConnectionType; label: string | null; readerShouldInfer: boolean }) => void;
  onReveal: (nodeId: string | null) => void;
  onDelete: () => void;
}) {
  const c = conn.connection;
  const [type, setType] = useState<ConnectionType>(c.type);
  const [label, setLabel] = useState(c.label ?? '');
  const [infer, setInfer] = useState(c.readerShouldInfer);
  return (
    <aside className="card drawer-form" aria-label="Connection">
      <h3 className="card-title" style={{ margin: 0 }}>
        {names[0]} → {names[1]}
      </h3>
      <label>
        Revealed to the reader at
        <select value={conn.revealedAt ?? ''} onChange={(e) => onReveal(e.target.value || null)}>
          <option value="">Not yet (hidden)</option>
          {data.columns.map((col) => (
            <option key={col.node.id} value={col.node.id}>
              {`${'  '.repeat(col.depth)}${col.node.title}`}
            </option>
          ))}
        </select>
      </label>
      <form
        className="drawer-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ type, label: label.trim() || null, readerShouldInfer: infer });
        }}
      >
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as ConnectionType)}>
            {CONNECTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Label
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Shown on the string" />
        </label>
        <label className="check">
          <input type="checkbox" checked={infer} onChange={(e) => setInfer(e.target.checked)} /> The reader should work this out themselves
        </label>
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Save link
          </button>
          <button type="button" className="btn btn-secondary btn-danger" onClick={onDelete}>
            Delete link
          </button>
        </div>
      </form>
    </aside>
  );
}
