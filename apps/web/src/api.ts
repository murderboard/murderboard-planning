import type { Project, ProjectTree } from '@murderboard/core';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export const api = {
  listProjects: () => request<{ projects: Project[] }>('/api/projects').then((r) => r.projects),
  getProject: (id: string) => request<ProjectTree>(`/api/projects/${id}`),
  createProject: (title: string) =>
    request<ProjectTree>('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    }),
};
