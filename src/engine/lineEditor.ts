export type LineEditorEvent =
  | { readonly type: 'submit'; readonly line: string }
  | { readonly type: 'complete'; readonly buffer: string }
  | { readonly type: 'space-complete'; readonly buffer: string }
  | { readonly type: 'help'; readonly buffer: string }
  | { readonly type: 'interrupt' }
  | { readonly type: 'eof' }
  | { readonly type: 'clear' };

export interface LineEditorFeedOptions {
  readonly secretMode?: boolean;
  readonly spaceComplete?: boolean;
}

export class LineEditor {
  private buffer = '';
  private cursor = 0;
  private readonly history: string[] = [];
  private historyIndex = -1;
  private draft = '';

  getBuffer(): string {
    return this.buffer;
  }

  getCursor(): number {
    return this.cursor;
  }

  getHistory(): readonly string[] {
    return this.history;
  }

  setBuffer(next: string, cursor = next.length): void {
    this.buffer = next;
    this.cursor = Math.max(0, Math.min(cursor, next.length));
  }

  clearBuffer(): void {
    this.buffer = '';
    this.cursor = 0;
    this.historyIndex = -1;
  }

  feed(data: string, options: LineEditorFeedOptions = {}): LineEditorEvent[] {
    const secretMode = options.secretMode === true;
    const spaceComplete = options.spaceComplete === true && !secretMode;
    const events: LineEditorEvent[] = [];
    let i = 0;

    while (i < data.length) {
      // ANSI escape sequences
      if (data[i] === '\x1b' && data[i + 1] === '[') {
        const seq3 = data.slice(i, i + 3);
        const seq4 = data.slice(i, i + 4);
        if (seq4 === '\x1b[3~') {
          this.deleteForward();
          i += 4;
          continue;
        }
        if (seq3 === '\x1b[A') {
          if (!secretMode) this.historyPrev();
          i += 3;
          continue;
        }
        if (seq3 === '\x1b[B') {
          if (!secretMode) this.historyNext();
          i += 3;
          continue;
        }
        if (seq3 === '\x1b[C') {
          if (this.cursor < this.buffer.length) this.cursor += 1;
          i += 3;
          continue;
        }
        if (seq3 === '\x1b[D') {
          if (this.cursor > 0) this.cursor -= 1;
          i += 3;
          continue;
        }
        if (seq3 === '\x1b[H') {
          this.cursor = 0;
          i += 3;
          continue;
        }
        if (seq3 === '\x1b[F') {
          this.cursor = this.buffer.length;
          i += 3;
          continue;
        }
        i += 2;
        continue;
      }

      const ch = data[i]!;
      i += 1;

      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && data[i] === '\n') {
          i += 1;
        }
        const submitted = this.buffer;
        if (
          !secretMode &&
          submitted.trim().length > 0 &&
          this.history[this.history.length - 1] !== submitted
        ) {
          this.history.push(submitted);
        }
        this.clearBuffer();
        events.push({ type: 'submit', line: submitted });
        continue;
      }

      if (ch === '\x03') {
        this.clearBuffer();
        events.push({ type: 'interrupt' });
        continue;
      }

      if (ch === '\x04') {
        if (this.buffer.length === 0) {
          events.push({ type: 'eof' });
        } else {
          this.deleteForward();
        }
        continue;
      }

      if (ch === '\x0c') {
        events.push({ type: 'clear' });
        continue;
      }

      if (ch === '\x15') {
        this.buffer = this.buffer.slice(this.cursor);
        this.cursor = 0;
        continue;
      }

      if (ch === '\x0b') {
        this.buffer = this.buffer.slice(0, this.cursor);
        continue;
      }

      if (ch === '\x17') {
        this.deletePreviousWord();
        continue;
      }

      if (ch === '\x12') {
        if (!secretMode) this.reverseHistorySearch();
        continue;
      }

      if (ch === '\x01') {
        this.cursor = 0;
        continue;
      }

      if (ch === '\x05') {
        this.cursor = this.buffer.length;
        continue;
      }

      if (ch === '\x7f' || ch === '\b') {
        if (this.cursor > 0) {
          this.buffer = this.buffer.slice(0, this.cursor - 1) + this.buffer.slice(this.cursor);
          this.cursor -= 1;
        }
        continue;
      }

      if (ch === '\t') {
        if (!secretMode) {
          events.push({ type: 'complete', buffer: this.buffer });
        }
        continue;
      }

      if (ch === '?' && !secretMode && !this.isInsideQuotes()) {
        events.push({ type: 'help', buffer: this.buffer });
        continue;
      }

      if (
        ch === ' ' &&
        spaceComplete &&
        this.cursor === this.buffer.length &&
        this.buffer.length > 0 &&
        !this.buffer.endsWith(' ') &&
        !this.isInsideQuotes()
      ) {
        events.push({ type: 'space-complete', buffer: this.buffer });
        continue;
      }

      if (ch >= ' ' && ch <= '~') {
        this.buffer = this.buffer.slice(0, this.cursor) + ch + this.buffer.slice(this.cursor);
        this.cursor += 1;
      }
    }

    return events;
  }

  private deleteForward(): void {
    if (this.cursor < this.buffer.length) {
      this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(this.cursor + 1);
    }
  }

  private deletePreviousWord(): void {
    let idx = this.cursor;
    while (idx > 0 && this.buffer[idx - 1] === ' ') {
      idx -= 1;
    }
    while (idx > 0 && this.buffer[idx - 1] !== ' ') {
      idx -= 1;
    }
    this.buffer = this.buffer.slice(0, idx) + this.buffer.slice(this.cursor);
    this.cursor = idx;
  }

  private reverseHistorySearch(): void {
    const query = this.buffer.trim();
    if (this.history.length === 0) return;
    const startIdx = this.historyIndex === -1 ? this.history.length - 1 : this.historyIndex - 1;
    for (let idx = startIdx; idx >= 0; idx -= 1) {
      const entry = this.history[idx]!;
      if (query.length === 0 || entry.includes(query)) {
        this.historyIndex = idx;
        this.buffer = entry;
        this.cursor = entry.length;
        return;
      }
    }
  }

  private historyPrev(): void {
    if (this.history.length === 0) return;
    if (this.historyIndex === -1) {
      this.draft = this.buffer;
      this.historyIndex = this.history.length - 1;
    } else if (this.historyIndex > 0) {
      this.historyIndex -= 1;
    }
    this.buffer = this.history[this.historyIndex] ?? '';
    this.cursor = this.buffer.length;
  }

  private historyNext(): void {
    if (this.historyIndex === -1) return;
    if (this.historyIndex < this.history.length - 1) {
      this.historyIndex += 1;
      this.buffer = this.history[this.historyIndex] ?? '';
    } else {
      this.historyIndex = -1;
      this.buffer = this.draft;
    }
    this.cursor = this.buffer.length;
  }

  private isInsideQuotes(): boolean {
    let inQuotes = false;
    for (let idx = 0; idx < this.cursor; idx += 1) {
      if (this.buffer[idx] === '"') {
        inQuotes = !inQuotes;
      }
    }
    return inQuotes;
  }
}
