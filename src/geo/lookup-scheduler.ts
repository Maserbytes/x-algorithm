export type LookupPriority = 'viewport' | 'batch';

export interface LookupRequestItem {
  handle: string;
  accountId?: string;
  priority: LookupPriority;
  tabId: number;
  generation: number;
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
  minIntervalMs?: number;
  baseRetryMs?: number;
  maxRetryBackoffMs?: number;
  maxTransientRetries?: number;
  rateLimitFallbackMs?: number;
  now?: () => number;
  random?: () => number;
  execute: (handle: string, preferredTabIds: number[]) => Promise<LookupExecuteResult>;
  onOutcome: (outcome: LookupOutcome) => void | Promise<void>;
  onRateLimit?: (backoffUntil: number, status: number) => void;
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
  private readonly minIntervalMs: number;
  private readonly baseRetryMs: number;
  private readonly maxRetryBackoffMs: number;
  private readonly maxTransientRetries: number;
  private readonly rateLimitFallbackMs: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly execute: SchedulerOptions['execute'];
  private readonly onOutcome: SchedulerOptions['onOutcome'];
  private readonly onRateLimit?: SchedulerOptions['onRateLimit'];

  private readonly queue = new Map<string, QueueEntry>();
  private readonly inFlight = new Map<string, QueueEntry>();
  private readonly tabGenerations = new Map<number, number>();
  private concurrencyLimit = 2;
  private cleanStreak = 0;
  private nextDispatchAt = 0;
  private globalBackoffUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  // Diagnostics counters
  private totalCompleted = 0;
  private totalRateLimits = 0;
  private totalFailures = 0;

  constructor(options: SchedulerOptions) {
    this.maxQueueSize = options.maxQueueSize ?? 160;
    this.minIntervalMs = options.minIntervalMs ?? 320;
    this.baseRetryMs = options.baseRetryMs ?? 1500;
    this.maxRetryBackoffMs = options.maxRetryBackoffMs ?? 30_000;
    this.maxTransientRetries = options.maxTransientRetries ?? 2;
    this.rateLimitFallbackMs = options.rateLimitFallbackMs ?? 5 * 60_000;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.execute = options.execute;
    this.onOutcome = options.onOutcome;
    this.onRateLimit = options.onRateLimit;
  }

  get backoffUntil(): number {
    return this.globalBackoffUntil;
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
    return {
      queued: this.queue.size,
      inFlight: this.inFlight.size,
      concurrencyLimit: this.concurrencyLimit,
      backoffUntil: this.globalBackoffUntil,
      totalCompleted: this.totalCompleted,
      totalRateLimits: this.totalRateLimits,
      totalFailures: this.totalFailures,
    };
  }

  enqueue(items: LookupRequestItem[]): number {
    if (this.disposed || !items.length) return 0;
    const t = this.now();
    let added = 0;

    for (const raw of items) {
      const handle = raw.handle.trim().replace(/^@/, '').toLowerCase();
      if (!VALID_HANDLE_RE.test(handle) || handle === 'unknown') continue;

      const prevTabGen = this.tabGenerations.get(raw.tabId) ?? 0;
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
      if (upToGeneration === undefined) this.tabGenerations.delete(tabId);
    }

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

    const waitUntil = Math.max(this.nextDispatchAt, this.globalBackoffUntil, entry ? t : earliestReadyAt);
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
      if (t < this.globalBackoffUntil || t < this.nextDispatchAt) {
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
      // Add slight jitter (0..60ms) to stagger concurrent requests naturally when rate pacing is active
      const jitter = this.minIntervalMs > 0 ? Math.floor(this.random() * 60) : 0;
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
        this.cleanStreak++;
        if (this.cleanStreak >= 8 && this.concurrencyLimit < 3) {
          this.concurrencyLimit++;
          this.cleanStreak = 0;
        }
        this.totalCompleted++;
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

        // Keep entry queued if tabs still care so it resumes automatically after backoff
        if (entry.tabs.size > 0 && !this.queue.has(entry.handle)) {
          entry.readyAt = this.globalBackoffUntil;
          this.queue.set(entry.handle, entry);
        }
        await this.onOutcome({
          handle: entry.handle,
          accountId: entry.accountId,
          outcome: 'rate_limited',
          retryAt: this.globalBackoffUntil,
          latencyMs,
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
