type State = { network?: 'kept' | 'hidden'; dom?: 'kept' | 'hidden' };

export class FeedSessionStats {
  private entries = new Map<string, State>();
  private kept = 0;
  private hidden = 0;
  private filtered = 0;
  constructor(private readonly limit = 12000) {}

  private adjust(state: State, sign: number) {
    if ((state.dom ?? state.network) === 'kept') this.kept += sign;
    else if (state.dom ?? state.network) this.hidden += sign;
    if (state.network === 'hidden') this.filtered += sign;
  }
  record(id: string, stage: keyof State, decision: 'kept' | 'hidden') {
    if (!id) return;
    const existing = this.entries.get(id);
    if (existing?.[stage] === decision && !(stage === 'network' && decision === 'hidden' && existing.dom)) return;
    if (existing) this.adjust(existing, -1);
    const next = { ...existing, [stage]: decision };
    // A fresh network block is authoritative. A later rendered, evaluated card can supersede it.
    if (stage === 'network' && decision === 'hidden') delete next.dom;
    this.entries.delete(id);
    this.entries.set(id, next);
    this.adjust(next, 1);
    if (this.entries.size > this.limit) {
      const first = this.entries.keys().next().value!;
      this.adjust(this.entries.get(first)!, -1);
      this.entries.delete(first);
    }
  }

  resetDomWhenDisabled() {
    for (const state of this.entries.values()) {
      if (state.dom !== 'hidden') continue;
      this.adjust(state, -1);
      state.dom = 'kept';
      this.adjust(state, 1);
    }
  }

  snapshot() {
    return { analyzed: this.kept + this.hidden, kept: this.kept, hidden: this.hidden, preFiltered: this.filtered };
  }
}
