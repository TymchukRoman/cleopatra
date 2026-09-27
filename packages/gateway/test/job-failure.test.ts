import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { JobBook, PAUSE_AFTER } from '../src/jobs/job-book.js';

/**
 * What happens when an automation fails (ledger #152, #153).
 *
 * A failure was logged by the scheduler's wrapper and that was all. The job
 * could not escalate, fall back, or stop itself after failing every day for a
 * week — so a broken automation went on failing loudly and indefinitely, which
 * is the shape that teaches an owner to ignore its notifications.
 *
 * And every automation was a leaf: shared steps were copied between them and
 * drifted apart, because nothing could run after anything else.
 */

let dir: string;
let store: Store;
let book: JobBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-jobfail-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new JobBook(store, 'UTC');
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const make = (name: string) =>
  book.create({ name, prompt: 'do the thing', expression: '0 7 * * *' });

describe('counting failures', () => {
  it('counts them consecutively', () => {
    make('price-check');
    expect(book.recordFailure('price-check')).toBe(1);
    expect(book.recordFailure('price-check')).toBe(2);
  });

  it('is cleared by any success', () => {
    /**
     * Consecutive, not total. Three bad days a month apart are three unrelated
     * failures, and pausing on the third would be punishing an automation that
     * mostly works.
     */
    make('price-check');
    book.recordFailure('price-check');
    book.recordFailure('price-check');
    book.recordRun('price-check', 'fine');
    expect(book.recordFailure('price-check')).toBe(1);
  });

  it('records the failure where the list can see it', () => {
    make('price-check');
    book.recordFailure('price-check');
    expect(book.get('price-check')?.lastResult).toMatch(/failed/i);
  });

  it('says nothing about a job that does not exist', () => {
    expect(book.recordFailure('never-made')).toBe(0);
  });

  it('starts every new automation with the old behaviour', () => {
    // Reporting and carrying on. A job that paused itself the first time
    // anyone made one would be a worse default than the one it replaced.
    const job = make('price-check');
    expect(job.onFailure).toBe('notify');
    expect(job.thenRun).toBeNull();
    expect(job.failCount).toBe(0);
  });

  it('has a ceiling low enough to act before a week of noise', () => {
    expect(PAUSE_AFTER).toBeLessThanOrEqual(5);
  });
});

describe('what runs after what', () => {
  it('remembers the automation to run next', () => {
    make('fetch');
    make('summarise');
    book.update('fetch', { thenRun: 'summarise' });
    expect(book.get('fetch')?.thenRun).toBe('summarise');
  });

  it('remembers a fallback to run on failure', () => {
    make('primary');
    make('spare-run');
    book.update('primary', { onFailure: 'run:spare-run' });
    expect(book.get('primary')?.onFailure).toBe('run:spare-run');
  });

  it('refuses a fallback that does not exist, rather than at three in the morning', () => {
    make('primary');
    expect(() => book.update('primary', { onFailure: 'run:nowhere' })).toThrow();
  });

  it('refuses an automation that falls back to itself', () => {
    // It would loop for ever the first time it failed.
    make('primary');
    expect(() => book.update('primary', { onFailure: 'run:primary' })).toThrow();
    expect(() => book.update('primary', { thenRun: 'primary' })).toThrow();
  });

  it('survives a restart, or the chain breaks the first time she stops', () => {
    make('fetch');
    make('summarise');
    book.update('fetch', { thenRun: 'summarise', onFailure: 'pause' });
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));

    const after = new JobBook(store, 'UTC').get('fetch');
    expect(after?.thenRun).toBe('summarise');
    expect(after?.onFailure).toBe('pause');
  });
});
