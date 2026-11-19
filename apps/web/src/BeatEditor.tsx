import { useState } from 'react';
import type { Beat, BeatPatch, PlannerData } from '@murderboard/core';
import { BEAT_AUDIENCES, BEAT_KINDS, BEAT_STATUSES, KIND_LABEL, RETIRE_DISPLAYS, RETIRE_LABEL, kindOptionLabel } from './constants';

export function BeatEditor({
  beat,
  data,
  onSave,
  onMove,
  onDelete,
  onClose,
}: {
  beat: Beat;
  data: PlannerData;
  onSave: (patch: BeatPatch) => void;
  onMove: (nodeId: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(beat.kind);
  const [audience, setAudience] = useState(beat.audience);
  const [status, setStatus] = useState(beat.status);
  const [readerText, setReaderText] = useState(beat.readerText ?? '');
  const [note, setNote] = useState(beat.note ?? '');
  const [retireDisplay, setRetireDisplay] = useState(beat.retireDisplay ?? 'remove');

  const isCard = beat.targetType === 'card';
  const card = data.cards.find((c) => (isCard ? c.card.id === beat.targetId : c.facts.some((f) => f.id === beat.targetId)));
  const fact = isCard ? undefined : card?.facts.find((f) => f.id === beat.targetId);
  const title = fact ? `${card?.card.name}: ${fact.surfaceText}` : (card?.card.name ?? 'Beat');

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      kind,
      audience,
      status,
      readerText: readerText.trim() || null,
      note: note.trim() || null,
      ...(kind === 'retire' ? { retireDisplay } : {}),
    });
  };

  return (
    <aside className="editor" aria-label="Beat editor">
      <header>
        <h3>{title}</h3>
        <button type="button" className="icon" aria-label="Close editor" onClick={onClose}>
          ✕
        </button>
      </header>

      <label>
        Move to
        <select value={beat.nodeId} onChange={(e) => e.target.value !== beat.nodeId && onMove(e.target.value)}>
          {data.columns.map((c) => (
            <option key={c.node.id} value={c.node.id}>
              {`${'  '.repeat(c.depth)}${c.node.title}`}
            </option>
          ))}
        </select>
      </label>

      <form onSubmit={save}>
        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {BEAT_KINDS.filter((k) => isCard || k !== 'retire').map((k) => (
              <option key={k} value={k}>
                {kindOptionLabel(k, !isCard)}
              </option>
            ))}
          </select>
        </label>
        {kind === 'retire' && (
          <label>
            When it retires
            <select value={retireDisplay} onChange={(e) => setRetireDisplay(e.target.value as typeof retireDisplay)}>
              {RETIRE_DISPLAYS.map((d) => (
                <option key={d} value={d}>
                  {RETIRE_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Who learns it
          <select value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
            {BEAT_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {BEAT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reader-facing text
          <textarea value={readerText} onChange={(e) => setReaderText(e.target.value)} rows={3} placeholder="What appears on the reader's board" />
        </label>
        <label>
          Private note
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Only you see this" />
        </label>
        <div className="actions">
          <button type="submit">Save beat</button>
          <button type="button" className="danger" onClick={onDelete}>
            Delete beat
          </button>
        </div>
      </form>
    </aside>
  );
}
