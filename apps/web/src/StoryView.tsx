import { useState } from 'react';
import type { NodeMetaField, NodePatch, NodeStatus, NodeKind, PlannerData } from '@murderboard/core';
import { confirmDeleteNode, withConfirm } from './actions';
import { api } from './api';
import { NODE_META_LABELS, NODE_STATUSES } from './constants';

type Tree = PlannerData['structure'][number];
type Run = (fn: () => Promise<unknown>) => void;

const KIND_CHILD: Record<NodeKind, NodeKind | null> = { act: 'chapter', chapter: 'scene', scene: null };

/** What is being dragged, and what the story looks like, shared by every row. */
interface Ctx {
  run: Run;
  remove: (t: Tree) => void;
  projectId: string;
  dragging: Tree | null;
  setDragging: (t: Tree | null) => void;
  /** Move `node` into `parentId`, before `beforeId` (or last). */
  moveTo: (node: Tree['node'], parentId: string | null, beforeId: string | null) => void;
  /** Every place a node of this kind could go. */
  parentsFor: (kind: NodeKind) => { id: string | null; title: string; children: Tree[] }[];
}

/** The story-wide editor: acts, chapters and scenes, and the details the briefings are built from. */
export function StoryView({ data, run }: { data: PlannerData; run: Run }) {
  const projectId = data.project.id;
  const [dragging, setDragging] = useState<Tree | null>(null);
  const moveTo: Ctx['moveTo'] = (node, parentId, beforeId) => {
    setDragging(null);
    run(() => withConfirm((c) => api.moveNode(node.id, { parentId, beforeId }, c)));
  };
  const parentsFor: Ctx['parentsFor'] = (kind) => {
    if (kind === 'act') return [{ id: null, title: 'the story', children: data.structure }];
    const parents = kind === 'chapter' ? data.structure : data.structure.flatMap((a) => a.children);
    return parents.map((t) => ({ id: t.node.id, title: t.node.title, children: t.children }));
  };
  const remove = (tree: Tree) => {
    const { node } = tree;
    void confirmDeleteNode(node.id, node.title).then((ok) => ok && run(() => withConfirm((c) => api.deleteNode(node.id, c))));
  };

  const ctx: Ctx = { run, remove, projectId, dragging, setDragging, moveTo, parentsFor };

  return (
    <div className="story-view" aria-label="Story editor">
      <p className="muted small">
        The shape of the story. Acts, chapters and scenes are where beats are placed; the details below feed each chapter's briefing in the bible.
      </p>
      {data.structure.length === 0 && <p className="muted">No acts yet. Add the first one below.</p>}
      <p className="muted small">Drag a row to reorder it, or into another act or chapter. On a phone, use Move.</p>
      <Children trees={data.structure} parent={null} ctx={ctx} />
      <section aria-label="Story-wide" className="story-wide">
        <h3>Story-wide</h3>
        <button type="button" onClick={() => run(() => api.addNode(projectId, { parentId: null, kind: 'act', title: `Act ${data.structure.length + 1}` }))}>
          Add act
        </button>
      </section>
    </div>
  );
}

/** One level of the tree, with drop slots between the rows while something valid is being dragged. */
function Children({ trees, parent, ctx }: { trees: Tree[]; parent: Tree | null; ctx: Ctx }) {
  const { dragging } = ctx;
  const accepts = !!dragging && dragging.node.kind === (parent ? KIND_CHILD[parent.node.kind] : 'act');
  if (trees.length === 0 && !accepts) return null;
  const parentId = parent?.node.id ?? null;
  const from = dragging && dragging.node.parentId === parentId ? trees.findIndex((t) => t.node.id === dragging.node.id) : -1;
  const slot = (index: number) => {
    // dropping a row right where it already is changes nothing, so don't offer it
    if (!accepts || !dragging || (from !== -1 && (index === from || index === from + 1))) return null;
    const before = trees[index];
    return <DropSlot key={`slot-${index}`} label={before ? `Move ${dragging.node.title} before ${before.node.title}` : `Move ${dragging.node.title} to the end of ${parent?.node.title ?? 'the story'}`} onDrop={() => ctx.moveTo(dragging.node, parentId, before?.node.id ?? null)} />;
  };
  return (
    <ol className="story-tree">
      {trees.map((tree, i) => [slot(i), <NodeRow key={tree.node.id} tree={tree} siblings={trees.length} index={i} ctx={ctx} />])}
      {slot(trees.length)}
    </ol>
  );
}

