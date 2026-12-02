export interface NumericSeriesSummary {
  count: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
  lastMs: number;
}

export interface DiagnosticsSnapshot {
  enabled: boolean;
  capturedAt: number;
  networkTransform: NumericSeriesSummary;
  jsonParse: NumericSeriesSummary;
  jsonStringify: NumericSeriesSummary;
  nativeLatency: NumericSeriesSummary;
  lookupLatency: NumericSeriesSummary;
  domProcessing: NumericSeriesSummary;
  longTasks: { count: number; totalDurationMs: number; maxDurationMs: number };
  cache: { hits: number; misses: number; hitRate: number; size: number; unknownCount: number };
  lookups: {
    pending: number;
    active: number;
    rateLimitEvents: number;
    extensionCalls: number;
    nativeCalls: number;
    nativeErrors: number;
    aboutRateLimitEvents: number;
    otherRateLimitEvents: number;
  };
  filtering: {
    preRenderBlocked: number;
    preRenderAllowed: number;
    strictWithheld: number;
    domHidden: number;
    duplicateEvaluationsAvoided: number;
    duplicateEvaluations: number;
    fallbackBatches: number;
    paginationBatches: number;
    idbTransactions: number;
    adaptiveDegradedEvents: number;
  };
}

class RingSeries {
  private readonly samples: number[] = [];
  private readonly cap: number;
  private totalCount = 0;

  constructor(cap = 64) {
    this.cap = cap;
  }

  push(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.totalCount++;
    this.samples.push(ms);
    if (this.samples.length > this.cap) this.samples.shift();
  }

