/**
 * A scope collects things that need undoing (event listeners, timers, anything with a stop
 * function) and undoes them all at once with `dispose()`.
 *
 * Listeners from the backend arrive as a promise of a stop function. If the scope is disposed
 * before the promise resolves, the late stop function runs as soon as it arrives, so nothing
 * keeps listening after its owner has gone.
 */
export interface Scope {
  /** Runs `stop` on dispose, or right away if the scope is already disposed. */
  add(stop: () => void): void;
  /** Same for a listener that arrives later. A rejected promise is ignored: no backend, no listener. */
  keep(stop: Promise<() => void>): void;
  /**
   * Stops everything added so far, newest first. Later calls do nothing. If a stop function
   * throws, the rest still run, then the first error is thrown.
   */
  dispose(): void;
  readonly disposed: boolean;
}

export function createScope(): Scope {
  const stops: Array<() => void> = [];
  let disposed = false;

  // The app writes no logs (scripts/no-logging.test.ts), so a failing stop function is thrown
  // to the caller once the others have run, not logged.
  const run = (stop: () => void) => {
    try {
      stop();
    } catch (e) {
      if (!failed) failed = { error: e };
    }
  };
  let failed: { error: unknown } | undefined;

  const scope: Scope = {
    add(stop) {
      if (disposed) run(stop);
      else stops.push(stop);
    },
    keep(stop) {
      stop.then((fn) => scope.add(fn)).catch(() => {});
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of stops.splice(0).reverse()) run(stop);
      if (failed) throw failed.error;
    },
    get disposed() {
      return disposed;
    },
  };
  return scope;
}
