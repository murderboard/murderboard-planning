import { useState } from 'react';
import type { Beat, BeatAudience, BeatKind, BeatPatch, BeatStatus, BeatTargetType, TimelineBeat } from '@murderboard/core';
import { BEAT_AUDIENCES, BEAT_STATUSES, KIND_LABEL, RETIRE_DISPLAYS, RETIRE_LABEL, kindOptionLabel } from './constants';

export interface NodeOption {
  id: string;
  title: string;
  kind: 'act' | 'chapter' | 'scene';
  depth: number;
}

export interface PlacementHandlers {
  onAdd: (input: { targetType: BeatTargetType; targetId: string; nodeId: string; kind: BeatKind; audience: BeatAudience }) => void;
  onUpdate: (beatId: string, patch: BeatPatch) => void;
  onMove: (beatId: string, nodeId: string) => void;
  onDelete: (beatId: string) => void;
}

const indent = (depth: number) => '  '.repeat(depth);

function NodeSelect({ nodes, value, onChange, label }: { nodes: NodeOption[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {nodes.map((n) => (
        <option key={n.id} value={n.id}>
          {indent(n.depth)}
          {n.title}
        </option>
      ))}
    </select>
  );
}

/**
 * Where a card or fact lands in the story: which act, chapter or scene, in what way, and for whom.
 * Every change is saved straight away.
 */
export function Placement({
  label,
  targetType,
  targetId,
  beats,
  nodes,
  kinds,
  handlers,
}: {
  label: string;
  targetType: BeatTargetType;
  targetId: string;
  beats: TimelineBeat[];
  nodes: NodeOption[];
  kinds: readonly BeatKind[];
  handlers: PlacementHandlers;
}) {
  const [nodeId, setNodeId] = useState(nodes[0]?.id ?? '');
  const [kind, setKind] = useState<BeatKind>(kinds[0]!);
  const [audience, setAudience] = useState<BeatAudience>('reader');
  const activeNode = nodes.some((n) => n.id === nodeId) ? nodeId : (nodes[0]?.id ?? '');

  return (
    <div className="placement" role="group" aria-label={label}>
      {beats.length === 0 && <p className="muted small">Not placed in the story yet.</p>}
      {beats.map(({ beat }) => (
        <PlacementRow key={JSON.stringify(beat)} beat={beat} nodes={nodes} kinds={kinds} isFact={targetType === 'fact'} handlers={handlers} />
      ))}
      {nodes.length > 0 && (
        <form
          className="placement-add"
          aria-label={`Add to ${label}`}
          onSubmit={(e) => {
            e.preventDefault();
            handlers.onAdd({ targetType, targetId, nodeId: activeNode, kind, audience });
          }}
        >
          <NodeSelect nodes={nodes} value={activeNode} onChange={setNodeId} label={`${label}: where`} />
          <select value={kind} aria-label={`${label}: how`} onChange={(e) => setKind(e.target.value as BeatKind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindOptionLabel(k, targetType === 'fact')}
              </option>
            ))}
          </select>
          <select value={audience} aria-label={`${label}: who sees it`} onChange={(e) => setAudience(e.target.value as BeatAudience)}>
            {BEAT_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <button type="submit">Place</button>
        </form>
      )}
    </div>
  );
}

function PlacementRow({ beat, nodes, kinds, isFact, handlers }: { beat: Beat; nodes: NodeOption[]; kinds: readonly BeatKind[]; isFact: boolean; handlers: PlacementHandlers }) {
  const [text, setText] = useState(beat.readerText ?? '');
  const title = nodes.find((n) => n.id === beat.nodeId)?.title ?? '';
  const options = kinds.includes(beat.kind) ? kinds : [...kinds, beat.kind];
  return (
    <div className="placement-row">
      <NodeSelect nodes={nodes} value={beat.nodeId} label={`Where: ${KIND_LABEL[beat.kind]} at ${title}`} onChange={(id) => id !== beat.nodeId && handlers.onMove(beat.id, id)} />
      <select value={beat.kind} aria-label={`How: ${KIND_LABEL[beat.kind]} at ${title}`} onChange={(e) => handlers.onUpdate(beat.id, { kind: e.target.value as BeatKind })}>
        {options.map((k) => (
          <option key={k} value={k}>
            {kindOptionLabel(k, isFact)}
          </option>
        ))}
      </select>
      <select value={beat.audience} aria-label={`Who sees it: ${KIND_LABEL[beat.kind]} at ${title}`} onChange={(e) => handlers.onUpdate(beat.id, { audience: e.target.value as BeatAudience })}>
        {BEAT_AUDIENCES.map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
      <select value={beat.status} aria-label={`Status: ${KIND_LABEL[beat.kind]} at ${title}`} onChange={(e) => handlers.onUpdate(beat.id, { status: e.target.value as BeatStatus })}>
        {BEAT_STATUSES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      {beat.kind === 'retire' && (
        <select
          value={beat.retireDisplay ?? 'remove'}
          aria-label={`When it retires at ${title}`}
          onChange={(e) => handlers.onUpdate(beat.id, { retireDisplay: e.target.value as 'remove' | 'resolved' })}
        >
          {RETIRE_DISPLAYS.map((d) => (
            <option key={d} value={d}>
              {RETIRE_LABEL[d]}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="icon" aria-label={`Remove ${KIND_LABEL[beat.kind]} at ${title}`} onClick={() => handlers.onDelete(beat.id)}>
        ✕
      </button>
      {isFact && (beat.kind === 'reframe' || beat.kind === 'resolve' || beat.kind === 'surface') && (
        <input
          className="placement-text"
          value={text}
          placeholder="What the reader is told here (optional)"
          aria-label={`Reader text: ${KIND_LABEL[beat.kind]} at ${title}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() !== (beat.readerText ?? '') && handlers.onUpdate(beat.id, { readerText: text.trim() || null })}
        />
      )}
    </div>
  );
}
