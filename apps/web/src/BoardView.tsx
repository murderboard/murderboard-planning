import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BoardCard, BoardConnection, BoardData, ConnectionType, PlannerData } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { BoardCanvas, type BoardSelection } from './BoardCanvas';
import { CONNECTION_TYPES } from './constants';

const OVERVIEW = 'overview';

export function BoardView({ data, reload }: { data: PlannerData; reload: () => Promise<void> }) {
  const projectId = data.project.id;
  const scopes = useMemo(() => data.columns.filter((c) => c.node.kind !== 'act'), [data.columns]);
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

  const stepScope = (delta: number) => {
    const i = scopes.findIndex((s) => s.node.id === activeScope);
    const next = scopes[Math.min(scopes.length - 1, Math.max(0, i + delta))];
    if (next) setScope(next.node.id);
  };

  const selectedCard = selection?.type === 'card' ? board?.cards.find((c) => c.card.id === selection.id) : undefined;
  const selectedConn = selection?.type === 'connection' ? board?.connections.find((c) => c.connection.id === selection.id) : undefined;
  const cardName = (id: string) => data.cards.find((c) => c.card.id === id)?.card.name ?? 'a card';

  return (
    <div className="board-view">
      <div className="scrubber" role="group" aria-label="Chapter scrubber">
        <button type="button" onClick={() => stepScope(-1)} disabled={activeScope === OVERVIEW || scopes[0]?.node.id === activeScope} aria-label="Previous chapter">
          ‹
        </button>
        <select value={activeScope} onChange={(e) => { setScope(e.target.value); setSelection(null); }} aria-label="Board at">
          <option value={OVERVIEW}>Overview (full board)</option>
          {scopes.map((s) => (
            <option key={s.node.id} value={s.node.id}>
              {`${'  '.repeat(s.depth - 1)}${s.node.title}`}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => stepScope(1)} disabled={activeScope === OVERVIEW || scopes.at(-1)?.node.id === activeScope} aria-label="Next chapter">
          ›
        </button>
        <span className="muted small">
          {activeScope === OVERVIEW
            ? 'Every card, including ones that leave the board.'
            : 'What the reader has seen by the end of this chapter. Drag to pin positions for this chapter and later ones.'}
        </span>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {scopes.length === 0 && activeScope !== OVERVIEW && <p className="muted">Add a chapter in the planner to pin a board for it.</p>}
      <div className="layout">
        <div>
          {board && (
            <>
              {board.cards.length === 0 && <p className="muted">Nothing on the board yet at {board.scopeTitle}. Introduce a card at or before this chapter in the planner.</p>}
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
        <div className="side">
          {selectedCard && (
            <CardPanel card={selectedCard} scopeNodeId={scopeNodeId} columns={data.columns} onReset={() => void act(() => api.unpinCard(projectId, scopeNodeId, selectedCard.card.id))} />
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
            <p className="muted small">Drag from a card's right dot to another card to connect them. Click a card or a link to edit it.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function sourceText(card: BoardCard, scopeNodeId: string | null, columns: PlannerData['columns']): string {
  if (card.source === 'pinned') return scopeNodeId ? 'Pinned for this chapter.' : 'Pinned on the overview.';
  if (card.source === 'default') return 'Not pinned anywhere yet; placed automatically. Drag it to pin it.';
  const from = columns.find((c) => c.node.id === card.inheritedFrom)?.node.title;
  return from ? `Following the position pinned at ${from}.` : 'Following the latest chapter position.';
}

function CardPanel({ card, scopeNodeId, columns, onReset }: { card: BoardCard; scopeNodeId: string | null; columns: PlannerData['columns']; onReset: () => void }) {
  return (
    <aside className="editor" aria-label="Card on board">
      <h3>{card.card.name}</h3>
      <p className="muted small">
        {card.card.type} · {card.state === 'active' ? 'on the board' : card.state === 'resolved' ? 'kept, marked resolved' : 'leaves the board'}
      </p>
      <p className="small">{sourceText(card, scopeNodeId, columns)}</p>
      {card.source === 'pinned' && (
        <button type="button" onClick={onReset}>
          Reset to inherited position
        </button>
      )}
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
    <aside className="editor" aria-label="Connection">
      <h3>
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
          <button type="submit">Save link</button>
          <button type="button" className="danger" onClick={onDelete}>
            Delete link
          </button>
        </div>
      </form>
    </aside>
  );
}
