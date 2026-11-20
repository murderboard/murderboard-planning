import { useCallback, useEffect, useState } from 'react';
import type { CardDetail, CardType, CanonStatus, FactTag, TimelineBeat } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { Placement, type NodeOption, type PlacementHandlers } from './Placement';
import { Sheet } from './Sheet';
import { SECTION_TITLES, CANON_STATUSES, CARD_TYPES, FACT_TAGS, kindChipLabel, SUSPICION_LABEL, SUSPICION_LEVELS } from './constants';



/** The card drawer: everything about one card, including the private parts. Opens over any view. */
export function CardDrawer({ cardId, onClose, onChanged, nodes = [] }: { cardId: string; onClose: () => void; onChanged: () => Promise<void>; nodes?: NodeOption[] }) {
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await api.cardDetail(cardId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [cardId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Run a change, then refresh the drawer and the views behind it. */
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await Promise.all([load(), onChanged()]);
  };

  const chapters = nodes.filter((n) => n.kind !== 'act');
  const handlers: PlacementHandlers = {
    onAdd: (input) => void act(() => api.addBeat(input)),
    onUpdate: (id, patch) => void act(() => withConfirm((c) => api.updateBeat(id, patch, c))),
    onMove: (id, nodeId) => void act(() => withConfirm((c) => api.moveBeat(id, nodeId, c))),
    onDelete: (id) => void act(() => withConfirm((c) => api.deleteBeat(id, c))),
  };

  return (
    <Sheet label="Card drawer" kicker={detail?.card.type} title={detail?.card.name ?? 'Card'} titleLevel={2} closeLabel="Close card drawer" onClose={onClose}>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {detail && (
        <>

          <CardForm key={JSON.stringify(detail.card)} detail={detail} onSave={(patch) => void act(() => api.updateCard(cardId, patch))} />

          <section aria-label="Facts">
            <h3>Facts</h3>
            <p className="muted small">Specific things the story reveals, withholds or twists. Put general background in the reference notes above.</p>
            {detail.facts.length === 0 && <p className="muted">No facts yet.</p>}
            {detail.facts.map(({ fact, beats }) => (
              <div key={fact.id} className="fact-box">
                <FactForm
                  key={JSON.stringify(fact)}
                  fact={fact}
                  onSave={(patch) => void act(() => api.updateFact(fact.id, patch))}
                  onDelete={() => window.confirm('Delete this fact and its beats?') && void act(() => withConfirm((c) => api.deleteFact(fact.id, c)))}
                />
                {!detail.card.hidden && <Placement label={`Placement of fact "${fact.surfaceText}"`} targetType="fact" targetId={fact.id} beats={beats} nodes={nodes} kinds={FACT_KINDS} handlers={handlers} />}
              </div>
            ))}
            <AddFact onAdd={(surfaceText) => void act(() => api.addFact(cardId, { surfaceText }))} />
          </section>

          {!detail.card.hidden && (
            <section aria-label="Card timeline">
              <h3>Where this card appears</h3>
              <p className="muted small">Pick the act, chapter or scene. An act means "somewhere in this act".</p>
              <Placement label="Card placement" targetType="card" targetId={cardId} beats={detail.beats} nodes={nodes} kinds={CARD_KINDS} handlers={handlers} />
            </section>
          )}

          {detail.card.type === 'suspect' && !detail.card.hidden && (
            <SuspicionSection
              detail={detail}
              chapters={chapters}
              onSet={(nodeId, level, note) => void act(() => api.setSuspicion(cardId, { nodeId, level, ...(note ? { note } : {}) }))}
              onClear={(nodeId) => void act(() => api.clearSuspicion(cardId, nodeId))}
            />
          )}

          <section aria-label="Connections">
            <h3>Connections</h3>
            {detail.connections.length === 0 ? (
              <p className="muted">None yet. Draw one on the board.</p>
            ) : (
              <ul>
                {detail.connections.map((c) => (
                  <li key={c.connection.id}>
                    {c.direction === 'out' ? '→' : '←'} {c.otherName}: {c.connection.label ?? c.connection.type.replace('_', ' ')}
                    <span className="muted small"> {c.revealedAtTitle ? `revealed at ${c.revealedAtTitle}` : 'hidden for now'}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <SectionsEditor key={JSON.stringify(detail.card.sections)} sections={detail.card.sections} onSave={(sections) => void act(() => api.updateCard(cardId, { sections }))} />

          {detail.attention.length > 0 && (
            <section aria-label="Card warnings">
              <h3>Needs attention</h3>
              <ul>
                {detail.attention.map((a) => (
                  <li key={a.id}>{a.message}</li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Visibility" className="visibility">
            {detail.card.hidden ? (
              <>
                <p className="muted small">Hidden: kept for reference, but not in this story. It is off the planner, board and published boards.</p>
                <button type="button" className="btn btn-secondary" onClick={() => void act(() => api.updateCard(cardId, { hidden: false }))}>
                  Bring back into the story
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" aria-label="Hide card from this story" onClick={() => void act(() => withConfirm((c) => api.updateCard(cardId, { hidden: true }, c)))}>
                Hide from this story
              </button>
            )}
          </section>
          <button
            type="button"
            className="btn btn-secondary btn-danger"
            onClick={() => {
              if (!window.confirm(`Delete ${detail.card.name}, its facts and its beats?`)) return;
              void act(() => withConfirm((c) => api.deleteCard(cardId, c))).then(onClose);
            }}
          >
            Delete card
          </button>
        </>
      )}
    </Sheet>
  );
}

/** Card types that can be the one who did it. */
const CULPRIT_TYPES = ['suspect', 'poi', 'witness', 'other'] as const;

const CARD_KINDS = ['introduce', 'retire'] as const;
const FACT_KINDS = ['plant', 'surface', 'reframe', 'resolve'] as const;

function BeatList({ beats, empty }: { beats: TimelineBeat[]; empty: string }) {
  if (beats.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <ol className="beat-list">
      {beats.map(({ beat, nodeTitle }) => (
        <li key={beat.id}>
          {nodeTitle} · {kindChipLabel(beat.kind, beat.targetType === 'fact')} · {beat.audience} · {beat.status}
        </li>
      ))}
    </ol>
  );
}

function CardForm({ detail, onSave }: { detail: CardDetail; onSave: (patch: { name: string; type: CardType; aliases: string[]; canonStatus: CanonStatus; privateNotes: string | null; culprit: boolean }) => void }) {
  const c = detail.card;
  const [name, setName] = useState(c.name);
  const [type, setType] = useState<CardType>(c.type);
  const [aliases, setAliases] = useState(c.aliases.join(', '));
  const [canon, setCanon] = useState<CanonStatus>(c.canonStatus);
  const [notes, setNotes] = useState(c.privateNotes ?? '');
  const [culprit, setCulprit] = useState(c.culprit);
  return (
    <form
      className="drawer-form"
      aria-label="Card details"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, type, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean), canonStatus: canon, privateNotes: notes.trim() || null, culprit });
      }}
    >
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Type
        <select value={type} onChange={(e) => setType(e.target.value as CardType)}>
          {CARD_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <label>
        Also called
        <input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="Comma-separated" />
      </label>
      <label>
        Canon
        <select value={canon} onChange={(e) => setCanon(e.target.value as CanonStatus)}>
          {CANON_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {(CULPRIT_TYPES as readonly string[]).includes(type) && (
        <label className="radio">
          <input type="checkbox" checked={culprit} onChange={(e) => setCulprit(e.target.checked)} />
          <span className="dot" aria-hidden="true" />
          Culprit (an accomplice counts too; only the answer key and bible say so)
        </label>
      )}
      <label>
        Private notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Never shown to readers" />
      </label>
      <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
        Save card
      </button>
    </form>
  );
}

function FactForm({
  fact,
  onSave,
  onDelete,
}: {
  fact: CardDetail['facts'][number]['fact'];
  onSave: (patch: { surfaceText: string; trueText: string | null; tag: FactTag }) => void;
  onDelete: () => void;
}) {
  const [surface, setSurface] = useState(fact.surfaceText);
  const [truth, setTruth] = useState(fact.trueText ?? '');
  const [tag, setTag] = useState<FactTag>(fact.tag);
  return (
    <form
      className="drawer-form"
      aria-label={`Fact: ${fact.surfaceText}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ surfaceText: surface, trueText: truth.trim() || null, tag });
      }}
    >
      <label>
        What the reader sees
        <textarea value={surface} onChange={(e) => setSurface(e.target.value)} rows={2} />
      </label>
      <label>
        What's really true
        <textarea value={truth} onChange={(e) => setTruth(e.target.value)} rows={2} placeholder="Leave empty when the surface reading is accurate" />
      </label>
      <fieldset className="seg" role="radiogroup" aria-label="Kind of fact">
        <legend>Kind of fact</legend>
        {FACT_TAGS.map((t) => (
          <label key={t} className="seg-opt">
            <input type="radio" name={`tag-${fact.id}`} value={t} checked={tag === t} onChange={() => setTag(t)} />
            {t.replace('_', ' ')}
          </label>
        ))}
      </fieldset>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={!surface.trim()}>
          Save fact
        </button>
        <button type="button" className="btn btn-secondary btn-danger" onClick={onDelete}>
          Delete fact
        </button>
      </div>
    </form>
  );
}

function AddFact({ onAdd }: { onAdd: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text);
        setText('');
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="New fact: what the reader sees" aria-label="New fact" />
      <button type="submit" className="btn btn-secondary" disabled={!text.trim()}>
        Add fact
      </button>
    </form>
  );
}

function SuspicionSection({
  detail,
  chapters,
  onSet,
  onClear,
}: {
  detail: CardDetail;
  chapters: NodeOption[];
  onSet: (nodeId: string, level: (typeof SUSPICION_LEVELS)[number], note: string) => void;
  onClear: (nodeId: string) => void;
}) {
  const [nodeId, setNodeId] = useState(chapters[0]?.id ?? '');
  const [level, setLevel] = useState<(typeof SUSPICION_LEVELS)[number]>('suspected');
  const [note, setNote] = useState('');
  return (
    <section aria-label="Suspicion">
      <h3>Suspicion</h3>
      <p className="muted small">Starts unsuspected. Each change carries forward until the next one.</p>
      {detail.suspicion.length === 0 && <p className="muted small">No changes set.</p>}
      <ul>
        {detail.suspicion.map((s) => (
          <li key={s.nodeId}>
            {s.nodeTitle}: {SUSPICION_LABEL[s.level]}
            {s.note ? ` — ${s.note}` : ''}{' '}
            <button type="button" className="link" aria-label={`Clear suspicion at ${s.nodeTitle}`} onClick={() => onClear(s.nodeId)}>
              clear
            </button>
          </li>
        ))}
      </ul>
      {chapters.length > 0 && (
        <form
          className="inline-form"
          aria-label="Set suspicion"
          onSubmit={(e) => {
            e.preventDefault();
            onSet(nodeId, level, note.trim());
            setNote('');
          }}
        >
          <select value={nodeId} onChange={(e) => setNodeId(e.target.value)} aria-label="Suspicion at">
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <select value={level} onChange={(e) => setLevel(e.target.value as (typeof SUSPICION_LEVELS)[number])} aria-label="Suspicion level">
            {SUSPICION_LEVELS.map((l) => (
              <option key={l} value={l}>
                {SUSPICION_LABEL[l]}
              </option>
            ))}
          </select>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (optional)" aria-label="Suspicion note" />
          <button type="submit" className="btn btn-secondary">Set</button>
        </form>
      )}
    </section>
  );
}

function SectionsEditor({ sections, onSave }: { sections: { title: string; body: string }[]; onSave: (s: { title: string; body: string }[]) => void }) {
  const [rows, setRows] = useState(sections);
  const dirty = JSON.stringify(rows) !== JSON.stringify(sections);
  const set = (i: number, p: Partial<{ title: string; body: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <section aria-label="Reference notes">
      <h3>Reference notes</h3>
      <p className="muted small">Background, family history, appearance and other write-ups for you. They go in the bible and never reach readers.</p>
      <datalist id="section-titles">
        {SECTION_TITLES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      {rows.map((r, i) => (
        <div key={i} className="section-box">
          <div className="inline-form">
            <input list="section-titles" value={r.title} placeholder="Title" aria-label={`Section ${i + 1} title`} onChange={(e) => set(i, { title: e.target.value })} />
            <button type="button" className="icon" aria-label={`Move section ${i + 1} up`} disabled={i === 0} onClick={() => setRows(rows.map((x, j) => (j === i - 1 ? rows[i]! : j === i ? rows[i - 1]! : x)))}>
              ↑
            </button>
            <button type="button" className="icon" aria-label={`Remove section ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
          <textarea value={r.body} rows={Math.min(14, Math.max(4, r.body.split('\n').length + 1))} aria-label={`Section ${i + 1} text`} onChange={(e) => set(i, { body: e.target.value })} />
        </div>
      ))}
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={() => setRows([...rows, { title: '', body: '' }])}>
          Add section
        </button>
        <button type="button" className="btn btn-primary" disabled={!dirty} onClick={() => onSave(rows)}>
          Save notes
        </button>
      </div>
    </section>
  );
}