function DropSlot({ label, onDrop }: { label: string; onDrop: () => void }) {
  const [over, setOver] = useState(false);
  return (
    <li
      className={`drop-slot${over ? ' over' : ''}`}
      aria-label={label}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop();
      }}
    >
      <span className="muted small">Drop here</span>
    </li>
  );
}

function NodeRow({ tree, siblings, index, ctx }: { tree: Tree; siblings: number; index: number; ctx: Ctx }) {
  const { node } = tree;
  const { run, remove, projectId } = ctx;
  const [panel, setPanel] = useState<'edit' | 'move' | null>(null);
  const childKind = KIND_CHILD[node.kind];
  const toggle = (which: 'edit' | 'move') => setPanel(panel === which ? null : which);
  return (
    <li className={`story-node story-${node.kind}${ctx.dragging?.node.id === node.id ? ' dragging' : ''}`}>
      <div
        className="story-row"
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData('text/plain', node.id);
          e.dataTransfer.effectAllowed = 'move';
          ctx.setDragging(tree);
        }}
        onDragEnd={() => ctx.setDragging(null)}
      >
        <span className="grip" aria-hidden="true" title="Drag to move">
          ⠿
        </span>
        <strong>{node.title}</strong>
        <span className="muted small">{node.kind}</span>
        <select value={node.status} aria-label={`Status of ${node.title}`} onChange={(e) => run(() => api.updateNode(node.id, { status: e.target.value as NodeStatus }))}>
          {NODE_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="head-actions">
          <button type="button" className="icon" aria-label={`Move ${node.title} earlier`} disabled={index === 0} onClick={() => run(() => api.reorderNode(node.id, 'earlier'))}>
            ‹
          </button>
          <button type="button" className="icon" aria-label={`Move ${node.title} later`} disabled={index === siblings - 1} onClick={() => run(() => api.reorderNode(node.id, 'later'))}>
            ›
          </button>
          <button type="button" className="link" aria-expanded={panel === 'move'} aria-label={`Move ${node.title} elsewhere`} onClick={() => toggle('move')}>
            Move…
          </button>
          <button type="button" className="link" aria-expanded={panel === 'edit'} onClick={() => toggle('edit')}>
            {panel === 'edit' ? 'Hide details' : `Edit ${node.title}`}
          </button>
          {childKind && (
            <button
              type="button"
              className="link"
              onClick={() => run(() => api.addNode(projectId, { parentId: node.id, kind: childKind, title: `${childKind === 'chapter' ? 'Chapter' : 'Scene'} ${tree.children.length + 1}` }))}
            >
              + {childKind}
            </button>
          )}
          <button type="button" className="danger" aria-label={`Delete ${node.title}`} onClick={() => remove(tree)}>
            Delete
          </button>
        </span>
      </div>
      <NodeSummary node={node} />
      {panel === 'edit' && <NodeForm key={JSON.stringify(node)} tree={tree} onSave={(patch) => run(() => api.updateNode(node.id, patch))} />}
      {panel === 'move' && <MoveForm tree={tree} ctx={ctx} onDone={() => setPanel(null)} />}
      <Children trees={tree.children} parent={tree} ctx={ctx} />
    </li>
  );
}

/** The details at a glance under a row. */
function NodeSummary({ node }: { node: Tree['node'] }) {
  const bits = [
    node.storyDay,
    node.track && `track: ${node.track}`,
    node.wordTarget ? `${node.wordTarget.toLocaleString()} words` : null,
    ...node.meta.map((m) => `${m.label}: ${m.value}`),
  ].filter(Boolean);
  if (!node.summary && bits.length === 0) return null;
  return (
    <div className="story-meta muted small">
      {node.summary && <p>{node.summary}</p>}
      {bits.length > 0 && <p>{bits.join(' · ')}</p>}
    </div>
  );
}

