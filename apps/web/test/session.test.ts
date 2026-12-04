// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, setSessionRenewer } from '../src/api';

afterEach(() => {
  setSessionRenewer(null);
  vi.restoreAllMocks();
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('expired sign-in', () => {
  it('renews the session once and retries the request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(401, { error: 'Sign in required.' })).mockResolvedValueOnce(json(200, { projects: [] }));
    const renew = vi.fn(async () => true);
    setSessionRenewer(renew);
    expect(await api.listProjects()).toEqual([]);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up with the error when renewing fails, and never loops', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(401, { error: 'Sign in required.' }));
    setSessionRenewer(async () => false);
    await expect(api.listProjects()).rejects.toMatchObject({ status: 401, message: 'Sign in required.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    setSessionRenewer(async () => true);
    await expect(api.listProjects()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does nothing special when sign-in is off', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(401, { error: 'no' }));
    await expect(api.listProjects()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
