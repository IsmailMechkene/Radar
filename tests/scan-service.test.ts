import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../src/core/db/migrate';
import { insertSource } from '../src/core/db/sources';
import { createHttpClient } from '../src/core/http/client';
import { createScanService } from '../src/main/scan';
import { tempDb } from './helpers';

describe('results while a scan is running', () => {
  let t: ReturnType<typeof tempDb>;
  let clock: number;
  beforeEach(() => {
    t = tempDb();
    migrate(t.db);
    clock = Date.parse('2026-12-25T08:00:00.000Z');
    for (let i = 1; i <= 6; i++) {
      insertSource(
        t.db,
        {
          kind: 'greenhouse',
          name: `Board ${i}`,
          access_method: 'api',
          config: { board: `b${i}`, org: `Org ${i}` },
        },
        new Date(clock),
      );
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    t.cleanup();
  });

  /** Six boards with one internship each; every request takes ten seconds. */
  function service(duringScan: () => Promise<void>, jobs = true) {
    const order: string[] = [];
    const http = createHttpClient({
      fetch: async (url) => {
        const board = /boards\/(b\d)\//.exec(url)?.[1];
        if (!board) return new Response('', { status: 404 }); // robots.txt
        clock += 10_000;
        const job = {
          id: Number(board.slice(1)),
          title: 'ML Intern',
          absolute_url: `https://job-boards.greenhouse.io/${board}/jobs/1`,
          content: 'Python',
        };
        return new Response(JSON.stringify({ jobs: jobs ? [job] : [] }));
      },
      now: () => 0,
      sleep: async () => {},
    });
    const scan = createScanService({
      db: t.db,
      http,
      now: () => new Date(clock),
      onProgress: (p) => order.push(p.outcome.name),
      duringScan: async () => {
        order.push('results');
        await duringScan();
      },
      afterScan: () => void order.push('after'),
    });
    return { scan, order };
  }

  it('shows the first ones early, then now and then, never two at once', async () => {
    const { scan, order } = service(async () => {});
    await scan.run('manual');
    expect(order[0]).toBe('Board 1');
    expect(order[1]).toBe('results');
    expect(order.filter((o) => o === 'results')).toHaveLength(2);
    expect(order.at(-1)).toBe('after');
  });

  it('does nothing without new postings', async () => {
    const empty = service(async () => {}, false);
    await empty.scan.run('manual');
    expect(empty.order).not.toContain('results');
  });

  it('a failure does not stop the scan', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = service(() => Promise.reject(new Error('worker gone')));
    const summary = await failing.scan.run('manual');
    expect(summary).toMatchObject({ sourcesOk: 6, sourcesFailed: 0 });
    expect(failing.order.at(-1)).toBe('after');
  });
});
