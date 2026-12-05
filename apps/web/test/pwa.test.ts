import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pub = join(import.meta.dirname, '../public');
const read = (f: string) => readFileSync(join(pub, f), 'utf8');

describe('installable app', () => {
  const manifest = JSON.parse(read('manifest.webmanifest')) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };

  it('has what browsers need to offer Install', () => {
    expect(manifest).toMatchObject({ name: 'Murder Board Planner', start_url: '/', display: 'standalone' });
    const sizes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']));
    for (const icon of manifest.icons) {
      const file = join(pub, icon.src.slice(1));
      expect(existsSync(file), icon.src).toBe(true);
      expect([...readFileSync(file).subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    }
  });

  it('links the manifest and icons from the page', () => {
    const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(existsSync(join(pub, 'apple-touch-icon.png'))).toBe(true);
  });

  it('keeps the service worker away from the API and other sites', () => {
    const sw = read('sw.js');
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain('url.origin !== self.location.origin');
  });
});
