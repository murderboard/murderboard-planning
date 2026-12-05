import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AttentionItem, BeatKind, CardType, PlannerData, Project } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { AttentionList } from './Attention';
import { BeatSheet } from './BeatEditor';
import { BoardView } from './BoardView';
import { CardDrawer } from './CardDrawer';
import { CARD_TYPES } from './constants';
import { BookOpen, ChevronDown, Ellipsis, Eye, LayoutGrid, Pin, Plus, TriangleAlert } from './icons';
import { KnownView } from './KnownView';
import { MoreView, type MoreSub } from './MoreView';
import { PlanView } from './Planner';
import { ProjectSheet } from './ProjectSheet';
import { StoryView } from './StoryView';

type Load =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'empty' }
  | { state: 'ready'; data: PlannerData };

const PROJECT_KEY = 'murderboard.projectId';
const readStoredProject = (): string | null => {
  try {
    return window.localStorage.getItem(PROJECT_KEY);
  } catch {
    return null;
  }
};
const storeProject = (id: string) => {
  try {
    window.localStorage.setItem(PROJECT_KEY, id);
  } catch {
    /* storage unavailable: the app opens the first project next time */
  }
};

const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

/** "Loading…", and after a few seconds a note and a way to retry, since a server that has been idle can be slow to wake. */
function SlowLoading({ onRetry }: { onRetry: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, []);
  return (
    <>
      <p className="muted">Loading…</p>
      {slow && (
        <>
          <p className="muted small">Still loading. The server can take a few seconds to wake up after sitting idle.</p>
          <p>
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </p>
        </>
      )}
    </>
  );
}

