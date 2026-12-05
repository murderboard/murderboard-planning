import { useEffect, useMemo, useState } from 'react';
import type { PlannerData } from '@murderboard/core';
import { api, type SnapshotSummary } from './api';
import { ShareLinks } from './ShareLinks';

/** Preview a chapter briefing, and write the generated bible into the output folder. */
export function ExportView({ data }: { data: PlannerData }) {
  const projectId = data.project.id;
  const chapters = useMemo(() => data.columns.filter((c) => c.node.kind === 'chapter').map((c) => c.node), [data.columns]);
  const [chapterId, setChapterId] = useState(chapters[0]?.id ?? '');
  const active = chapters.some((c) => c.id === chapterId) ? chapterId : (chapters[0]?.id ?? '');
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [files, setFiles] = useState<{ outputDir: string | null; files: { path: string; bytes: number }[] } | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    api
      .briefing(projectId, active)
      .then((m) => !cancelled && setMarkdown(m))
      .catch((err) => !cancelled && setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) }));
    return () => {
      cancelled = true;
    };
  }, [projectId, active, data]);

  useEffect(() => {
    let cancelled = false;
    api
      .exportPreview(projectId)
      .then((f) => !cancelled && setFiles(f))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, data]);

  const loadSnapshots = () => api.snapshots(projectId).then(setSnapshots).catch(() => undefined);
  useEffect(() => {
    void loadSnapshots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, data]);

  const publish = async () => {
    const chapter = chapters.find((c) => c.id === active);
    if (!chapter || !window.confirm(`Publish ${chapter.title}? This freezes the board as the reader sees it and marks this chapter's beats published.`)) return;
    try {
      const r = await api.publishChapter(chapter.id);
      setMessage({ kind: 'info', text: `Published ${chapter.title}. ${r.warnings.join(' ')}`.trim() });
      await loadSnapshots();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const latest = [...new Map(snapshots.map((s) => [s.nodeId, s])).values()].sort((a, b) => a.chapterNumber - b.chapterNumber);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown ?? '');
      setMessage({ kind: 'info', text: 'Briefing copied.' });
    } catch {
      setMessage({ kind: 'error', text: 'Could not copy. Select the text and copy it by hand.' });
    }
  };

  const write = async () => {
    try {
      const r = await api.writeExport(projectId);
      setMessage({ kind: 'info', text: `Wrote ${r.written.length} files to ${r.outputDir} (${r.unchanged.length} unchanged, ${r.removed.length} removed).` });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="export-view">
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'notice'}>
          {message.text}
        </p>
      )}
      <section aria-label="Chapter briefing">
        <h3>Chapter briefing</h3>
        {chapters.length === 0 ? (
          <p className="muted">Add a chapter to see its briefing.</p>
        ) : (
          <>
            <div className="inline-form">
              <select value={active} onChange={(e) => setChapterId(e.target.value)} aria-label="Briefing chapter">
                {chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => void copy()}>
                Copy briefing
              </button>
              <button type="button" onClick={() => void publish()}>
                Publish chapter
              </button>
            </div>
            <pre className="briefing" aria-label="Briefing text">
              {markdown ?? 'Loading…'}
            </pre>
          </>
        )}
      </section>
      <section aria-label="Published boards">
        <h3>Published boards</h3>
        {latest.length === 0 && <p className="muted">Nothing published yet. Publishing a chapter freezes its board as the reader saw it and saves an image.</p>}
        {latest.length > 0 && (
          <p>
            <a href={`/api/projects/${projectId}/interactive.html`} target="_blank" rel="noreferrer">
              Open the interactive board
            </a>
            <span className="muted small"> · also saved as board/index.html in the output folder, a single file you can host anywhere.</span>
          </p>
        )}
        {latest.length > 0 && (
          <p>
            <a className="btn btn-secondary" href={`/api/projects/${projectId}/boards.zip`} download>
              Download boards zip
            </a>
          </p>
        )}
        {latest.length > 0 && <ShareLinks projectId={projectId} />}
        <div className="published-boards">
          {latest.map((s) => (
            <figure key={s.id}>
              <a href={`/api/snapshots/${s.id}/board.png`} target="_blank" rel="noreferrer">
                <img src={`/api/snapshots/${s.id}/board.svg`} alt={`Published board for ${s.chapterTitle}`} />
              </a>
              <figcaption>
                Chapter {s.chapterNumber}: {s.chapterTitle} · {s.cardCount} cards{s.imagePath ? ` · ${s.imagePath}` : ''}
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section aria-label="Bible files">
        <h3>Bible files</h3>
        <p className="muted small">
          Generated from the plan; regenerate any time. Files go to <code>{files?.outputDir ?? 'no folder configured'}</code>. Only files this tool made are ever replaced or removed.
        </p>
        <p>
          <a className="btn btn-secondary" href={`/api/projects/${projectId}/export.zip`} download>
            Download zip
          </a>{' '}
          <a className="btn btn-secondary" href={`/api/projects/${projectId}/backup.json`} download>
            Download backup
          </a>{' '}
          <button type="button" onClick={() => void write()} disabled={!files?.outputDir}>
            Write files
          </button>
        </p>
        <ul className="muted small">
          {files?.files.map((f) => (
            <li key={f.path}>{f.path}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
