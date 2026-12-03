export type LookupPriority = 'viewport' | 'batch' | 'stale';

export interface LookupRequestItem {
  handle: string;
  accountId?: string;
  priority: LookupPriority;
  hits?: number;
  tabId: number;
  generation: number;
  sessionEpoch?: string;
}

export interface LookupExecuteResult {
  ok: boolean;
  status: number;
  retryAt?: number;
  about?: {
    accountId: string;
    handle: string;
    accountBasedIn: string | null;
    locationAccurate: boolean | null;
  } | null;
  unavailable?: boolean;
  error?: string;
  /** True if satisfied from cache/DB without making a network request. */
  fromCache?: boolean;
  /** True if extension was disabled before the request executed. */
  cancelled?: boolean;
}

export interface LookupOutcome {
  handle: string;
  accountId?: string;
  outcome: 'resolved' | 'unavailable' | 'temp_failure' | 'rate_limited';
  about?: LookupExecuteResult['about'];
  retryAt?: number;
  latencyMs: number;
  observedAt?: number;
  consecutiveFailures?: number;
}

export interface SchedulerOptions {
  maxQueueSize?: number;
  maxConcurrency?: number;
  minIntervalMs?: number;
  baseRetryMs?: number;
  maxRetryBackoffMs?: number;
  maxTransientRetries?: number;
  rateLimitFallbackMs?: number;
  rollingShortWindowMs?: number;
  rollingShortLimit?: number;
  rollingLongWindowMs?: number;
  rollingLongLimit?: number;
  initialHistory?: number[];
  initialDegradeLevel?: number;
  now?: () => number;
  random?: () => number;
  execute: (handle: string, preferredTabIds: number[]) => Promise<LookupExecuteResult>;
  onOutcome: (outcome: LookupOutcome) => void | Promise<void>;
  onRateLimit?: (backoffUntil: number, status: number) => void;
  onDispatch?: (history: number[], external: boolean, degradeLevel: number) => void;
}

interface QueueEntry {
  handle: string;
  accountId?: string;
  priority: number; // 2 = viewport, 1 = batch
  hits: number; // repeated mentions across posts/scrolls/tabs
  enqueuedAt: number;
  readyAt: number;
  transientAttempts: number;
  tabs: Map<number, { generation: number; sessionEpoch?: string }>;
}

const VALID_HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const NATIVE_OUTSTANDING_TIMEOUT_MS = 30_000;
const STALE_QUEUE_ENTRY_MS = 10 * 60_000;

export class GeoLookupScheduler {
  private readonly maxQueueSize: number;
  private readonly maxConcurrency: number;
  private readonly minIntervalMs: number;
  private readonly baseRetryMs: number;
  private readonly maxRetryBackoffMs: number;
  private readonly maxTransientRetries: number;
  private readonly rateLimitFallbackMs: number;
  private readonly rollingShortWindowMs: number;
  private readonly rollingShortLimit: number;
  private readonly rollingLongWindowMs: number;
  private readonly rollingLongLimit: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly execute: SchedulerOptions['execute'];
  private readonly onOutcome: SchedulerOptions['onOutcome'];
  private readonly onRateLimit?: SchedulerOptions['onRateLimit'];
  private readonly onDispatch?: SchedulerOptions['onDispatch'];

  private readonly queue = new Map<string, QueueEntry>();
  private readonly inFlight = new Map<string, QueueEntry>();
  private readonly tabGenerations = new Map<number, number>();
  private readonly tabSessions = new Map<number, string>();
  private readonly activeNativeRequests = new Map<string, number>();
  private dispatchHistory: number[] = [];
  private concurrencyLimit = 1;
  private cleanStreak = 0;
  private degradeLevel = 0;
  private cleanSinceDegrade = 0;
  private nextDispatchAt = 0;
  private globalBackoffUntil = 0;
  private nativePauseUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  // Diagnostics counters
  private totalCompleted = 0;
  private totalRateLimits = 0;
  private totalFailures = 0;
  private totalDispatchedExtension = 0;
  private totalNativePreemptions = 0;

