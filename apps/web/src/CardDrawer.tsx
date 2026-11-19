import { useCallback, useEffect, useState } from 'react';
import type { CardDetail, CardType, CanonStatus, FactTag, TimelineBeat } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { CANON_STATUSES, CARD_TYPES, FACT_TAGS, KIND_LABEL } from './constants';

/** The card drawer: everything about one card, including the private parts. Opens over any view. */
export function CardDrawer({ cardId, onClose, onChanged }: { cardId: string; onClose: () => void; onChanged: () => Promise<void> }) {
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

  return (
    <aside className="drawer" aria-label="Card drawer">
      <header>
        <h2>{detail?.card.name ?? 'Card'}</h2>
        <button type="button" className="icon" aria-label="Close card drawer" onClick={onClose}>
          ✕
        </button>
      </header>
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
            {detail.facts.length === 0 && <p className="muted">No facts yet.</p>}
            {detail.facts.map(({ fact, beats }) => (
              <div key={fact.id} className="fact-box">
                <FactForm
                  key={JSON.stringify(fact)}
                  fact={fact}
                  onSave={(patch) => void act(() => api.updateFact(fact.id, patch))}
                  onDelete={() => window.confirm('Delete this fact and its beats?') && void act(() => withConfirm((c) => api.deleteFact(fact.id, c)))}
                />
                <BeatList beats={beats} empty="Not placed in the story yet." />
              </div>
            ))}
            <AddFact onAdd={(surfaceText) => void act(() => api.addFact(cardId, { surfaceText }))} />
          </section>

          <section aria-label="Card timeline">
            <h3>Card timeline</h3>
            <BeatList beats={detail.beats} empty="Not placed in the story yet." />
          </section>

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

          <button
            type="button"
            className="danger"
            onClick={() => {
              if (!window.confirm(`Delete ${detail.card.name}, its facts and its beats?`)) return;
              void act(() => withConfirm((c) => api.deleteCard(cardId, c))).then(onClose);
            }}
          >
            Delete card
          </button>
        </>
      )}
    </aside>
  );
}

function BeatList({ beats, empty }: { beats: TimelineBeat[]; empty: string }) {
  if (beats.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <ol className="beat-list">
      {beats.map(({ beat, nodeTitle }) => (
        <li key={beat.id}>
          {nodeTitle} · {KIND_LABEL[beat.kind]} · {beat.audience} · {beat.status}
        </li>
      ))}
    </ol>
  );
}

function CardForm({ detail, onSave }: { detail: CardDetail; onSave: (patch: { name: string; type: CardType; aliases: string[]; canonStatus: CanonStatus; privateNotes: string | null }) => void }) {
  const c = detail.card;
  const [name, setName] = useState(c.name);
  const [type, setType] = useState<CardType>(c.type);
  const [aliases, setAliases] = useState(c.aliases.join(', '));
  const [canon, setCanon] = useState<CanonStatus>(c.canonStatus);
  const [notes, setNotes] = useState(c.privateNotes ?? '');
  return (
    <form
      className="drawer-form"
      aria-label="Card details"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, type, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean), canonStatus: canon, privateNotes: notes.trim() || null });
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
      <label>
        Private notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Never shown to readers" />
      </label>
      <button type="submit" disabled={!name.trim()}>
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
        What it really means
        <textarea value={truth} onChange={(e) => setTruth(e.target.value)} rows={2} placeholder="Leave empty when the surface reading is accurate" />
      </label>
      <label>
        Kind of fact
        <select value={tag} onChange={(e) => setTag(e.target.value as FactTag)}>
          {FACT_TAGS.map((t) => (
            <option key={t} value={t}>
              {t.replace('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <div className="actions">
        <button type="submit" disabled={!surface.trim()}>
          Save fact
        </button>
        <button type="button" className="danger" onClick={onDelete}>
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
      <button type="submit" disabled={!text.trim()}>
        Add fact
      </button>
    </form>
  );
}
