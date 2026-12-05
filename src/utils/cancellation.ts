export class RequestGate {
  private generation = 0;
  private controller?: AbortController;
  cancel(): void {
    this.generation++;
    this.controller?.abort();
    this.controller = undefined;
  }
  start(): { signal: AbortSignal; isCurrent: () => boolean } {
    this.cancel();
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    return {
      signal: controller.signal,
      isCurrent: () =>
        this.generation === generation && !controller.signal.aborted,
    };
  }
}
export class Debouncer {
  private timer?: ReturnType<typeof setTimeout>;
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
  schedule(fn: () => void, delay: number): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      fn();
    }, delay);
  }
}
