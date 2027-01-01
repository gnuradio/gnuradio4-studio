import { afterEach, expect, it, vi } from 'vitest';
import { loadVerifiedModule, sha256 } from './verified-module';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shares a download and refuses changed bytes before creating a module URL', async () => {
  const digest = await sha256(new TextEncoder().encode('approved'));
  const fetch = vi.fn(async () => new Response('changed', { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } }));
  vi.stubGlobal('fetch', fetch);
  const blob = vi.spyOn(URL, 'createObjectURL');
  const callers = Array.from({ length: 4 }, () => new AbortController());
  const results = await Promise.allSettled(callers.map(c => loadVerifiedModule('/widget.mjs', digest, c.signal)));
  expect(fetch).toHaveBeenCalledOnce();
  for (const result of results) expect(result).toMatchObject({
    status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining('approved inventory') }),
  });
  expect(blob).not.toHaveBeenCalled();
});

it('only cancels on final release and cannot evaluate a late response', async () => {
  const bytes = 'export function mount() {}';
  const digest = await sha256(new TextEncoder().encode(bytes));
  const blob = vi.spyOn(URL, 'createObjectURL');
  const fetch = vi.fn(async (_url: string, _options: RequestInit) =>
    new Response(bytes, { headers: { 'Content-Type': 'application/javascript' } }));
  vi.stubGlobal('fetch', fetch);
  const a = new AbortController(), b = new AbortController();
  const results = Promise.allSettled([a, b].map(c => loadVerifiedModule('/widget.mjs', digest, c.signal)));
  const download = fetch.mock.calls[0][1].signal!;
  a.abort();
  expect(download.aborted).toBe(false);
  b.abort();
  expect(download.aborted).toBe(true);
  for (const result of await results) expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
  expect(blob).not.toHaveBeenCalled();
});