/** Move without dragging: pick the parent and where in it. Works on a phone and from the keyboard. */
function MoveForm({ tree, ctx, onDone }: { tree: Tree; ctx: Ctx; onDone: () => void }) {
  const { node } = tree;
  const parents = ctx.parentsFor(node.kind);
  const [parentId, setParentId] = useState<string | null>(node.parentId);
  const siblingsIn = (id: string | null) => (parents.find((p) => p.id === id)?.children ?? []).filter((c) => c.node.id !== node.id);
  const initialAfter = () => {
    const all = parents.find((p) => p.id === node.parentId)?.children ?? [];
    const i = all.findIndex((c) => c.node.id === node.id);
    return i > 0 ? all[i - 1]!.node.id : FIRST;
  };
  const [after, setAfter] = useState<string>(initialAfter);
  const siblings = siblingsIn(parentId);
  const place = siblings.some((c) => c.node.id === after) ? after : FIRST;
  const parentLabel = node.kind === 'chapter' ? 'Act' : 'Chapter';
  return (
    <form
      className="drawer-form story-form"
      aria-label={`Move ${node.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        const i = place === FIRST ? -1 : siblings.findIndex((c) => c.node.id === place);
        ctx.moveTo(node, parentId, siblings[i + 1]?.node.id ?? null);
        onDone();
      }}
    >
      {node.kind !== 'act' && (
        <label>
          {parentLabel}
          <select value={parentId ?? ''} onChange={(e) => setParentId(e.target.value)}>
            {parents.map((p) => (
              <option key={p.id} value={p.id ?? ''}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Position
        <select value={place} onChange={(e) => setAfter(e.target.value)}>
          <option value={FIRST}>First</option>
          {siblings.map((c) => (
            <option key={c.node.id} value={c.node.id}>
              After {c.node.title}
            </option>
          ))}
        </select>
      </label>
      <button type="submit">Move {node.kind}</button>
    </form>
  );
}

const FIRST = '__first';

function NodeForm({ tree, onSave }: { tree: Tree; onSave: (patch: NodePatch) => void }) {
  const n = tree.node;
  const [title, setTitle] = useState(n.title);
  const [summary, setSummary] = useState(n.summary ?? '');
  const [turn, setTurn] = useState(n.turn ?? '');
  const [hook, setHook] = useState(n.hook ?? '');
  const [warm, setWarm] = useState(n.warmBeat ?? '');
  const [felt, setFelt] = useState(n.antagonistFelt ?? '');
  const [track, setTrack] = useState(n.track ?? '');
  const [day, setDay] = useState(n.storyDay ?? '');
  const [words, setWords] = useState(n.wordTarget?.toString() ?? '');
  const [meta, setMeta] = useState<NodeMetaField[]>(n.meta);
  const isChapter = n.kind === 'chapter';
  const wordsValid = words.trim() === '' || /^\d+$/.test(words.trim());
  const field = (label: string, value: string, set: (v: string) => void, multiline = false) => (
    <label>
      {label}
      {multiline ? <textarea value={value} onChange={(e) => set(e.target.value)} rows={2} /> : <input value={value} onChange={(e) => set(e.target.value)} />}
    </label>
  );
  return (
    <form
      className="drawer-form story-form"
      aria-label={`Details for ${n.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        const patch: NodePatch = {
          title,
          summary: summary.trim() || null,
          storyDay: day.trim() || null,
          track: track.trim() || null,
          wordTarget: words.trim() === '' ? null : Number(words),
          meta,
        };
        if (isChapter) Object.assign(patch, { turn: turn.trim() || null, hook: hook.trim() || null, warmBeat: warm.trim() || null, antagonistFelt: felt.trim() || null });
        onSave(patch);
      }}
    >
      {field('Title', title, setTitle)}
      {field('Summary', summary, setSummary, true)}
      {field('Story day', day, setDay)}
      {field('Track', track, setTrack)}
      {field('Word target', words, setWords)}
      {isChapter && (
        <>
          {field('Turn', turn, setTurn, true)}
          {field('Hook', hook, setHook, true)}
          {field('Warm beat', warm, setWarm, true)}
          {field('Antagonist felt', felt, setFelt, true)}
        </>
      )}
      <MetaEditor fields={meta} onChange={setMeta} />
      <button type="submit" disabled={!title.trim() || !wordsValid}>
        Save {n.kind}
      </button>
    </form>
  );
}

/** Free-form labelled details: POV, setting, time of day, anything. */
function MetaEditor({ fields, onChange }: { fields: NodeMetaField[]; onChange: (f: NodeMetaField[]) => void }) {
  const set = (i: number, p: Partial<NodeMetaField>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));
  return (
    <fieldset className="meta-editor">
      <legend>Details</legend>
      <datalist id="node-meta-labels">
        {NODE_META_LABELS.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      {fields.map((f, i) => (
        <div key={i} className="inline-form">
          <input list="node-meta-labels" value={f.label} aria-label={`Detail ${i + 1} label`} placeholder="Label, e.g. POV" onChange={(e) => set(i, { label: e.target.value })} />
          <input value={f.value} aria-label={`Detail ${i + 1} value`} placeholder="Value" onChange={(e) => set(i, { value: e.target.value })} />
          <button type="button" className="icon" aria-label={`Remove detail ${i + 1}`} onClick={() => onChange(fields.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...fields, { label: '', value: '' }])}>
        Add detail
      </button>
    </fieldset>
  );
}
