/** Own each parsed candidate until it is prepared and atomically installed.
 * A stale or failed candidate is disposed exactly once; the active model is
 * never relinquished by a failed preparation (including camera fitting).
 */
export class ModelSlot {
  #current = null;
  constructor(dispose) { this.dispose = dispose; }
  get current() { return this.#current; }
  async load({ parse, prepare, isCurrent, activate }) {
    let pending = null;
    try {
      pending = await parse();
      if (!isCurrent()) return null;
      const prepared = await prepare(pending);
      if (!isCurrent()) return null;
      // activate must only attach/assign the prepared state. It must not
      // dispose the old model. All validation belongs in prepare.
      activate(prepared, pending);
      const previous = this.#current;
      this.#current = pending;
      pending = null; // ownership transferred before disposing the old model
      if (previous) this.dispose(previous);
      return prepared;
    } finally {
      if (pending) this.dispose(pending);
    }
  }
  clear() {
    const previous = this.#current;
    this.#current = null;
    if (previous) this.dispose(previous);
  }
}

/** Frame statistics use elapsed wall time, never animation-clamped time. */
export class FrameMeter {
  #elapsed = 0;
  #frames = 0;
  sample(wallSeconds) {
    if (!Number.isFinite(wallSeconds) || wallSeconds <= 0) return null;
    this.#elapsed += wallSeconds;
    this.#frames++;
    if (this.#elapsed < .8) return null;
    const result = { fps: this.#frames / this.#elapsed, frames: this.#frames, elapsedSeconds: this.#elapsed };
    this.#elapsed = this.#frames = 0;
    return result;
  }
}
