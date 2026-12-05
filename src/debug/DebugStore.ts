export type DebugSink = (
  stage: string,
  data: unknown,
  requestId?: string,
) => void;
export interface DebugEntry {
  time: string;
  elapsedMs: number;
  requestId: string;
  stage: string;
  data: string;
}
let sequence = 0;
export function traceId(): string {
  return `${Date.now().toString(36)}-${++sequence}`;
}

/** Opt-in, bounded, session-only diagnostics. Nothing is persisted or logged. */
export class DebugStore {
  enabled = false;
  entries: DebugEntry[] = [];
  private started = Date.now();
  private size = 0;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
    else this.changed();
  }
  clear(): void {
    this.entries = [];
    this.size = 0;
    this.started = Date.now();
    this.changed();
  }
  record(
    stage: string,
    data: unknown,
    requestId = "editor",
    secrets: string[] = [],
  ): void {
    if (!this.enabled) return;
    const scrub = (value: unknown, depth = 0): unknown => {
      if (depth > 12) return "[depth limit]";
      if (typeof value === "string") {
        let result = value;
        for (const secret of secrets.filter(Boolean))
          result = result.split(secret).join("[REDACTED]");
        return result;
      }
      if (Array.isArray(value))
        return value.map((item) => scrub(item, depth + 1));
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            /authorization|api[-_]?key|cookie|token|secret/i.test(key) &&
            !/tokens|token_details/i.test(key)
              ? "[REDACTED]"
              : scrub(item, depth + 1),
          ]),
        );
      return value;
    };
    let serialized: string;
    try {
      serialized = JSON.stringify(scrub(data), null, 2) ?? "";
    } catch {
      serialized = "[unserializable]";
    }
    if (serialized.length > 16000)
      serialized = serialized.slice(0, 16000) + "\n[truncated]";
    const entry = {
      time: new Date().toISOString(),
      elapsedMs: Date.now() - this.started,
      requestId,
      stage,
      data: serialized,
    };
    this.entries.push(entry);
    this.size += serialized.length;
    while (this.entries.length > 150 || this.size > 128000)
      this.size -= this.entries.shift()!.data.length;
    this.changed();
  }
  exportEntries(requestId?: string): string {
    return JSON.stringify(
      this.entries
        .filter((entry) => !requestId || entry.requestId === requestId)
        .map((entry) => {
          let data: unknown = entry.data;
          try {
            data = JSON.parse(entry.data);
          } catch {
            /* Truncated payloads remain selectable text. */
          }
          return { ...entry, data };
        }),
      null,
      2,
    );
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed(): void {
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined;
        for (const listener of this.listeners) listener();
      }, 100);
  }
  dispose(): void {
    this.enabled = false;
    if (this.timer) clearTimeout(this.timer);
    this.listeners.clear();
    this.entries = [];
    this.size = 0;
  }
}
