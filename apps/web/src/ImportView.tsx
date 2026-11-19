import { useEffect, useState } from 'react';
import type { CardType, FactTag } from '@murderboard/core';
import { api, type ImportItemInput, type ImportParseResult } from './api';
import { CARD_TYPES, FACT_TAGS } from './constants';

const MAX_FILE_CHARS = 60_000;

interface Row {
  key: string;
  source: string;
  match: { id: string; name: string; type: CardType; hidden?: boolean } | null;
  action: 'create' | 'merge' | 'skip';
  card: ImportItemInput;
}

/** Bulk import: read notes with Claude, review what it found, then add the approved cards. */
export function ImportView({ projectId, onImported }: { projectId: string; onImported: () => Promise<void> }) {
  const [status, setStatus] = useState<{ available: boolean; model: string } | null>(null);
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [pasteName, setPasteName] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [errors, setErrors] = useState<{ name: string; error: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => {
    api.importStatus().then(setStatus).catch(() => setStatus({ available: false, model: '' }));
  }, []);

  const pick = async (list: FileList | null) => {
    if (!list) return;
    const wanted = [...list].filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
    const read = await Promise.all(wanted.map(async (f) => ({ name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, text: await f.text() })));
    const tooLong = read.filter((f) => f.text.length > MAX_FILE_CHARS);
    if (tooLong.length > 0) setMessage({ kind: 'error', text: `Skipped (too long, split them up): ${tooLong.map((f) => f.name).join(', ')}` });
    else setMessage(null);
    setFiles((prev) => [...prev, ...read.filter((f) => f.text.trim() && f.text.length <= MAX_FILE_CHARS)]);
  };

  const addPasted = () => {
    if (!pasteText.trim()) return;
    setFiles((prev) => [...prev, { name: pasteName.trim() || `Pasted note ${prev.length + 1}`, text: pasteText }]);
    setPasteName('');
    setPasteText('');
  };

  const parse = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const results: ImportParseResult[] = await api.importParse(projectId, files);
      setErrors(results.filter((r) => r.error).map((r) => ({ name: r.name, error: r.error! })));
      setRows(
        results.flatMap((r, ri) =>
          r.cards.map((c, ci): Row => {
            const { match, ...card } = c;
            return { key: `${ri}-${ci}`, source: r.name, match, action: match ? 'merge' : 'create', card: { ...card, action: match ? 'merge' : 'create' } };
          }),
        ),
      );
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
    setBusy(false);
  };

  const patch = (key: string, fn: (r: Row) => Row) => setRows((rs) => rs && rs.map((r) => (r.key === key ? fn(r) : r)));

  const apply = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const items: ImportItemInput[] = rows.map((r) => ({ ...r.card, action: r.action, source: r.source, ...(r.action === 'merge' && r.match ? { mergeIntoId: r.match.id } : {}) }));
      const r = await api.importApply(projectId, items);
      setMessage({ kind: 'info', text: `Imported: ${r.created} created, ${r.merged} merged, ${r.skipped} skipped, ${r.factsAdded} facts added.` });
      setRows(null);
      setFiles([]);
      await onImported();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
    setBusy(false);
  };

  const setHidden = (hidden: boolean) => setRows((rs) => rs && rs.map((r) => (r.action === 'create' ? { ...r, card: { ...r.card, hidden } } : r)));

  const chosen = rows?.filter((r) => r.action !== 'skip').length ?? 0;

  return (
    <div className="import-view" aria-label="Import">
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'notice'}>
          {message.text}
        </p>
      )}
      {status && !status.available && (
        <p role="alert" className="error">
          Importing needs an Anthropic API key. Start the app with <code>ANTHROPIC_API_KEY=… npm run dev</code>, then reload.
        </p>
      )}

      {!rows && (
        <>
          <p className="muted small">
            Add notes (markdown or text). Claude reads each one and proposes cards with facts, what the reader sees versus what is really true, and private notes. You review everything before anything is saved. The contents of the notes are sent to Claude{status?.model ? ` (${status.model})` : ''}.
          </p>
          <div className="inline-form">
            <label>
              Choose notes
              <input type="file" multiple accept=".md,.markdown,.txt" onChange={(e) => void pick(e.target.files)} />
            </label>
            <label>
              Choose a folder
              <input type="file" multiple {...({ webkitdirectory: '' } as object)} aria-label="Choose a folder" onChange={(e) => void pick(e.target.files)} />
            </label>
          </div>
          <details>
            <summary>Paste a note instead</summary>
            <div className="drawer-form">
              <input value={pasteName} onChange={(e) => setPasteName(e.target.value)} placeholder="Name, e.g. Theo Thomas" aria-label="Pasted note name" />
              <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={6} placeholder="Paste the note text" aria-label="Pasted note text" />
              <button type="button" onClick={addPasted} disabled={!pasteText.trim()}>
                Add pasted note
              </button>
            </div>
          </details>
          {files.length > 0 && (
            <section aria-label="Notes to read">
              <h3>{files.length} note{files.length === 1 ? '' : 's'} ready</h3>
              <ul>
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    {f.name} <span className="muted small">{f.text.length.toLocaleString()} characters</span>{' '}
                    <button type="button" className="link" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      remove
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => void parse()} disabled={busy || !status?.available}>
                {busy ? 'Reading…' : `Read ${files.length} note${files.length === 1 ? '' : 's'}`}
              </button>
            </section>
          )}
        </>
      )}

      {rows && (
        <section aria-label="Review import">
          <h3>Review</h3>
          {errors.map((e) => (
            <p key={e.name} role="alert" className="error">
              {e.name}: {e.error}
            </p>
          ))}
          {rows.length === 0 && <p className="muted">Nothing was found in those notes.</p>}
          {rows.map((r) => (
            <ReviewCard key={r.key} row={r} onChange={(fn) => patch(r.key, fn)} />
          ))}
          {rows.some((r) => r.action === 'create') && (
            <p className="small">
              <button type="button" className="link" onClick={() => setHidden(true)}>
                Add all new cards hidden
              </button>
              <button type="button" className="link" onClick={() => setHidden(false)}>
                Add all new cards to the story
              </button>
            </p>
          )}
          <div className="actions">
            <button type="button" onClick={() => void apply()} disabled={busy || chosen === 0}>
              Import {chosen} card{chosen === 1 ? '' : 's'}
            </button>
            <button type="button" onClick={() => setRows(null)} disabled={busy}>
              Start over
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function ReviewCard({ row, onChange }: { row: Row; onChange: (fn: (r: Row) => Row) => void }) {
  const { card } = row;
  const setCard = (p: Partial<ImportItemInput>) => onChange((r) => ({ ...r, card: { ...r.card, ...p } }));
  const setFact = (i: number, p: Partial<ImportItemInput['facts'][number]>) => setCard({ facts: card.facts.map((f, j) => (j === i ? { ...f, ...p } : f)) });
  return (
    <fieldset className={`review-card ${row.action === 'skip' ? 'skipped' : ''}`} aria-label={`Card: ${card.name}`}>
      <legend>
        {card.name} <span className="muted small">from {row.source}</span>
      </legend>
      <div className="inline-form">
        <select value={row.action} aria-label={`Action for ${card.name}`} onChange={(e) => onChange((r) => ({ ...r, action: e.target.value as Row['action'] }))}>
          <option value="create">Create new card</option>
          {row.match && <option value="merge">{`Merge into "${row.match.name}"${row.match.hidden ? ' (hidden)' : ''}`}</option>}
          <option value="skip">Skip</option>
        </select>
        <select value={card.type} aria-label={`Type of ${card.name}`} onChange={(e) => setCard({ type: e.target.value as CardType })}>
          {CARD_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <input value={card.name} aria-label={`Name of ${card.name}`} onChange={(e) => setCard({ name: e.target.value })} />
      </div>
      {row.action === 'create' && (
        <label className="check small">
          <input type="checkbox" checked={card.hidden === true} aria-label={`Add ${card.name} hidden`} onChange={(e) => setCard({ hidden: e.target.checked })} />
          Hidden: related to the story but not in it (keeps the notes, stays off the planner and board)
        </label>
      )}
      {row.match && row.action === 'create' && <p className="muted small">A card called "{row.match.name}" already exists. Creating will add a second one.</p>}
      <label className="small">
        Also called
        <input value={card.aliases.join(', ')} aria-label={`Aliases of ${card.name}`} onChange={(e) => setCard({ aliases: e.target.value.split(',').map((a) => a.trim()).filter(Boolean) })} />
      </label>
      <label className="small">
        Private notes
        <textarea value={card.privateNotes ?? ''} rows={2} aria-label={`Private notes for ${card.name}`} onChange={(e) => setCard({ privateNotes: e.target.value || null })} />
      </label>
      {card.sections.length > 0 && <p className="muted small">Reference notes (kept for you, never shown to readers)</p>}
      {card.sections.map((s, i) => (
        <div key={`s${i}`} className="section-box">
          <div className="inline-form">
            <input value={s.title} aria-label={`Section ${i + 1} title of ${card.name}`} onChange={(e) => setCard({ sections: card.sections.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
            <button type="button" className="icon" aria-label={`Remove section ${i + 1} of ${card.name}`} onClick={() => setCard({ sections: card.sections.filter((_, j) => j !== i) })}>
              ✕
            </button>
          </div>
          <textarea value={s.body} rows={Math.min(8, Math.max(2, Math.ceil(s.body.length / 110)))} aria-label={`Section ${i + 1} text of ${card.name}`} onChange={(e) => setCard({ sections: card.sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)) })} />
        </div>
      ))}
      {card.facts.length > 0 && <p className="muted small">Tracked facts (things the story reveals or withholds)</p>}
      {card.facts.map((f, i) => (
        <div key={i} className="placement-row">
          <input value={f.surfaceText} aria-label={`Fact ${i + 1} of ${card.name}: what the reader sees`} onChange={(e) => setFact(i, { surfaceText: e.target.value })} />
          <input value={f.trueText ?? ''} placeholder="What it really means (optional)" aria-label={`Fact ${i + 1} of ${card.name}: what it really means`} onChange={(e) => setFact(i, { trueText: e.target.value || null })} />
          <select value={f.tag} aria-label={`Fact ${i + 1} of ${card.name}: kind`} onChange={(e) => setFact(i, { tag: e.target.value as FactTag })}>
            {FACT_TAGS.map((t) => (
              <option key={t} value={t}>
                {t.replace('_', ' ')}
              </option>
            ))}
          </select>
          <button type="button" className="icon" aria-label={`Remove fact ${i + 1} of ${card.name}`} onClick={() => setCard({ facts: card.facts.filter((_, j) => j !== i) })}>
            ✕
          </button>
        </div>
      ))}
    </fieldset>
  );
}
