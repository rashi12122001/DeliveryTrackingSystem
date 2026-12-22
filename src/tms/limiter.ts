/** Raised when waiting any longer would break the caller's deadline. */
export class OutOfTime extends Error { constructor() { super('out of time'); this.name = 'OutOfTime'; } }

type Lane = 'customer' | 'background';
interface Waiter { lane: Lane; go: () => void; fail: (e: Error) => void; deadline: number }

/**
 * Sliding window over the last 60 seconds: at most `limit` requests start in any window.
 * The default is 28, not the documented 30, because the TMS clock and ours do not agree exactly.
 * A customer waiting for an answer goes ahead of polling, and polling may never use the last third of the budget.
 */
export class Limiter {
  #sent: number[] = [];
  #queue: Waiter[] = [];
  #blockedUntil = 0;
  #timer: NodeJS.Timeout | undefined;
  readonly limit: number; readonly windowMs: number; readonly #now: () => number;
  constructor(limit = 28, windowMs = 60_000, now: () => number = Date.now) { this.limit = limit; this.windowMs = windowMs; this.#now = now; }

  take(lane: Lane, deadline: number): Promise<void> {
    return new Promise((go, fail) => {
      const w: Waiter = { lane, go, fail, deadline };
      if (lane === 'customer') { const i = this.#queue.findIndex((q) => q.lane === 'background'); this.#queue.splice(i < 0 ? this.#queue.length : i, 0, w); } else this.#queue.push(w);
      this.#pump();
    });
  }
  /** The server said 429: nobody sends until it says so. */
  pause(ms: number) { this.#blockedUntil = Math.max(this.#blockedUntil, this.#now() + ms); }

  #pump() {
    clearTimeout(this.#timer); this.#timer = undefined;
    const now = this.#now();
    this.#sent = this.#sent.filter((t) => t > now - this.windowMs);
    this.#queue = this.#queue.filter((w) => {
      if (this.#readyAt(w.lane, now) <= w.deadline) return true;
      w.fail(new OutOfTime()); return false;
    });
    while (this.#queue.length && this.#readyAt(this.#queue[0]!.lane, now) <= now) { this.#sent.push(now); this.#queue.shift()!.go(); }
    if (this.#queue.length) this.#timer = setTimeout(() => this.#pump(), Math.max(5, this.#readyAt(this.#queue[0]!.lane, now) - now));
  }
  #readyAt(lane: Lane, now: number): number {
    const cap = lane === 'customer' ? this.limit : Math.max(1, Math.floor((this.limit * 2) / 3));
    const free = this.#sent.length < cap ? now : this.#sent[this.#sent.length - cap]! + this.windowMs + 1;
    return Math.max(free, this.#blockedUntil);
  }
}
