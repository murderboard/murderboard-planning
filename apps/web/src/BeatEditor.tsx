import { useEffect, useRef, useState } from 'react';
import type { Beat, BeatKind, BeatPatch, PlannerData } from '@murderboard/core';
import { withConfirm } from './actions';
import { api } from './api';
import { BEAT_AUDIENCES, BEAT_STATUSES, RETIRE_DISPLAYS, RETIRE_LABEL, kindChipLabel, kindsFor } from './constants';
import { Seg, Sheet } from './Sheet';

const TEXT_DELAY = 400;
const CARD_KINDS: readonly BeatKind[] = ['introduce', 'retire'];

/**
 * The beat sheet. Every field saves as soon as it changes (text after a short pause), so there is no Save button.
 * A published beat still asks before each change goes through.
 */
export function BeatSheet({
  beat,
  data,
  run,
  onClose,
  onDeleted,
}: {
  beat: Beat;
  data: PlannerData;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const isCard = beat.targetType === 'card';
  const card = data.cards.find((c) => (isCard ? c.card.id === beat.targetId : c.facts.some((f) => f.id === beat.targetId)));
  const fact = isCard ? undefined : card?.facts.find((f) => f.id === beat.targetId);
  const kinds = isCard ? (CARD_KINDS.includes(beat.kind) ? CARD_KINDS : [...CARD_KINDS, beat.kind]) : kindsFor(false, beat.kind);

  const save = (patch: BeatPatch) => run(() => withConfirm((c) => api.updateBeat(beat.id, patch, c)));
  // Remounting the select after a move puts it back on the beat's real place if a confirmation was declined.
  const [moveKey, setMoveKey] = useState(0);
  // Set once the beat is deleted, so text still waiting to save when the sheet closes isn't sent for a beat that is gone.
  const deleted = useRef(false);
  const [removing, setRemoving] = useState<{ busy: boolean; error?: string }>({ busy: false });

  /** Delete first, then close, so a slow or failed delete is visible here instead of the sheet vanishing as if it worked. */
  const remove = async () => {
    setRemoving({ busy: true });
    try {
      const done = await withConfirm((c) => api.deleteBeat(beat.id, c));
      if (done === undefined) return setRemoving({ busy: false }); // declined at the confirmation
      deleted.current = true;
      onDeleted();
      await run(async () => {}); // reload the plan
    } catch (err) {
      setRemoving({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <Sheet label="Beat editor" kicker={card?.card.name} title={fact ? fact.surfaceText : 'Card beat'} closeLabel="Close editor" onClose={onClose}>
      <Seg label="Kind" options={kinds} value={beat.kind} format={(k) => kindChipLabel(k, !isCard)} onChange={(kind) => void save({ kind, ...(kind === 'retire' ? { retireDisplay: beat.retireDisplay ?? 'remove' } : {}) })} />
      {beat.kind === 'retire' && (
        <Seg label="When it retires" options={RETIRE_DISPLAYS} value={beat.retireDisplay ?? 'remove'} format={(d) => RETIRE_LABEL[d]} onChange={(retireDisplay) => void save({ retireDisplay })} />
      )}
      <Seg label="Who learns it" options={BEAT_AUDIENCES} value={beat.audience} onChange={(audience) => void save({ audience })} />
      <Seg label="Status" options={BEAT_STATUSES} value={beat.status} onChange={(status) => void save({ status })} />
      <div className="field">
        <label htmlFor="beat-node">Placed in</label>
        <select
          key={moveKey}
          id="beat-node"
          className="input"
          value={beat.nodeId}
          onChange={(e) => {
            const nodeId = e.target.value;
            if (nodeId !== beat.nodeId) void run(() => withConfirm((c) => api.moveBeat(beat.id, nodeId, c))).then(() => setMoveKey((k) => k + 1));
          }}
        >
          {data.columns.map((c) => (
            <option key={c.node.id} value={c.node.id}>
              {`${'   '.repeat(c.depth)}${c.node.title}${c.node.kind === 'act' ? ' (somewhere in act)' : ''}`}
            </option>
          ))}
        </select>
      </div>
      <AutoText skip={deleted} id="beat-reader" label="Reader-facing text" value={beat.readerText ?? ''} placeholder="What appears on the reader's board" onSave={(v) => save({ readerText: v || null })} />
      <AutoText skip={deleted} id="beat-note" label="Private note" value={beat.note ?? ''} placeholder="Only you see this" onSave={(v) => save({ note: v || null })} />
      {removing.error && (
        <p role="alert" className="error">
          Could not delete the beat: {removing.error}
        </p>
      )}
      <button type="button" className="btn btn-secondary btn-danger" disabled={removing.busy} onClick={() => void remove()}>
        {removing.busy ? 'Deleting…' : 'Delete beat'}
      </button>
    </Sheet>
  );
}

/** A textarea that saves after a pause in typing, when it loses focus, and when the sheet closes. */
function AutoText({ id, label, value, placeholder, onSave, skip }: { skip: { current: boolean }; id: string; label: string; value: string; placeholder: string; onSave: (v: string) => unknown }) {
  const [text, setText] = useState(value);
  const saved = useRef(value);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; text: string } | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  const flush = () => {
    const p = pending.current;
    if (!p || skip.current) return;
    clearTimeout(p.timer);
    pending.current = null;
    const next = p.text.trim();
    if (next !== saved.current.trim()) {
      saved.current = next;
      void saveRef.current(next);
    }
  };

  useEffect(() => flush, []); // save anything still waiting when the sheet closes

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="input"
        rows={3}
        value={text}
        placeholder={placeholder}
        onBlur={flush}
        onChange={(e) => {
          setText(e.target.value);
          if (pending.current) clearTimeout(pending.current.timer);
          pending.current = { text: e.target.value, timer: setTimeout(flush, TEXT_DELAY) };
        }}
      />
    </div>
  );
}