export function App() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [projects, setProjects] = useState<Project[]>([]);
  const wanted = useRef<string | null>(readStoredProject());

  /** Reload the project list and the open project (the remembered one, else the first). */
  const refresh = useCallback(async () => {
    try {
      const list = await api.listProjects();
      setProjects(list);
      const open = list.find((p) => p.id === wanted.current) ?? list[0];
      setLoad(open ? { state: 'ready', data: await api.planner(open.id) } : { state: 'empty' });
    } catch (err) {
      setLoad({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // An agent may have changed the plan (through the MCP server) while this tab was in the background.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const switchTo = useCallback(
    (id: string) => {
      wanted.current = id;
      storeProject(id);
      return refresh();
    },
    [refresh],
  );

  const create = useCallback(
    async (title: string) => {
      const tree = await api.createProject(title);
      await switchTo(tree.project.id);
    },
    [switchTo],
  );

  if (load.state === 'ready') {
    return <Workspace key={load.data.project.id} data={load.data} reload={refresh} projects={projects} onSwitch={switchTo} onCreate={create} />;
  }
  return (
    <div className="app">
      <main className="page page-section" style={{ maxWidth: 520 }}>
        <p className="kicker" style={{ marginTop: 24 }}>
          Murder Board
        </p>
        {load.state === 'loading' && <SlowLoading onRetry={() => void refresh()} />}
        {load.state === 'error' && (
          <>
            <p role="alert" className="error">
              Could not load the plan: {load.message}
              {isLocal && (
                <>
                  {' '}
                  Is it running? (<code>npm run dev</code>)
                </>
              )}
            </p>
            <p>
              <button type="button" onClick={() => void refresh()}>
                Try again
              </button>
            </p>
          </>
        )}
        {load.state === 'empty' && <NewProject onCreate={create} />}
      </main>
    </div>
  );
}

function NewProject({ onCreate }: { onCreate: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(title).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
      }}
    >
      <h2 style={{ margin: 0 }}>Start a mystery</h2>
      <p className="muted" style={{ margin: 0 }}>
        No projects yet. Name your mystery to start with three acts.
      </p>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Working title" aria-label="Project title" autoFocus />
      <button type="submit" className="btn btn-primary" disabled={!title.trim()}>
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

type View = 'plan' | 'story' | 'board' | 'known' | 'more';
type CapMode = 'card' | 'fact' | 'note';

const TABS: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'plan', label: 'Plan', icon: <LayoutGrid /> },
  { view: 'story', label: 'Story', icon: <BookOpen /> },
  { view: 'board', label: 'Board', icon: <Pin /> },
  { view: 'known', label: 'Known', icon: <Eye /> },
  { view: 'more', label: 'More', icon: <Ellipsis /> },
];

function Workspace({
  data,
  reload,
  projects,
  onSwitch,
  onCreate,
}: {
  data: PlannerData;
  reload: () => Promise<void>;
  projects: Project[];
  onSwitch: (id: string) => Promise<void>;
  onCreate: (title: string) => Promise<void>;
}) {
  const projectId = data.project.id;
  const [view, setView] = useState<View>('plan');
  const [moreSub, setMoreSub] = useState<MoreSub | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(data.cards[0]?.card.id ?? null);
  const [selectedBeatId, setSelectedBeatId] = useState<string | null>(null);
  const [drawerCardId, setDrawerCardId] = useState<string | null>(null);
  const [drawerFactId, setDrawerFactId] = useState<string | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [attnOpen, setAttnOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  // The selected card falls back to the first one if it was deleted or hidden.
  const card = data.cards.find((c) => c.card.id === selectedCardId) ?? data.cards[0] ?? null;
  const selectedBeat = data.beats.find((b) => b.id === selectedBeatId) ?? null;

  /** Run a change, then reload. Errors and warnings land in the notice line. */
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

  /** Open a card's drawer, optionally with one of its facts already expanded. */
  const openCard = (id: string, factId?: string) => {
    setSelectedBeatId(null);
    setDrawerFactId(factId ?? null);
    setDrawerCardId(id);
  };
  const selectBeat = (id: string | null) => {
    setDrawerCardId(null);
    setSelectedBeatId(id);
  };

  const goToAttention = (item: AttentionItem) => {
    const owner = item.targetType === 'card' ? item.targetId : data.cards.find((c) => c.facts.some((f) => f.id === item.targetId))?.card.id;
    if (owner) setSelectedCardId(owner);
    setView('plan');
    setAttnOpen(false);
    selectBeat(item.beatIds[0] ?? null);
  };

  const addBeat = (targetType: 'card' | 'fact', targetId: string, nodeId: string, kind: BeatKind) =>
    void act(async () => {
      const { beat } = await api.addBeat({ targetType, targetId, nodeId, kind });
      selectBeat(beat.id);
    });

  const drawerOpen = drawerCardId && (data.cards.some((c) => c.card.id === drawerCardId) || data.hiddenCards.some((c) => c.id === drawerCardId));

  return (
    <div className="app">
      <nav className="nav" aria-label="Views">
        <div className="nav-brand">Murder Board</div>
        <div role="tablist" aria-label="View" style={{ display: 'contents' }}>
          {TABS.map((t) => (
            <button
              key={t.view}
              type="button"
              role="tab"
              className="nav-tab"
              aria-selected={view === t.view}
              onClick={() => {
                setView(t.view);
                setMoreSub(null);
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </nav>

      <div className="content">
        <header className="topbar">
          <div className="topbar-inner">
            <button type="button" className="project-switch" onClick={() => setProjectsOpen(true)} aria-haspopup="dialog">
              <span className="kicker">Project</span>
              <span className="project-title">{data.project.title}</span>
              <ChevronDown />
              <span className="sr-only">Switch project</span>
            </button>
            <QuickAdd
              data={data}
              cardName={card?.card.name ?? null}
              attentionCount={data.attention.length}
              attnOpen={attnOpen}
              onToggleAttention={() => setAttnOpen(!attnOpen)}
              onAdd={(mode, text, type) => {
                if (mode === 'card') {
                  return act(async () => {
                    const { card: created } = await api.addCard(projectId, { type, name: text });
                    setSelectedCardId(created.id);
                    setView('plan');
                  });
                }
                if (!card) return Promise.resolve();
                if (mode === 'fact') {
                  setView('plan');
                  return act(() => api.addFact(card.card.id, { surfaceText: text }));
                }
                const notes = card.card.privateNotes ? `${card.card.privateNotes}\n${text}` : text;
                return act(() => api.updateCard(card.card.id, { privateNotes: notes }));
              }}
            />
            {attnOpen && <AttentionList items={data.attention} onSelect={goToAttention} />}
            {notice && (
              <p role={notice.kind === 'error' ? 'alert' : 'status'} className={notice.kind === 'error' ? 'error' : 'notice'} style={{ margin: 0 }}>
                {notice.text}
              </p>
            )}
          </div>
        </header>

        <main className="page">
          {view === 'plan' && (
            <PlanView
              data={data}
              card={card}
              selectedBeatId={selectedBeatId}
              onSelectCard={setSelectedCardId}
              onSelectBeat={selectBeat}
              onAddBeat={addBeat}
              onMoveBeat={(beatId, nodeId) => void act(() => withConfirm((c) => api.moveBeat(beatId, nodeId, c)))}
              onOpenCard={openCard}
              onAddFact={(cardId, text) => act(() => api.addFact(cardId, { surfaceText: text }))}
              onBringBack={(id) => void act(() => api.updateCard(id, { hidden: false }))}
            />
          )}
          {view === 'story' && (
            <section className="page-section">
              <h2 className="page-head">Story</h2>
              <p className="page-lede">Acts, chapters and what you've placed in each.</p>
              <StoryView data={data} run={(fn) => void act(fn)} />
            </section>
          )}
          {view === 'board' && (
            <BoardView
              data={data}
              onOpenCard={openCard}
              onPlaceCard={(id) => {
                setSelectedCardId(id);
                setView('plan');
              }}
            />
          )}
          {view === 'known' && <KnownView data={data} onOpenCard={openCard} />}
          {view === 'more' && <MoreView data={data} sub={moreSub} onSub={setMoreSub} reload={reload} />}
        </main>
      </div>

      {selectedBeat && !drawerCardId && (
        <BeatSheet
          key={selectedBeat.id}
          beat={selectedBeat}
          data={data}
          run={act}
          onClose={() => setSelectedBeatId(null)}
          onDeleted={() => setSelectedBeatId(null)}
        />
      )}
      {drawerOpen && (
        <CardDrawer
          key={drawerCardId}
          cardId={drawerCardId}
          initialFactId={drawerFactId}
          onClose={() => setDrawerCardId(null)}
          onChanged={reload}
          onOpenCard={(id) => {
            setSelectedCardId(id);
            openCard(id);
          }}
          nodes={data.columns.map((c) => ({ id: c.node.id, title: c.node.title, kind: c.node.kind, depth: c.depth }))}
        />
      )}
      {projectsOpen && (
        <ProjectSheet
          projects={projects}
          currentId={projectId}
          onClose={() => setProjectsOpen(false)}
          onSwitch={(id) => {
            setProjectsOpen(false);
            if (id !== projectId) void onSwitch(id);
          }}
          onCreate={onCreate}
        />
      )}
    </div>
  );
}

/** Mode chips, the attention toggle and the one-line capture form in the top bar. */
function QuickAdd({
  data,
  cardName,
  attentionCount,
  attnOpen,
  onToggleAttention,
  onAdd,
}: {
  data: PlannerData;
  cardName: string | null;
  attentionCount: number;
  attnOpen: boolean;
  onToggleAttention: () => void;
  onAdd: (mode: CapMode, text: string, type: CardType) => Promise<void>;
}) {
  const [mode, setMode] = useState<CapMode>('card');
  const [type, setType] = useState<CardType>('suspect');
  const [text, setText] = useState('');
  const needsCard = mode !== 'card';
  const blocked = needsCard && (!cardName || data.cards.length === 0);
  const label = mode === 'card' ? 'New card name' : mode === 'fact' ? `New fact for ${cardName ?? 'a card'}` : `Private note on ${cardName ?? 'a card'}`;
  const placeholder = mode === 'card' ? 'New card name' : blocked ? 'Add a card first' : mode === 'fact' ? `Fact for ${cardName}…` : `Private note on ${cardName}…`;

  return (
    <>
      <div className="topbar-row">
        <div className="mode-chips" role="group" aria-label="Quick add">
          {(['card', 'fact', 'note'] as const).map((m) => (
            <button key={m} type="button" className="chip small" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m[0]!.toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`attn-btn${attentionCount ? ' has-items' : ''}`}
          aria-expanded={attnOpen}
          aria-controls="attention-list"
          aria-label={`Needs attention: ${attentionCount}`}
          onClick={onToggleAttention}
        >
          <TriangleAlert />
          {attentionCount}
        </button>
      </div>
      <form
        className="quick-add"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t || blocked) return;
          setText('');
          void onAdd(mode, t, type);
        }}
      >
        {mode === 'card' && (
          <select className="input" value={type} onChange={(e) => setType(e.target.value as CardType)} aria-label="Card type">
            {CARD_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={label} disabled={blocked} />
        <button type="submit" className="btn btn-primary" aria-label={`Add ${mode}`} disabled={!text.trim() || blocked}>
          <Plus />
        </button>
      </form>
    </>
  );
}
