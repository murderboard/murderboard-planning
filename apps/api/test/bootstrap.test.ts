import { describe, expect, it } from 'vitest';
import { buildApp, isHosted } from '../src/bootstrap';

describe('hosted configuration', () => {
  it('counts Vercel or REQUIRE_AUTH as hosted', () => {
    expect(isHosted({})).toBe(false);
    expect(isHosted({ VERCEL: '1' })).toBe(true);
    expect(isHosted({ REQUIRE_AUTH: '1' })).toBe(true);
  });

  it('refuses to start hosted without a real database or file storage, rather than using throwaway ones', async () => {
    await expect(buildApp({ VERCEL: '1' } as NodeJS.ProcessEnv)).rejects.toThrow(/DATABASE_URL/);
  });
});
