import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AttentionItem, BeatKind, BeatPatch, CardType, PlannerData } from '@murderboard/core';
import { confirmDeleteNode, withConfirm } from './actions';
import { api } from './api';
import { AttentionPanel } from './Attention';
import { BeatEditor } from './BeatEditor';
import { BoardView } from './BoardView';
import { CardDrawer } from './CardDrawer';
import { ExportView } from './ExportView';
import { ImportView } from './ImportView';
import { KnownView } from './KnownView';
import { TimelineView } from './TimelineView';
import { CARD_TYPES } from './constants';
import { StoryView } from './StoryView';
import { PlannerGrid, type PlannerHandlers } from './Planner';
import { HiddenCards } from './HiddenCards';
import { PlannerFilterBar, applyPlannerFilters, loadFilters, saveFilters, type PlannerFilters } from './PlannerFilters';

type Load =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'empty' }
  | { state: 'ready'; data: PlannerData };

export function App() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const projects = await api.listProjects();
      const first = projects[0];
      setLoad(first ? { state: 'ready', data: await api.planner(first.id) } : { state: 'empty' });
    } catch (err) {
      setLoad({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <main>
      <header>
        <h1>Murder Board Planner</h1>
      </header>
      {load.state === 'loading' && <p className="muted">Loading…</p>}
      {load.state === 'error' && (
        <p role="alert" className="error">
          Could not reach the API: {load.message}. Is it running? (<code>npm run dev</code>)
        </p>
      )}
      {load.state === 'empty' && <NewProject onCreated={refresh} />}
      {load.state === 'ready' && <Planner data={load.data} reload={refresh} />}
    </main>
  );
}

function NewProject({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createProject(title);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <form onSubmit={submit} className="new-project">
      <p>No projects yet. Name your mystery to start with three acts.</p>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Working title" aria-label="Project title" autoFocus />
      <button type="submit" disabled={!title.trim()}>
        Create project
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

function Planner({ data, reload }: { data: PlannerData; reload: () => Promise<void> }) {
  const [view, setView] = useState<'planner' | 'story' | 'board' | 'known' | 'timeline' | 'export' | 'import'>('planner');
  const [drawerCardId, setDrawerCardId] = useState<string | null>(null);
  const [selectedBeatId, setSelectedBeatId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const projectId = data.project.id;
  const [filters, setFilters] = useState<PlannerFilters>(() => loadFilters(data.project.id));
  const changeFilters = (next: PlannerFilters) => {
    setFilters(next);
    saveFilters(projectId, next);
  };
  const visible = useMemo(() => applyPlannerFilters(data, filters), [data, filters]);

  /** Run a change, then reload. Errors and warnings land in the notice bar. */
  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      setNotice(null);
      try {
        const result = await fn();
        const warnings = (result as { warnings?: unknown } | undefined)?.warnings;
        if (Array.isArray(warnings) && warnings.length > 0) setNotice({ kind: 'info', text: warnings.join(' ') });
      } catch (err) {
        setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      }
      await reload();
    },
    [reload],
  );

  const selectedBeat = data.beats.find((b) => b.id === selectedBeatId) ?? null;
  const flagged = useMemo(() => new Set(data.attention.flatMap((a) => a.beatIds)), [data.attention]);

  const handlers: PlannerHandlers = {
    onAddBeat: (targetType, targetId, nodeId, kind: BeatKind) =>
      void act(async () => {
        const { beat } = await api.addBeat({ targetType, targetId, nodeId, kind });
        setSelectedBeatId(beat.id);
      }),
    onMoveBeat: (beatId, nodeId) => void act(() => withConfirm((c) => api.moveBeat(beatId, nodeId, c))),
    onSelectBeat: setSelectedBeatId,
    onAddChapter: (actId) =>
      void act(async () => {
        const n = data.columns.filter((c) => c.node.kind === 'chapter').length + 1;
        await api.addNode(projectId, { parentId: actId, kind: 'chapter', title: `Chapter ${n}` });
      }),
    onReorderNode: (nodeId, direction) => void act(() => api.reorderNode(nodeId, direction)),
    onDeleteNode: (nodeId) => {
      const node = data.columns.find((c) => c.node.id === nodeId)?.node;
      if (!node) return;
      void confirmDeleteNode(nodeId, node.title).then((ok) => {
        if (ok) void act(() => withConfirm((c) => api.deleteNode(nodeId, c)));
      });
    },
    onAddFact: (cardId, surfaceText) => void act(() => api.addFact(cardId, { surfaceText })),
    onOpenCard: setDrawerCardId,
    onFocusCard: (cardId) => changeFilters({ ...filters, focusCardId: cardId }),
    onHideCard: (cardId) => void act(() => withConfirm((c) => api.updateCard(cardId, { hidden: true }, c))),
  };

  const selectAttention = (item: AttentionItem) => setSelectedBeatId(item.beatIds[0] ?? null);

  const save = (patch: BeatPatch) => selectedBeat && void act(() => withConfirm((c) => api.updateBeat(selectedBeat.id, patch, c)));

  return (
    <section>
      <h2>{data.project.title}</h2>
      <Toolbar
        onAddCard={(type, name) => {
          // a new card of a hidden type would vanish from view, so show that type again
          if (filters.hiddenTypes.includes(type) && !filters.focusCardId) changeFilters({ ...filters, hiddenTypes: filters.hiddenTypes.filter((t) => t !== type) });
          void act(() => api.addCard(projectId, { type, name }));
        }}
      />
      {notice && (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={notice.kind === 'error' ? 'error' : 'notice'}>
          {notice.text}
        </p>
      )}
      <nav className="tabs" role="tablist" aria-label="View">
        {(['planner', 'story', 'board', 'known', 'timeline', 'export', 'import'] as const).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>
            {{ planner: 'Beat planner', story: 'Story', board: 'Board', known: 'Known at chapter', timeline: 'Timeline', export: 'Export', import: 'Import' }[v]}
          </button>
        ))}
      </nav>
      {view === 'story' && <StoryView data={data} run={(fn) => void act(fn)} />}
      {view === 'board' && <BoardView data={data} onOpenCard={setDrawerCardId} />}
      {view === 'known' && <KnownView data={data} onOpenCard={setDrawerCardId} />}
      {view === 'timeline' && <TimelineView data={data} />}
      {view === 'export' && <ExportView data={data} />}
      {view === 'import' && <ImportView projectId={projectId} onImported={reload} />}
      {drawerCardId && (data.cards.some((c) => c.card.id === drawerCardId) || data.hiddenCards.some((c) => c.id === drawerCardId)) && (
        <CardDrawer key={drawerCardId} cardId={drawerCardId} onClose={() => setDrawerCardId(null)} onChanged={reload} nodes={data.columns.map((c) => ({ id: c.node.id, title: c.node.title, kind: c.node.kind, depth: c.depth }))} />
      )}
      <div className="layout" hidden={view !== 'planner'}>
        <div className="grid-wrap">
          <PlannerFilterBar data={data} filters={filters} onChange={changeFilters} />
          <HiddenCards
            cards={data.hiddenCards}
            onOpen={setDrawerCardId}
            onBringBack={(id) => void act(() => api.updateCard(id, { hidden: false }))}
          />
          {data.cards.length > 0 && visible.cards.length === 0 ? (
            <p className="muted">No cards match these filters.</p>
          ) : (
            <PlannerGrid data={visible} selectedBeatId={selectedBeatId} flaggedBeatIds={flagged} handlers={handlers} />
          )}
        </div>
        <div className="side">
          <AttentionPanel items={data.attention} onSelect={selectAttention} />
          {selectedBeat && (
            <BeatEditor
              key={JSON.stringify(selectedBeat)}
              beat={selectedBeat}
              data={data}
              onSave={save}
              onMove={(nodeId) => handlers.onMoveBeat(selectedBeat.id, nodeId)}
              onDelete={() => {
                void act(() => withConfirm((c) => api.deleteBeat(selectedBeat.id, c)));
                setSelectedBeatId(null);
              }}
              onClose={() => setSelectedBeatId(null)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

function Toolbar({ onAddCard }: { onAddCard: (type: CardType, name: string) => void }) {
  const [type, setType] = useState<CardType>('suspect');
  const [name, setName] = useState('');
  return (
    <form
      className="toolbar"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onAddCard(type, name);
        setName('');
      }}
    >
      <select value={type} onChange={(e) => setType(e.target.value as CardType)} aria-label="Card type">
        {CARD_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New card name" aria-label="New card name" />
      <button type="submit" disabled={!name.trim()}>
        Add card
      </button>
    </form>
  );
}
