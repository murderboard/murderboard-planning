import type { Beat, BeatPatch, Card, CardPatch, Fact, CreateBeatInput, FactPatch, MoveBeatResult, NodeDeletionImpact, NodeKind, NodePatch, PlannerData, Project, ProjectTree } from '@murderboard/core';
import type { SuspicionLevel, TimelineEntry } from '@murderboard/core';
import type { Audience, BoardData, CardDetail, KnownData, CardType, ConnectionPatch, ConnectionType, FactTag } from '@murderboard/core';

/** An error from the API. `code` is "confirmation_required" when a published beat is involved. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
  get needsConfirmation() {
    return this.code === 'confirmation_required';
  }
}

/** Called once on a 401, to renew the sign-in session. Set by the app when sign-in is on. */
let renewSession: (() => Promise<boolean>) | null = null;
export const setSessionRenewer = (fn: (() => Promise<boolean>) | null) => {
  renewSession = fn;
};

/** How long to wait for the server before giving up, so a stalled connection shows an error instead of loading forever. */
const REQUEST_TIMEOUT_MS = 30_000;
const RENEW_TIMEOUT_MS = 10_000;

async function fetchWithTimeout(path: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(path, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) throw new Error('The server took too long to answer. Check your connection and try again.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function renewWithTimeout(): Promise<boolean> {
  if (!renewSession) return false;
  return Promise.race([renewSession().catch(() => false), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), RENEW_TIMEOUT_MS))]);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res = await fetchWithTimeout(path, init);
  if (res.status === 401 && renewSession && (await renewWithTimeout())) res = await fetchWithTimeout(path, init);
  // The server couldn't check sign-in for a moment (it is a lookup that can blip); reading is safe to try once more.
  if (res.status === 503 && (init?.method ?? 'GET') === 'GET') {
    await new Promise((resolve) => setTimeout(resolve, 800));
    res = await fetchWithTimeout(path, init);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.code);
  return body as T;
}

const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const confirmQuery = (confirmPublished: boolean) => (confirmPublished ? '?confirmPublished=true' : '');

