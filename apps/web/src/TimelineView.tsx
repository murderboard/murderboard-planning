import { useCallback, useEffect, useState } from 'react';
import type { PlannerData, TimelineEntry } from '@murderboard/core';
import { api } from './api';

/** What really happened, in order, next to what everyone is told. Author-only. */
export function TimelineView({ data }: { data: PlannerData }) {
  const projectId = data.project.id;
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEntries(await api.timeline(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [projectId]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await load();
  };

  return (
    <div className="timeline-view" aria-label="Timeline">
      <p className="muted small">The true order of events, kept apart from when the reader finds out. Included in the exported bible.</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {entries?.length === 0 && <p className="muted">No events yet.</p>}
      <ol className="timeline-list">
        {entries?.map((entry, i) => (
          <EventRow
            key={JSON.stringify(entry)}
            entry={entry}
            data={data}
            first={i === 0}
            last={i === entries.length - 1}
            onSave={(patch) => void act(() => api.updateTimelineEvent(entry.event.id, patch))}
            onMove={(d) => void act(() => api.moveTimelineEvent(entry.event.id, d))}
            onDelete={() => window.confirm(`Delete "${entry.event.whenLabel}"?`) && void act(() => api.deleteTimelineEvent(entry.event.id))}
          />
        ))}
      </ol>
      <AddEvent onAdd={(whenLabel) => void act(() => api.addTimelineEvent(projectId, { whenLabel }))} />
    </div>
  );
}

function EventRow({
  entry,
  data,
  first,
  last,
  onSave,
  onMove,
  onDelete,
}: {
  entry: TimelineEntry;
  data: PlannerData;
  first: boolean;
  last: boolean;
  onSave: (patch: { whenLabel: string; publicVersion: string | null; trueVersion: string | null; cardIds: string[] }) => void;
  onMove: (direction: 'earlier' | 'later') => void;
  onDelete: () => void;
}) {
  const e = entry.event;
  const [when, setWhen] = useState(e.whenLabel);
  const [pub, setPub] = useState(e.publicVersion ?? '');
  const [truth, setTruth] = useState(e.trueVersion ?? '');
  const [ids, setIds] = useState(new Set(entry.cardIds));
  return (
    <li>
      <form
        className="drawer-form"
        aria-label={`Event: ${e.whenLabel}`}
        onSubmit={(ev) => {
          ev.preventDefault();
          onSave({ whenLabel: when, publicVersion: pub.trim() || null, trueVersion: truth.trim() || null, cardIds: [...ids] });
        }}
      >
        <label>
          When
          <input value={when} onChange={(x) => setWhen(x.target.value)} />
        </label>
        <label>
          What everyone is told
          <textarea value={pub} onChange={(x) => setPub(x.target.value)} rows={2} />
        </label>
        <label>
          What really happened
          <textarea value={truth} onChange={(x) => setTruth(x.target.value)} rows={2} placeholder="Leave empty when the public version is true" />
        </label>
        <fieldset>
          <legend>Involves</legend>
          {data.cards.map(({ card }) => (
            <label key={card.id} className="check">
              <input
                type="checkbox"
                checked={ids.has(card.id)}
                onChange={(x) => {
                  const next = new Set(ids);
                  if (x.target.checked) next.add(card.id);
                  else next.delete(card.id);
                  setIds(next);
                }}
              />
              {card.name}
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <button type="submit" disabled={!when.trim()}>
            Save event
          </button>
          <button type="button" disabled={first} onClick={() => onMove('earlier')}>
            Earlier
          </button>
          <button type="button" disabled={last} onClick={() => onMove('later')}>
            Later
          </button>
          <button type="button" className="danger" onClick={onDelete}>
            Delete event
          </button>
        </div>
      </form>
    </li>
  );
}

function AddEvent({ onAdd }: { onAdd: (when: string) => void }) {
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
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="When, e.g. Friday 9pm" aria-label="New event time" />
      <button type="submit" disabled={!text.trim()}>
        Add event
      </button>
    </form>
  );
}
