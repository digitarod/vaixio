/** AIの失敗が続いた時に、しばらく自動応答を止める（specs/line-ai-answer.md §9）。再起動すると忘れてよい。 */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 3;

interface State {
  failures: number;
  since: number;
  closedUntil: number;
  alerted: boolean;
}

export class FailureGate {
  private readonly shops = new Map<string, State>();

  isClosed(customerId: string, now: Date): boolean {
    return (this.shops.get(customerId)?.closedUntil ?? 0) > now.getTime();
  }

  /** 止めることになり、まだ知らせていなければ true。 */
  failed(customerId: string, now: Date): boolean {
    const at = now.getTime();
    const current = this.shops.get(customerId);
    const fresh = !current || (!current.alerted && at - current.since > WINDOW_MS);
    const state: State = fresh ? { failures: 0, since: at, closedUntil: 0, alerted: false } : current;
    state.failures += 1;
    this.shops.set(customerId, state);
    if (state.failures < MAX_FAILURES) return false;
    state.closedUntil = at + WINDOW_MS;
    if (state.alerted) return false;
    state.alerted = true;
    return true;
  }

  succeeded(customerId: string): void {
    this.shops.delete(customerId);
  }
}