  constructor(options: SchedulerOptions) {
    this.maxQueueSize = options.maxQueueSize ?? 160;
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 1);
    this.minIntervalMs = options.minIntervalMs ?? 2400;
    this.baseRetryMs = options.baseRetryMs ?? 1500;
    this.maxRetryBackoffMs = options.maxRetryBackoffMs ?? 30_000;
    this.maxTransientRetries = options.maxTransientRetries ?? 2;
    this.rateLimitFallbackMs = options.rateLimitFallbackMs ?? 10 * 60_000;
    this.rollingShortWindowMs = options.rollingShortWindowMs ?? 60_000;
    this.rollingShortLimit = options.rollingShortLimit ?? 10;
    this.rollingLongWindowMs = options.rollingLongWindowMs ?? 15 * 60_000;
    this.rollingLongLimit = options.rollingLongLimit ?? 45;
    this.degradeLevel = Math.max(0, Math.min(2, Math.floor(options.initialDegradeLevel ?? 0)));
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.execute = options.execute;
    this.onOutcome = options.onOutcome;
    this.onRateLimit = options.onRateLimit;
    this.onDispatch = options.onDispatch;
    if (options.initialHistory?.length) {
      this.hydrateDispatchHistory(options.initialHistory);
    }
  }

  get backoffUntil(): number {
    return this.globalBackoffUntil;
  }

  private effectiveShortLimit(): number {
    if (this.rollingShortLimit <= 0 || !Number.isFinite(this.rollingShortLimit)) return this.rollingShortLimit;
    if (this.degradeLevel >= 2) return Math.max(1, Math.floor(this.rollingShortLimit * 0.3));
    if (this.degradeLevel === 1) return Math.max(1, Math.floor(this.rollingShortLimit * 0.6));
    return this.rollingShortLimit;
  }

  private effectiveLongLimit(): number {
    if (this.rollingLongLimit <= 0 || !Number.isFinite(this.rollingLongLimit)) return this.rollingLongLimit;
    if (this.degradeLevel >= 2) return Math.max(2, Math.floor(this.rollingLongLimit * 0.35));
    if (this.degradeLevel === 1) return Math.max(2, Math.floor(this.rollingLongLimit * 0.6));
    return this.rollingLongLimit;
  }

  private effectiveMinIntervalMs(): number {
    if (this.minIntervalMs <= 0) return 0;
    if (this.degradeLevel >= 2) return Math.round(this.minIntervalMs * 2.2);
    if (this.degradeLevel === 1) return Math.round(this.minIntervalMs * 1.5);
    return this.minIntervalMs;
  }

  hydrateDispatchHistory(history: number[]): void {
    const t = this.now();
    const cutoff = t - this.rollingLongWindowMs;
    const merged = new Set<number>(this.dispatchHistory);
    for (const ts of history) {
      if (Number.isFinite(ts) && ts > cutoff && ts <= t + 5_000) merged.add(ts);
    }
    this.dispatchHistory = Array.from(merged).sort((a, b) => a - b);
  }

  hydrateBudgetState(state: { history?: number[]; degradeLevel?: number }): void {
    if (state.history?.length) {
      this.hydrateDispatchHistory(state.history);
    }
    if (typeof state.degradeLevel === 'number' && Number.isFinite(state.degradeLevel)) {
      this.degradeLevel = Math.max(this.degradeLevel, Math.min(2, Math.floor(state.degradeLevel)));
    }
  }

  getBudgetState(): { history: number[]; degradeLevel: number } {
    this.pruneHistory(this.now());
    return {
      history: [...this.dispatchHistory],
      degradeLevel: this.degradeLevel,
    };
  }

  private noteRateLimitDegrade(): void {
    this.degradeLevel = Math.min(2, this.degradeLevel + 1);
    this.cleanSinceDegrade = 0;
  }

  private pruneHistory(t: number): void {
    const cutoff = t - this.rollingLongWindowMs;
    if (!this.dispatchHistory.length) return;
    let firstValid = 0;
    while (firstValid < this.dispatchHistory.length && this.dispatchHistory[firstValid]! <= cutoff) {
      firstValid++;
    }
    if (firstValid > 0) this.dispatchHistory = this.dispatchHistory.slice(firstValid);
  }

  private budgetReadyAt(t: number): number {
    this.pruneHistory(t);
    let readyAt = 0;
    const longLimit = this.effectiveLongLimit();
    const shortLimit = this.effectiveShortLimit();
    if (Number.isFinite(longLimit) && longLimit > 0 && this.dispatchHistory.length >= longLimit) {
      const oldestBlocking = this.dispatchHistory[this.dispatchHistory.length - longLimit];
      if (oldestBlocking) readyAt = Math.max(readyAt, oldestBlocking + this.rollingLongWindowMs);
    }
    if (Number.isFinite(shortLimit) && shortLimit > 0 && this.dispatchHistory.length >= shortLimit) {
      const shortCutoff = t - this.rollingShortWindowMs;
      let shortCount = 0;
      let oldestShort = 0;
      for (let i = this.dispatchHistory.length - 1; i >= 0; i--) {
        const ts = this.dispatchHistory[i]!;
        if (ts <= shortCutoff) break;
        shortCount++;
        oldestShort = ts;
        if (shortCount >= shortLimit) {
          readyAt = Math.max(readyAt, oldestShort + this.rollingShortWindowMs);
          break;
        }
      }
    }
    return readyAt;
  }

  private recordDispatchTimestamp(t: number, external: boolean): void {
    this.pruneHistory(t);
    this.dispatchHistory.push(t);
    if (!external) this.totalDispatchedExtension++;
    this.onDispatch?.([...this.dispatchHistory], external, this.degradeLevel);
  }

  private nativeWaitUntil(t: number): number {
    let maxExp = 0;
    for (const [reqId, exp] of this.activeNativeRequests) {
      if (exp <= t) {
        this.activeNativeRequests.delete(reqId);
      } else if (exp > maxExp) {
        maxExp = exp;
      }
    }
    return maxExp;
  }

  beginNativeRequest(requestId: string, cooldownPauseMs = 12_000, timeoutMs = NATIVE_OUTSTANDING_TIMEOUT_MS): number {
    const t = this.now();
    this.totalNativePreemptions++;
    this.activeNativeRequests.set(requestId, t + Math.max(1000, timeoutMs));
    this.nativePauseUntil = Math.max(this.nativePauseUntil, t + cooldownPauseMs);
    this.recordDispatchTimestamp(t, true);
    this.schedulePump();
    return Math.max(this.nativePauseUntil, t + timeoutMs);
  }

  endNativeRequest(requestId: string, postCooldownMs = 8_000): number {
    const t = this.now();
    this.activeNativeRequests.delete(requestId);
    this.nativePauseUntil = Math.max(this.nativePauseUntil, t + postCooldownMs);
    this.schedulePump();
    return Math.max(this.nativePauseUntil, this.nativeWaitUntil(t));
  }

  pauseForNative(durationMs = 12_000): number {
    const t = this.now();
    this.totalNativePreemptions++;
    this.nativePauseUntil = Math.max(this.nativePauseUntil, t + durationMs);
    this.recordDispatchTimestamp(t, true);
    this.schedulePump();
    return this.nativePauseUntil;
  }

  setExternalBackoff(until: number, degrade = false): void {
    let changed = false;
    if (degrade) {
      const prev = this.degradeLevel;
      this.noteRateLimitDegrade();
      changed = this.degradeLevel !== prev;
    }
    if (until > this.globalBackoffUntil) {
      this.globalBackoffUntil = until;
      this.concurrencyLimit = 1;
      this.cleanStreak = 0;
      changed = true;
    }
    if (changed) {
      this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
      this.schedulePump();
    }
  }

  stats() {
    const t = this.now();
    this.pruneHistory(t);
    const activeNativeUntil = this.nativeWaitUntil(t);
    const shortCutoff = t - this.rollingShortWindowMs;
    const shortUsed = this.dispatchHistory.filter((ts) => ts > shortCutoff).length;
    const budgetReady = this.budgetReadyAt(t);
    const nativeUntil = Math.max(this.nativePauseUntil, activeNativeUntil);
    const pausedUntil = Math.max(this.globalBackoffUntil, nativeUntil, budgetReady);
    return {
      queued: this.queue.size,
      inFlight: this.inFlight.size,
      concurrencyLimit: this.concurrencyLimit,
      backoffUntil: this.globalBackoffUntil,
      nativePauseUntil: nativeUntil,
      activeNativeCount: this.activeNativeRequests.size,
      degradeLevel: this.degradeLevel,
      minIntervalMs: this.effectiveMinIntervalMs(),
      budgetReadyAt: budgetReady,
      pausedUntil,
      rateLimited: t < this.globalBackoffUntil,
      budgetPaused: budgetReady > t && t >= this.globalBackoffUntil,
      nativePaused: t < nativeUntil,
      shortWindowUsed: shortUsed,
      shortWindowLimit: this.effectiveShortLimit(),
      longWindowUsed: this.dispatchHistory.length,
      longWindowLimit: this.effectiveLongLimit(),
      totalCompleted: this.totalCompleted,
      totalDispatchedExtension: this.totalDispatchedExtension,
      totalNativePreemptions: this.totalNativePreemptions,
      totalRateLimits: this.totalRateLimits,
      totalFailures: this.totalFailures,
    };
  }

  resetTab(tabId: number): void {
    this.tabGenerations.delete(tabId);
    this.tabSessions.delete(tabId);
    this.removeTabEntries(tabId);
  }

  private removeTabEntries(tabId: number, upToGeneration?: number, sessionEpoch?: string): void {
    for (const [handle, entry] of this.queue) {
      const meta = entry.tabs.get(tabId);
      if (!meta) continue;
      if (sessionEpoch && meta.sessionEpoch && meta.sessionEpoch !== sessionEpoch) continue;
      if (upToGeneration === undefined || meta.generation <= upToGeneration) {
        entry.tabs.delete(tabId);
        if (entry.tabs.size === 0) {
          this.queue.delete(handle);
        }
      }
    }
    for (const entry of this.inFlight.values()) {
      const meta = entry.tabs.get(tabId);
      if (!meta) continue;
      if (sessionEpoch && meta.sessionEpoch && meta.sessionEpoch !== sessionEpoch) continue;
      if (upToGeneration === undefined || meta.generation <= upToGeneration) {
        entry.tabs.delete(tabId);
      }
    }
  }

  enqueue(items: LookupRequestItem[]): number {
    if (this.disposed || !items.length) return 0;
    const t = this.now();
    let added = 0;

    for (const raw of items) {
      const handle = raw.handle.trim().replace(/^@/, '').toLowerCase();
      if (!VALID_HANDLE_RE.test(handle) || handle === 'unknown') continue;

      if (raw.sessionEpoch) {
        const activeSession = this.tabSessions.get(raw.tabId);
        if (activeSession !== raw.sessionEpoch) {
          this.resetTab(raw.tabId);
          this.tabSessions.set(raw.tabId, raw.sessionEpoch);
        }
      }

      const prevTabGen = this.tabGenerations.get(raw.tabId) ?? 0;
      if (raw.generation < prevTabGen) continue;
      if (raw.generation > prevTabGen) {
        this.tabGenerations.set(raw.tabId, raw.generation);
      }
      const prio = raw.priority === 'viewport' ? 2 : raw.priority === 'stale' ? 0 : 1;
      const tabEpoch = raw.sessionEpoch ?? this.tabSessions.get(raw.tabId);

      const active = this.inFlight.get(handle);
      const itemHits = Math.max(1, Math.min(25, Math.floor(raw.hits ?? 1)));
      if (active) {
        const prevMeta = active.tabs.get(raw.tabId);
        active.tabs.set(raw.tabId, {
          generation: Math.max(prevMeta?.generation ?? 0, raw.generation),
          sessionEpoch: tabEpoch ?? prevMeta?.sessionEpoch,
        });
        active.hits = Math.min(100, active.hits + itemHits);
        if (prio > active.priority) active.priority = prio;
        continue;
      }

      const existing = this.queue.get(handle);
      if (existing) {
        const prevMeta = existing.tabs.get(raw.tabId);
        existing.tabs.set(raw.tabId, {
          generation: Math.max(prevMeta?.generation ?? 0, raw.generation),
          sessionEpoch: tabEpoch ?? prevMeta?.sessionEpoch,
        });
        existing.hits = Math.min(100, existing.hits + itemHits);
        if (prio > existing.priority) existing.priority = prio;
        if (!existing.accountId && raw.accountId) existing.accountId = raw.accountId;
        continue;
      }

      this.queue.set(handle, {
        handle,
        accountId: raw.accountId,
        priority: prio,
        hits: itemHits,
        enqueuedAt: t,
        readyAt: t,
        transientAttempts: 0,
        tabs: new Map([[raw.tabId, { generation: raw.generation, sessionEpoch: tabEpoch }]]),
      });
      added++;
    }

    this.evictOverflow();
    if (this.queue.size) this.schedulePump();
    return added;
  }

  cancelTab(tabId: number, upToGeneration?: number, sessionEpoch?: string): void {
    const activeSession = this.tabSessions.get(tabId);
    if (sessionEpoch && activeSession && activeSession !== sessionEpoch) {
      // Delayed unload/navigation event from an older session: never touch the new session.
      this.removeTabEntries(tabId, upToGeneration, sessionEpoch);
      return;
    }

    const activeGen = this.tabGenerations.get(tabId);
    if (upToGeneration === undefined || (activeGen !== undefined && upToGeneration >= activeGen)) {
      this.tabGenerations.delete(tabId);
      if (upToGeneration === undefined) this.tabSessions.delete(tabId);
    }
    this.removeTabEntries(tabId, upToGeneration, sessionEpoch);
  }

  clear(): void {
    this.queue.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
    this.inFlight.clear();
    this.activeNativeRequests.clear();
    this.tabGenerations.clear();
    this.tabSessions.clear();
  }

  private staleHeadroomAt(t: number): number {
    if (this.degradeLevel > 0) return Infinity;
    this.pruneHistory(t);
    const shortCap = Math.max(1, Math.floor(this.effectiveShortLimit() * 0.5));
    const longCap = Math.max(1, Math.floor(this.effectiveLongLimit() * 0.7));
    let waitUntil = 0;

    if (Number.isFinite(longCap) && this.dispatchHistory.length >= longCap) {
      const idx = this.dispatchHistory.length - longCap;
      const oldest = this.dispatchHistory[idx];
      if (oldest) waitUntil = Math.max(waitUntil, oldest + this.rollingLongWindowMs + 1);
    }

    if (Number.isFinite(shortCap)) {
      const shortCutoff = t - this.rollingShortWindowMs;
      let shortCount = 0;
      let oldestBlocking = 0;
      for (let i = this.dispatchHistory.length - 1; i >= 0; i--) {
        const ts = this.dispatchHistory[i]!;
        if (ts <= shortCutoff) break;
        shortCount++;
        oldestBlocking = ts;
        if (shortCount >= shortCap) {
          waitUntil = Math.max(waitUntil, oldestBlocking + this.rollingShortWindowMs + 1);
          break;
        }
      }
    }
    return waitUntil;
  }

  private effectiveScore(entry: QueueEntry, now: number): number {
    if (entry.priority === 0) {
      // Stale blocked revalidation stays strictly lower priority than fresh viewport/batch unknowns
      return -100 + Math.min(20, Math.max(0, entry.hits - 1) * 5);
    }
    const base = entry.priority >= 2 ? 100 : 0;
    const freqBoost = Math.min(45, Math.max(0, entry.hits - 1) * 15);
    const waitMs = Math.max(0, now - entry.enqueuedAt);
    // Anti-starvation: after ~2 min batch entries overtake fresh single batch entries; after ~5.5 min they won't starve permanently behind continuous viewport churn.
    const agingBoost = Math.min(110, (waitMs / 15_000) * 5);
    return base + freqBoost + agingBoost;
  }

  private evictOverflow(): void {
    while (this.queue.size > this.maxQueueSize) {
      let victimKey: string | null = null;
      let victimPrio = Infinity;
      let victimHits = Infinity;
      let victimAge = Infinity;
      for (const [key, entry] of this.queue) {
        if (
          entry.priority < victimPrio ||
          (entry.priority === victimPrio && entry.hits < victimHits) ||
          (entry.priority === victimPrio && entry.hits === victimHits && entry.enqueuedAt < victimAge)
        ) {
          victimKey = key;
          victimPrio = entry.priority;
          victimHits = entry.hits;
          victimAge = entry.enqueuedAt;
          if (victimPrio === 0 && victimHits <= 1) break;
        }
      }
      if (!victimKey) break;
      this.queue.delete(victimKey);
    }
  }

  private pickNext(now: number): { entry: QueueEntry | null; earliestReadyAt: number } {
    let best: QueueEntry | null = null;
    let bestScore = -Infinity;
    let earliestReadyAt = Infinity;
    const staleThreshold = Math.max(STALE_QUEUE_ENTRY_MS, this.rollingLongWindowMs);
    const staleReadyAt = this.staleHeadroomAt(now);

    for (const entry of this.queue.values()) {
      // Remove stale tab references whose generation was superseded or session changed
      for (const [tabId, meta] of entry.tabs) {
        const latestGen = this.tabGenerations.get(tabId);
        const latestSession = this.tabSessions.get(tabId);
        if (
          (latestSession && meta.sessionEpoch && meta.sessionEpoch !== latestSession) ||
          (latestGen !== undefined && meta.generation < latestGen)
        ) {
          entry.tabs.delete(tabId);
        }
      }
      if (entry.tabs.size === 0) {
        this.queue.delete(entry.handle);
        continue;
      }

      // Drop obsolete single-hit non-viewport entries after a full rolling window has elapsed
      if (entry.priority < 2 && entry.hits <= 1 && now - entry.enqueuedAt > staleThreshold) {
        this.queue.delete(entry.handle);
        continue;
      }

      const effectiveReadyAt = entry.priority === 0 ? Math.max(entry.readyAt, staleReadyAt) : entry.readyAt;
      if (effectiveReadyAt < earliestReadyAt) earliestReadyAt = effectiveReadyAt;
      if (effectiveReadyAt > now) continue;

      const score = this.effectiveScore(entry, now);
      if (
        !best ||
        score > bestScore ||
        (score === bestScore && entry.hits > best.hits) ||
        (score === bestScore && entry.hits === best.hits && entry.enqueuedAt < best.enqueuedAt)
      ) {
        best = entry;
        bestScore = score;
      }
    }

    return { entry: best, earliestReadyAt };
  }

  private schedulePump(): void {
    if (this.disposed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.queue.size || this.inFlight.size >= this.concurrencyLimit) return;

    const t = this.now();
    const { entry, earliestReadyAt } = this.pickNext(t);
    if (!Number.isFinite(earliestReadyAt)) return;

    const budgetWait = this.budgetReadyAt(t);
    const nativeUntil = Math.max(this.nativePauseUntil, this.nativeWaitUntil(t));
    const waitUntil = Math.max(this.nextDispatchAt, this.globalBackoffUntil, nativeUntil, budgetWait, entry ? t : earliestReadyAt);
    const delay = Math.max(0, waitUntil - t);
    if (delay > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, Math.min(delay, 2_147_483_647));
      return;
    }

    this.pump();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.inFlight.size < this.concurrencyLimit && this.queue.size > 0) {
      const t = this.now();
      const budgetWait = this.budgetReadyAt(t);
      const nativeUntil = Math.max(this.nativePauseUntil, this.nativeWaitUntil(t));
      if (t < this.globalBackoffUntil || t < this.nextDispatchAt || t < nativeUntil || t < budgetWait) {
        this.schedulePump();
        return;
      }
      const { entry } = this.pickNext(t);
      if (!entry) {
        this.schedulePump();
        return;
      }

      this.queue.delete(entry.handle);
      this.inFlight.set(entry.handle, entry);
      this.recordDispatchTimestamp(t, false);
      const interval = this.effectiveMinIntervalMs();
      // Add slight jitter (0..250ms when spaced) to avoid robotic intervals
      const jitter = interval > 0 ? Math.floor(this.random() * Math.min(250, Math.max(60, interval * 0.15))) : 0;
      this.nextDispatchAt = t + interval + jitter;

      const preferredTabs = Array.from(entry.tabs.keys());
      void this.runEntry(entry, preferredTabs);
    }
  }

  private async runEntry(entry: QueueEntry, preferredTabs: number[]): Promise<void> {
    const t0 = this.now();
    try {
      const res = await this.execute(entry.handle, preferredTabs);
      const latencyMs = Math.max(0, this.now() - t0);
      if (this.disposed) return;
      if (res.cancelled) {
        this.dispatchHistory.pop();
        if (this.totalDispatchedExtension > 0) this.totalDispatchedExtension--;
        this.nextDispatchAt = this.now();
        this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
        return;
      }

      const hasCountry = Boolean(res.ok && typeof res.about?.accountBasedIn === 'string' && res.about.accountBasedIn.trim());
      if (hasCountry && res.about) {
        if (res.fromCache) {
          this.dispatchHistory.pop();
          if (this.totalDispatchedExtension > 0) this.totalDispatchedExtension--;
          this.nextDispatchAt = this.now();
          this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
        } else {
          this.cleanStreak++;
          this.cleanSinceDegrade++;
          if (this.cleanSinceDegrade >= 12 && this.degradeLevel > 0) {
            this.degradeLevel--;
            this.cleanSinceDegrade = 0;
            this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
          }
          if (this.cleanStreak >= 8 && this.maxConcurrency > 1 && this.concurrencyLimit < this.maxConcurrency) {
            this.concurrencyLimit++;
            this.cleanStreak = 0;
          }
          this.totalCompleted++;
        }
        await this.onOutcome({
          handle: entry.handle,
          accountId: res.about.accountId || entry.accountId,
          outcome: 'resolved',
          about: res.about,
          latencyMs,
          observedAt: this.now(),
        });
        return;
      }

      const definitiveEmpty =
        res.unavailable === true ||
        (res.ok && res.about && !hasCountry) ||
        (!res.ok && (res.status === 200 || res.status === 404));

      if (definitiveEmpty) {
        this.cleanStreak++;
        this.cleanSinceDegrade++;
        if (this.cleanSinceDegrade >= 12 && this.degradeLevel > 0) {
          this.degradeLevel--;
          this.cleanSinceDegrade = 0;
          this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
        }
        this.totalCompleted++;
        await this.onOutcome({
          handle: entry.handle,
          accountId: res.about?.accountId || entry.accountId,
          outcome: 'unavailable',
          about: res.about ?? null,
          latencyMs,
          observedAt: this.now(),
        });
        return;
      }

      if (res.status === 429 || res.status === 401 || res.status === 403) {
        this.totalRateLimits++;
        this.cleanStreak = 0;
        this.concurrencyLimit = 1;
        this.noteRateLimitDegrade();
        const tNow = this.now();
        const jitter = Math.floor(this.random() * 15_000);
        const backoffUntil = Math.max(
          Number(res.retryAt) || 0,
          tNow + this.rateLimitFallbackMs + jitter,
        );
        this.globalBackoffUntil = Math.max(this.globalBackoffUntil, backoffUntil);
        this.onDispatch?.([...this.dispatchHistory], false, this.degradeLevel);
        this.onRateLimit?.(this.globalBackoffUntil, res.status);

        // Do NOT re-queue the failed entry into a retry loop; let onOutcome mark it temp-failed safely
        await this.onOutcome({
          handle: entry.handle,
          accountId: entry.accountId,
          outcome: 'rate_limited',
          retryAt: this.globalBackoffUntil,
          latencyMs,
          observedAt: this.now(),
          consecutiveFailures: (entry.transientAttempts || 0) + 1,
        });
        return;
      }

      // Transient error (5xx, timeout, offline, aborted)
      this.handleTransientFailure(entry, latencyMs);
    } catch {
      const latencyMs = Math.max(0, this.now() - t0);
      if (!this.disposed) this.handleTransientFailure(entry, latencyMs);
    } finally {
      this.inFlight.delete(entry.handle);
      this.schedulePump();
    }
  }

  private handleTransientFailure(entry: QueueEntry, latencyMs: number): void {
    this.totalFailures++;
    this.cleanStreak = 0;
    this.concurrencyLimit = 1;
    entry.transientAttempts += 1;
    const tNow = this.now();

    if (entry.transientAttempts <= this.maxTransientRetries && entry.tabs.size > 0) {
      const exp = Math.min(this.maxRetryBackoffMs, this.baseRetryMs * 2 ** (entry.transientAttempts - 1));
      const delay = Math.round(exp * (0.5 + 0.5 * this.random()));
      entry.readyAt = tNow + delay;
      if (!this.queue.has(entry.handle)) {
        this.queue.set(entry.handle, entry);
      }
      return;
    }

    void this.onOutcome({
      handle: entry.handle,
      accountId: entry.accountId,
      outcome: 'temp_failure',
      latencyMs,
      observedAt: this.now(),
      consecutiveFailures: entry.transientAttempts,
    });
  }
}
