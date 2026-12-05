import { useEffect, useState } from 'react';
import { api, type ShareLink } from './api';

const urlFor = (token: string) => `${window.location.origin}/s/${token}`;

/** Make and revoke links that show the published boards to anyone who has them. */
export function ShareLinks({ projectId }: { projectId: string }) {
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const load = () =>
    api
      .shares(projectId)
      .then(setLinks)
      .catch((err) => setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) }));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const fail = (err: unknown) => setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });

  const create = async () => {
    try {
      const made = await api.createShare(projectId, label.trim() || undefined);
      setLabel('');
      setMessage({ kind: 'info', text: 'Link created.' });
      setLinks((l) => [...l, made]);
    } catch (err) {
      fail(err);
    }
  };

  const copy = async (link: ShareLink) => {
    try {
      await navigator.clipboard.writeText(urlFor(link.token));
      setMessage({ kind: 'info', text: 'Link copied.' });
    } catch {
      setMessage({ kind: 'error', text: 'Could not copy. Select the link and copy it by hand.' });
    }
  };

  const revoke = async (link: ShareLink) => {
    if (!window.confirm(`Stop this link working${link.label ? ` (${link.label})` : ''}? Anyone using it will see "not available".`)) return;
    try {
      await api.revokeShare(link.id);
      setLinks((l) => l.filter((x) => x.id !== link.id));
      setMessage({ kind: 'info', text: 'Link revoked.' });
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="share-links" role="group" aria-label="Share links">
      <h4>Share links</h4>
      <p className="muted small">
        Anyone with a link can open the interactive board, showing only what readers have seen in the chapters you published. Revoke a link to stop it working.
      </p>
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'notice'}>
          {message.text}
        </p>
      )}
      <div className="share-new">
        <input aria-label="Link label" placeholder="Who is it for? (optional)" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
        <button type="button" onClick={() => void create()}>
          Create link
        </button>
      </div>
      <ul className="share-list">
        {links.map((l) => (
          <li key={l.id}>
            <span className="share-label">{l.label ?? 'Link'}</span>
            <input aria-label={`Link${l.label ? ` for ${l.label}` : ''}`} readOnly value={urlFor(l.token)} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" onClick={() => void copy(l)}>
              Copy
            </button>
            <button type="button" className="danger" onClick={() => void revoke(l)}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
