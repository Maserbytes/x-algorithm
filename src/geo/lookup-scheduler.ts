export type LookupPriority = 'viewport' | 'batch';

export interface LookupRequestItem {
  handle: string;
  accountId?: string;
  priority: LookupPriority;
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
}

export interface LookupOutcome {
  handle: string;
  accountId?: string;
  outcome: 'resolved' | 'unavailable' | 'temp_failure' | 'rate_limited';
  about?: LookupExecuteResult['about'];
  retryAt?: number;
  latencyMs: number;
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
  now?: () => number;
  random?: () => number;
  execute: (handle: string, preferredTabIds: number[]) => Promise<LookupExecuteResult>;
  onOutcome: (outcome: LookupOutcome) => void | Promise<void>;
  onRateLimit?: (backoffUntil: number, status: number) => void;
  onDispatch?: (history: number[], external: boolean) => void;
}

interface QueueEntry {
  handle: string;
  accountId?: string;
  priority: number; // 2 = viewport, 1 = batch
  enqueuedAt: number;
  readyAt: number;
  transientAttempts: number;
  tabs: Map<number, number>; // tabId -> generation
}

const VALID_HANDLE_RE = /^[a-z0-9_]{1,15}$/;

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
  private dispatchHistory: number[] = [];
  private concurrencyLimit = 1;
  private cleanStreak = 0;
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

  hydrateDispatchHistory(history: number[]): void {
    const t = this.now();
    const cutoff = t - this.rollingLongWindowMs;
    const merged = new Set<number>(this.dispatchHistory);
    for (const ts of history) {
      if (Number.isFinite(ts) && ts > cutoff && ts <= t + 5_000) merged.add(ts);
    }
    this.dispatchHistory = Array.from(merged).sort((a, b) => a - b);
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
    if (Number.isFinite(this.rollingLongLimit) && this.rollingLongLimit > 0 && this.dispatchHistory.length >= this.rollingLongLimit) {
      const oldestBlocking = this.dispatchHistory[this.dispatchHistory.length - this.rollingLongLimit];
      if (oldestBlocking) readyAt = Math.max(readyAt, oldestBlocking + this.rollingLongWindowMs);
    }
    if (Number.isFinite(this.rollingShortLimit) && this.rollingShortLimit > 0 && this.dispatchHistory.length >= this.rollingShortLimit) {
      const shortCutoff = t - this.rollingShortWindowMs;
      let shortCount = 0;
      let oldestShort = 0;
      for (let i = this.dispatchHistory.length - 1; i >= 0; i--) {
        const ts = this.dispatchHistory[i]!;
        if (ts <= shortCutoff) break;
        shortCount++;
        oldestShort = ts;
        if (shortCount >= this.rollingShortLimit) {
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
    this.onDispatch?.([...this.dispatchHistory], external);
  }

  pauseForNative(durationMs = 12_000): number {
    const t = this.now();
    this.totalNativePreemptions++;
    this.nativePauseUntil = Math.max(this.nativePauseUntil, t + durationMs);
    this.recordDispatchTimestamp(t, true);
    this.schedulePump();
    return this.nativePauseUntil;
  }

  setExternalBackoff(until: number): void {
    if (until > this.globalBackoffUntil) {
      this.globalBackoffUntil = until;
      this.concurrencyLimit = 1;
      this.cleanStreak = 0;
      this.schedulePump();
    }
  }

  stats() {
    const t = this.now();
    this.pruneHistory(t);
    const shortCutoff = t - this.rollingShortWindowMs;
    const shortUsed = this.dispatchHistory.filter((ts) => ts > shortCutoff).length;
    const budgetReady = this.budgetReadyAt(t);
    const pausedUntil = Math.max(this.globalBackoffUntil, this.nativePauseUntil, budgetReady);
    return {
      queued: this.queue.size,
      inFlight: this.inFlight.size,
      concurrencyLimit: this.concurrencyLimit,
      backoffUntil: this.globalBackoffUntil,
      nativePauseUntil: this.nativePauseUntil,
      budgetReadyAt: budgetReady,
      pausedUntil,
      rateLimited: t < this.globalBackoffUntil,
      budgetPaused: budgetReady > t && t >= this.globalBackoffUntil,
      nativePaused: t < this.nativePauseUntil,
      shortWindowUsed: shortUsed,
      shortWindowLimit: this.rollingShortLimit,
      longWindowUsed: this.dispatchHistory.length,
      longWindowLimit: this.rollingLongLimit,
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

  private removeTabEntries(tabId: number, upToGeneration?: number): void {
    for (const [handle, entry] of this.queue) {
      const entryGen = entry.tabs.get(tabId);
      if (entryGen === undefined) continue;
      if (upToGeneration === undefined || entryGen <= upToGeneration) {
        entry.tabs.delete(tabId);
        if (entry.tabs.size === 0) {
          this.queue.delete(handle);
        }
      }
    }
    for (const entry of this.inFlight.values()) {
      const entryGen = entry.tabs.get(tabId);
      if (entryGen !== undefined && (upToGeneration === undefined || entryGen <= upToGeneration)) {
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
      const prio = raw.priority === 'viewport' ? 2 : 1;

      const active = this.inFlight.get(handle);
      if (active) {
        active.tabs.set(raw.tabId, Math.max(active.tabs.get(raw.tabId) ?? 0, raw.generation));
        if (prio > active.priority) active.priority = prio;
        continue;
      }

      const existing = this.queue.get(handle);
      if (existing) {
        existing.tabs.set(raw.tabId, Math.max(existing.tabs.get(raw.tabId) ?? 0, raw.generation));
        if (prio > existing.priority) existing.priority = prio;
        if (!existing.accountId && raw.accountId) existing.accountId = raw.accountId;
        continue;
      }

      this.queue.set(handle, {
        handle,
        accountId: raw.accountId,
        priority: prio,
        enqueuedAt: t,
        readyAt: t,
        transientAttempts: 0,
        tabs: new Map([[raw.tabId, raw.generation]]),
      });
      added++;
    }

    this.evictOverflow();
    if (this.queue.size) this.schedulePump();
    return added;
  }

  cancelTab(tabId: number, upToGeneration?: number): void {
    const activeGen = this.tabGenerations.get(tabId);
    if (upToGeneration === undefined || (activeGen !== undefined && upToGeneration >= activeGen)) {
      this.tabGenerations.delete(tabId);
      if (upToGeneration === undefined) this.tabSessions.delete(tabId);
    }
    this.removeTabEntries(tabId, upToGeneration);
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
    this.tabGenerations.clear();
  }

  private evictOverflow(): void {
    while (this.queue.size > this.maxQueueSize) {
      let victimKey: string | null = null;
      let victimPrio = Infinity;
      let victimAge = Infinity;
      for (const [key, entry] of this.queue) {
        if (entry.priority < victimPrio || (entry.priority === victimPrio && entry.enqueuedAt < victimAge)) {
          victimKey = key;
          victimPrio = entry.priority;
          victimAge = entry.enqueuedAt;
          if (victimPrio === 1) break;
        }
      }
      if (!victimKey) break;
      this.queue.delete(victimKey);
    }
  }

  private pickNext(now: number): { entry: QueueEntry | null; earliestReadyAt: number } {
    let best: QueueEntry | null = null;
    let earliestReadyAt = Infinity;

    for (const entry of this.queue.values()) {
      // Remove stale tab references whose generation was superseded
      for (const [tabId, gen] of entry.tabs) {
        const latestGen = this.tabGenerations.get(tabId);
        if (latestGen !== undefined && gen < latestGen) {
          entry.tabs.delete(tabId);
        }
      }
      if (entry.tabs.size === 0) {
        this.queue.delete(entry.handle);
        continue;
      }

      if (entry.readyAt < earliestReadyAt) earliestReadyAt = entry.readyAt;
      if (entry.readyAt > now) continue;
      if (
        !best ||
        entry.priority > best.priority ||
        (entry.priority === best.priority && entry.enqueuedAt < best.enqueuedAt)
      ) {
        best = entry;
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
    const waitUntil = Math.max(this.nextDispatchAt, this.globalBackoffUntil, this.nativePauseUntil, budgetWait, entry ? t : earliestReadyAt);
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
      if (t < this.globalBackoffUntil || t < this.nextDispatchAt || t < this.nativePauseUntil || t < budgetWait) {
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
      // Add slight jitter (0..250ms when spaced) to avoid robotic intervals
      const jitter = this.minIntervalMs > 0 ? Math.floor(this.random() * Math.min(250, Math.max(60, this.minIntervalMs * 0.15))) : 0;
      this.nextDispatchAt = t + this.minIntervalMs + jitter;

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

      const hasCountry = Boolean(res.ok && typeof res.about?.accountBasedIn === 'string' && res.about.accountBasedIn.trim());
      if (hasCountry && res.about) {
        if (res.fromCache) {
          this.dispatchHistory.pop();
          if (this.totalDispatchedExtension > 0) this.totalDispatchedExtension--;
          this.nextDispatchAt = this.now();
          this.onDispatch?.([...this.dispatchHistory], false);
        } else {
          this.cleanStreak++;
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
        });
        return;
      }

      const definitiveEmpty =
        res.unavailable === true ||
        (res.ok && res.about && !hasCountry) ||
        (!res.ok && (res.status === 200 || res.status === 404));

      if (definitiveEmpty) {
        this.cleanStreak++;
        this.totalCompleted++;
        await this.onOutcome({
          handle: entry.handle,
          accountId: res.about?.accountId || entry.accountId,
          outcome: 'unavailable',
          about: res.about ?? null,
          latencyMs,
        });
        return;
      }

      if (res.status === 429 || res.status === 401 || res.status === 403) {
        this.totalRateLimits++;
        this.cleanStreak = 0;
        this.concurrencyLimit = 1;
        const tNow = this.now();
        const jitter = Math.floor(this.random() * 15_000);
        const backoffUntil = Math.max(
          Number(res.retryAt) || 0,
          tNow + this.rateLimitFallbackMs + jitter,
        );
        this.globalBackoffUntil = Math.max(this.globalBackoffUntil, backoffUntil);
        this.onRateLimit?.(this.globalBackoffUntil, res.status);

        // Do NOT re-queue the failed entry into a retry loop; let onOutcome mark it temp-failed safely
        await this.onOutcome({
          handle: entry.handle,
          accountId: entry.accountId,
          outcome: 'rate_limited',
          retryAt: this.globalBackoffUntil,
          latencyMs,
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
      consecutiveFailures: entry.transientAttempts,
    });
  }
}