  summary(): NumericSeriesSummary {
    if (!this.samples.length) {
      return { count: 0, avgMs: 0, p95Ms: 0, maxMs: 0, lastMs: 0 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return {
      count: this.totalCount,
      avgMs: Math.round((sum / sorted.length) * 100) / 100,
      p95Ms: Math.round((sorted[p95Idx] ?? 0) * 100) / 100,
      maxMs: Math.round((sorted[sorted.length - 1] ?? 0) * 100) / 100,
      lastMs: Math.round((this.samples[this.samples.length - 1] ?? 0) * 100) / 100,
    };
  }

  reset(): void {
    this.samples.length = 0;
    this.totalCount = 0;
  }
}

export class PerfDiagnostics {
  enabled = false;
  readonly networkTransform = new RingSeries(64);
  readonly jsonParse = new RingSeries(64);
  readonly jsonStringify = new RingSeries(64);
  readonly nativeLatency = new RingSeries(64);
  readonly lookupLatency = new RingSeries(64);
  readonly domProcessing = new RingSeries(64);

  longTaskCount = 0;
  longTaskTotalMs = 0;
  longTaskMaxMs = 0;

  cacheHits = 0;
  cacheMisses = 0;
  cacheSize = 0;
  unknownCount = 0;

  pendingLookups = 0;
  activeLookups = 0;
  rateLimitEvents = 0;
  extensionAboutCalls = 0;
  nativeAboutCalls = 0;
  nativeAboutErrors = 0;
  aboutRateLimitEvents = 0;
  otherRateLimitEvents = 0;

  preRenderBlocked = 0;
  preRenderAllowed = 0;
  strictWithheld = 0;
  domHidden = 0;
  duplicateEvaluationsAvoided = 0;
  duplicateEvaluations = 0;
  fallbackBatches = 0;
  paginationBatches = 0;
  idbTransactions = 0;
  adaptiveDegradedEvents = 0;

  private observer: PerformanceObserver | null = null;

  setEnabled(next: boolean): void {
    if (this.enabled === next) return;
    this.enabled = next;
    if (next) {
      this.startLongTaskObserver();
    } else {
      this.stopLongTaskObserver();
    }
  }

  reset(): void {
    this.networkTransform.reset();
    this.jsonParse.reset();
    this.jsonStringify.reset();
    this.nativeLatency.reset();
    this.lookupLatency.reset();
    this.domProcessing.reset();
    this.longTaskCount = 0;
    this.longTaskTotalMs = 0;
    this.longTaskMaxMs = 0;
    this.cacheHits = 0;
    this.cacheMisses = 0;
    this.unknownCount = 0;
    this.rateLimitEvents = 0;
    this.extensionAboutCalls = 0;
    this.nativeAboutCalls = 0;
    this.nativeAboutErrors = 0;
    this.aboutRateLimitEvents = 0;
    this.otherRateLimitEvents = 0;
    this.preRenderBlocked = 0;
    this.preRenderAllowed = 0;
    this.strictWithheld = 0;
    this.domHidden = 0;
    this.duplicateEvaluationsAvoided = 0;
    this.duplicateEvaluations = 0;
    this.fallbackBatches = 0;
    this.paginationBatches = 0;
    this.adaptiveDegradedEvents = 0;
  }

  recordTransform(parseMs: number, transformMs: number, stringifyMs: number, nativeMs?: number): void {
    if (!this.enabled) return;
    this.jsonParse.push(parseMs);
    this.networkTransform.push(transformMs);
    if (stringifyMs > 0) this.jsonStringify.push(stringifyMs);
    if (typeof nativeMs === 'number') this.nativeLatency.push(nativeMs);
  }

  recordDomBatch(ms: number): void {
    if (!this.enabled) return;
    this.domProcessing.push(ms);
  }

  recordLookup(ms: number): void {
    if (!this.enabled) return;
    this.lookupLatency.push(ms);
  }

  snapshot(): DiagnosticsSnapshot {
    const totalLookups = this.cacheHits + this.cacheMisses;
    return {
      enabled: this.enabled,
      capturedAt: Date.now(),
      networkTransform: this.networkTransform.summary(),
      jsonParse: this.jsonParse.summary(),
      jsonStringify: this.jsonStringify.summary(),
      nativeLatency: this.nativeLatency.summary(),
      lookupLatency: this.lookupLatency.summary(),
      domProcessing: this.domProcessing.summary(),
      longTasks: {
        count: this.longTaskCount,
        totalDurationMs: Math.round(this.longTaskTotalMs * 100) / 100,
        maxDurationMs: Math.round(this.longTaskMaxMs * 100) / 100,
      },
      cache: {
        hits: this.cacheHits,
        misses: this.cacheMisses,
        hitRate: totalLookups ? Math.round((this.cacheHits / totalLookups) * 1000) / 1000 : 0,
        size: this.cacheSize,
        unknownCount: this.unknownCount,
      },
      lookups: {
        pending: this.pendingLookups,
        active: this.activeLookups,
        rateLimitEvents: this.rateLimitEvents,
        extensionCalls: this.extensionAboutCalls,
        nativeCalls: this.nativeAboutCalls,
        nativeErrors: this.nativeAboutErrors,
        aboutRateLimitEvents: this.aboutRateLimitEvents,
        otherRateLimitEvents: this.otherRateLimitEvents,
      },
      filtering: {
        preRenderBlocked: this.preRenderBlocked,
        preRenderAllowed: this.preRenderAllowed,
        strictWithheld: this.strictWithheld,
        domHidden: this.domHidden,
        duplicateEvaluationsAvoided: this.duplicateEvaluationsAvoided,
        duplicateEvaluations: this.duplicateEvaluations,
        fallbackBatches: this.fallbackBatches,
        paginationBatches: this.paginationBatches,
        idbTransactions: this.idbTransactions,
        adaptiveDegradedEvents: this.adaptiveDegradedEvents,
      },
    };
  }

  private startLongTaskObserver(): void {
    if (this.observer || typeof PerformanceObserver === 'undefined') return;
    try {
      const supported = PerformanceObserver.supportedEntryTypes;
      if (!Array.isArray(supported) || !supported.includes('longtask')) return;
      this.observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.longTaskCount++;
          this.longTaskTotalMs += entry.duration;
          if (entry.duration > this.longTaskMaxMs) this.longTaskMaxMs = entry.duration;
        }
      });
      this.observer.observe({ entryTypes: ['longtask'] });
    } catch {
      this.observer = null;
    }
  }

  private stopLongTaskObserver(): void {
    try {
      this.observer?.disconnect();
    } catch {
      // ignore
    }
    this.observer = null;
  }
}
