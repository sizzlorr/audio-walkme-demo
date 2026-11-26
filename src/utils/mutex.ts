/**
 * Per-session FIFO async mutex supporting cancellation via AbortSignal while
 * waiting in queue without prematurely releasing the predecessor's lock.
 */
export class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw new DOMException('Aborted before acquiring mutex', 'AbortError');
    }

    const previous = this.tail;
    let release!: () => void;
    const currentDone = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tail = Promise.all([previous, currentDone]).then(() => undefined);

    try {
      await waitForTurn(previous, signal);
      if (signal?.aborted) {
        throw new DOMException('Aborted while waiting for mutex', 'AbortError');
      }
      return await fn();
    } finally {
      release();
    }
  }
}

function waitForTurn(previous: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return previous;
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DOMException('Aborted while waiting for mutex', 'AbortError'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener('abort', onAbort, { once: true });

    previous.then(
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
}
