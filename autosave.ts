import type { Entry, Manuscript } from "./contract.ts";

type Recovery = { read(): string; set(value: string): boolean; remove(): void };
export type SaveState = "Saved to Pi" | "Saving…" | "Save failed" | "Conflict";

// A live editor owns a serial queue, independent of the sidebar's live index.
// One request at a time; a newer draft replaces any waiting intermediate edit.
export class Autosave {
  entry: Entry;
  body: string;
  state: SaveState = "Saved to Pi";
  private base: string;
  private cache: Recovery;
  private send: (revision: number, body: string) => Promise<Entry | null>;
  private changed: () => void;
  private running?: Promise<boolean>;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    doc: Manuscript,
    cache: Recovery,
    send: (revision: number, body: string) => Promise<Entry | null>,
    changed: () => void,
  ) {
    this.entry = doc.entry;
    this.base = this.body = doc.body;
    this.cache = cache;
    this.send = send;
    this.changed = changed;
    const record = cache.read();
    if (record) {
      try {
        const { revision, body } = JSON.parse(record);
        if (typeof body === "string" && body !== doc.body && JSON.parse(body)?.name) {
          this.body = body;
          this.state = revision === doc.entry.revision ? "Save failed" : "Conflict";
        } else if (body === doc.body) cache.remove();
      } catch {
        /* A bad local recovery record never replaces server data. */
      }
    }
  }
  read = () => this.body;
  set = (value: string) => {
    if (this.body === value) return true;
    this.body = value;
    const cached = this.remember();
    if (this.state !== "Conflict") {
      this.state = "Saving…";
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.flush(), 300);
    }
    this.changed();
    return cached;
  };
  private remember() {
    return this.cache.set(JSON.stringify({ revision: this.entry.revision, body: this.body }));
  }
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.state === "Conflict") return Promise.resolve(false);
    if (this.running) return this.running;
    if (this.state === "Saved to Pi" && this.base === this.body) return Promise.resolve(true);
    this.running = this.push().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }
  private async push() {
    try {
      while (this.base !== this.body) {
        const body = this.body;
        const updated = await this.send(this.entry.revision, body);
        if (!updated) {
          this.state = "Conflict";
          return false;
        }
        this.entry = updated;
        this.base = body;
        if (this.body !== body) this.remember();
      }
      this.cache.remove();
      this.state = "Saved to Pi";
      return true;
    } catch {
      this.state = "Save failed";
      return false;
    } finally {
      this.changed();
    }
  }
  discard() {
    clearTimeout(this.timer);
    this.cache.remove();
  }
}