export const api = {
  listProjects: () => request<{ projects: Project[] }>('/api/projects').then((r) => r.projects),
  getProject: (id: string) => request<ProjectTree>(`/api/projects/${id}`),
  createProject: (title: string) => send<ProjectTree>('POST', '/api/projects', { title }),
  planner: (projectId: string) => request<PlannerData>(`/api/projects/${projectId}/planner`),

  addNode: (projectId: string, input: { parentId: string | null; kind: NodeKind; title: string }) =>
    send('POST', `/api/projects/${projectId}/nodes`, input),
  updateNode: (id: string, patch: NodePatch) => send('PATCH', `/api/nodes/${id}`, patch),
  moveNode: (id: string, input: { parentId: string | null; beforeId?: string | null }, confirmPublished = false) =>
    send('POST', `/api/nodes/${id}/move`, { ...input, confirmPublished }),
  reorderNode: (id: string, direction: 'earlier' | 'later') => send('POST', `/api/nodes/${id}/reorder`, { direction }),
  nodeDeletionImpact: (id: string) => request<{ impact: NodeDeletionImpact }>(`/api/nodes/${id}/deletion-impact`).then((r) => r.impact),
  deleteNode: (id: string, confirmPublished = false) => send('DELETE', `/api/nodes/${id}${confirmQuery(confirmPublished)}`),

  addCard: (projectId: string, input: { type: CardType; name: string }) => send<{ card: Card }>('POST', `/api/projects/${projectId}/cards`, input),
  updateCard: (id: string, patch: CardPatch, confirmPublished = false) => send('PATCH', `/api/cards/${id}${confirmQuery(confirmPublished)}`, patch),
  deleteCard: (id: string, confirmPublished = false) => send('DELETE', `/api/cards/${id}${confirmQuery(confirmPublished)}`),
  addFact: (cardId: string, input: { surfaceText: string; trueText?: string | null; tag?: FactTag }) =>
    send<{ fact: Fact }>('POST', `/api/cards/${cardId}/facts`, input),
  updateFact: (id: string, patch: FactPatch) => send('PATCH', `/api/facts/${id}`, patch),
  deleteFact: (id: string, confirmPublished = false) => send('DELETE', `/api/facts/${id}${confirmQuery(confirmPublished)}`),
  /** Turn a fact into its own card (a finding), linked back to the card it came from. */
  promoteFact: (id: string, confirmPublished = false) => send<{ card: Card; connection: { id: string } }>('POST', `/api/facts/${id}/promote${confirmQuery(confirmPublished)}`, {}),

  addBeat: (input: CreateBeatInput) => send<{ beat: Beat }>('POST', '/api/beats', input),
  updateBeat: (id: string, patch: BeatPatch, confirmPublished = false) =>
    send<{ beat: Beat }>('PATCH', `/api/beats/${id}${confirmQuery(confirmPublished)}`, patch),
  moveBeat: (id: string, nodeId: string, confirmPublished = false) =>
    send<MoveBeatResult>('POST', `/api/beats/${id}/move`, { nodeId, confirmPublished }),
  deleteBeat: (id: string, confirmPublished = false) => send('DELETE', `/api/beats/${id}${confirmQuery(confirmPublished)}`),

  board: (projectId: string, scope: string | null) => request<BoardData>(`/api/projects/${projectId}/board?scope=${scope ?? 'overview'}`),
  pinCard: (projectId: string, scopeNodeId: string | null, cardId: string, x: number, y: number) =>
    send('PUT', `/api/projects/${projectId}/layout`, { scopeNodeId, cardId, x, y }),
  unpinCard: (projectId: string, scopeNodeId: string | null, cardId: string) =>
    send('DELETE', `/api/projects/${projectId}/layout?scope=${scopeNodeId ?? 'overview'}&cardId=${cardId}`),
  addConnection: (projectId: string, input: { fromCardId: string; toCardId: string; type?: ConnectionType; label?: string }) =>
    send<{ connection: { id: string } }>('POST', `/api/projects/${projectId}/connections`, input),
  updateConnection: (id: string, patch: ConnectionPatch) => send('PATCH', `/api/connections/${id}`, patch),
  revealConnection: (id: string, nodeId: string | null, confirmPublished = false) => send('PUT', `/api/connections/${id}/reveal`, { nodeId, confirmPublished }),
  deleteConnection: (id: string, confirmPublished = false) => send('DELETE', `/api/connections/${id}${confirmQuery(confirmPublished)}`),

  known: (projectId: string, scope: string | null, audience: Audience) =>
    request<KnownData>(`/api/projects/${projectId}/known?scope=${scope ?? 'overview'}&audience=${audience}`),
  cardDetail: (cardId: string) => request<CardDetail>(`/api/cards/${cardId}/detail`),

  setSuspicion: (cardId: string, input: { nodeId: string; level: SuspicionLevel; note?: string }) => send('PUT', `/api/cards/${cardId}/suspicion`, input),
  clearSuspicion: (cardId: string, nodeId: string) => send('DELETE', `/api/cards/${cardId}/suspicion/${nodeId}`),

  timeline: (projectId: string) => request<{ events: TimelineEntry[] }>(`/api/projects/${projectId}/timeline`).then((r) => r.events),
  addTimelineEvent: (projectId: string, input: { whenLabel: string; publicVersion?: string; trueVersion?: string; cardIds?: string[] }) =>
    send('POST', `/api/projects/${projectId}/timeline`, input),
  updateTimelineEvent: (id: string, patch: { whenLabel?: string; publicVersion?: string | null; trueVersion?: string | null; cardIds?: string[] }) =>
    send('PATCH', `/api/timeline/${id}`, patch),
  moveTimelineEvent: (id: string, direction: 'earlier' | 'later') => send('POST', `/api/timeline/${id}/move`, { direction }),
  deleteTimelineEvent: (id: string) => send('DELETE', `/api/timeline/${id}`),

  briefing: (projectId: string, nodeId: string) => request<{ markdown: string }>(`/api/projects/${projectId}/briefing/${nodeId}`).then((r) => r.markdown),
  exportPreview: (projectId: string) => request<{ outputDir: string | null; files: { path: string; bytes: number }[] }>(`/api/projects/${projectId}/export`),
  writeExport: (projectId: string) => send<{ outputDir: string; written: string[]; unchanged: string[]; removed: string[] }>('POST', `/api/projects/${projectId}/export`),

  publishChapter: (nodeId: string) => send<{ snapshot: SnapshotSummary; warnings: string[]; files: string[] }>('POST', `/api/nodes/${nodeId}/publish`),
  shares: (projectId: string) => request<{ shares: ShareLink[] }>(`/api/projects/${projectId}/shares`).then((r) => r.shares),
  createShare: (projectId: string, label?: string) => send<{ share: ShareLink }>('POST', `/api/projects/${projectId}/shares`, { label: label ?? null }).then((r) => r.share),
  revokeShare: (id: string) => send('DELETE', `/api/shares/${id}`),
  snapshots: (projectId: string) => request<{ snapshots: SnapshotSummary[] }>(`/api/projects/${projectId}/snapshots`).then((r) => r.snapshots),
  importStatus: () => request<{ available: boolean; model: string }>('/api/import/status'),
  importParse: (projectId: string, files: { name: string; text: string }[]) =>
    send<{ results: ImportParseResult[] }>('POST', `/api/projects/${projectId}/import/parse`, { files }).then((r) => r.results),
  importApply: (projectId: string, items: ImportItemInput[]) =>
    send<{ created: number; merged: number; skipped: number; factsAdded: number }>('POST', `/api/projects/${projectId}/import/apply`, { items }),
};

export interface ImportedFact {
  surfaceText: string;
  trueText: string | null;
  tag: FactTag;
}
export interface ImportedCard {
  type: CardType;
  name: string;
  aliases: string[];
  privateNotes: string | null;
  sections: { title: string; body: string }[];
  facts: ImportedFact[];
}
export interface ImportParseResult {
  name: string;
  cards: (ImportedCard & { match: { id: string; name: string; type: CardType; hidden?: boolean } | null })[];
  error?: string;
}
export interface ImportItemInput extends ImportedCard {
  action: 'create' | 'merge' | 'skip';
  mergeIntoId?: string;
  /** Add a new card hidden: related to the story but not in it. */
  hidden?: boolean;
  source?: string;
}

export interface SnapshotSummary {
  id: string;
  nodeId: string;
  takenAt: string;
  chapterNumber: number;
  chapterTitle: string;
  cardCount: number;
  imagePath: string | null;
}

/** A link anyone can open to see the published boards. */
export interface ShareLink {
  id: string;
  token: string;
  label: string | null;
  createdAt: string;
}
