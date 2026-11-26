import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncMutex } from '../src/utils/mutex.js';

describe('AsyncMutex', () => {
  it('serializes overlapping tasks in FIFO order', async () => {
    const mutex = new AsyncMutex();
    const events: string[] = [];

    const p1 = mutex.runExclusive(async () => {
      events.push('start-1');
      await new Promise((r) => setTimeout(r, 25));
      events.push('end-1');
      return 1;
    });

    const p2 = mutex.runExclusive(async () => {
      events.push('start-2');
      events.push('end-2');
      return 2;
    });

    assert.deepEqual(await Promise.all([p1, p2]), [1, 2]);
    assert.deepEqual(events, ['start-1', 'end-1', 'start-2', 'end-2']);
  });

  it('aborts queued task without blocking subsequent tasks', async () => {
    const mutex = new AsyncMutex();
    const controller = new AbortController();
    const events: string[] = [];

    const p1 = mutex.runExclusive(async () => {
      events.push('start-1');
      await new Promise((r) => setTimeout(r, 30));
      events.push('end-1');
    });

    const p2 = mutex.runExclusive(
      async () => {
        events.push('should-not-run');
      },
      controller.signal,
    );

    const p3 = mutex.runExclusive(async () => {
      events.push('start-3');
      events.push('end-3');
      return 'ok';
    });

    const p2Assertion = assert.rejects(p2, { name: 'AbortError' });
    controller.abort();

    await p1;
    await p2Assertion;
    assert.equal(await p3, 'ok');
    assert.deepEqual(events, ['start-1', 'end-1', 'start-3', 'end-3']);
  });
});
