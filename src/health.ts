import type { TokenPool } from './pool.js';

const DEFAULT_INTERVAL = 30_000;
const DEFAULT_TIMEOUT = 5_000;
const MAX_CONSECUTIVE_FAILURES = 3;

export class HealthChecker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private interval: number;
  private timeout: number;

  constructor(
    private pool: TokenPool,
    options?: { interval?: number; timeout?: number },
  ) {
    this.interval = options?.interval ?? DEFAULT_INTERVAL;
    this.timeout = options?.timeout ?? DEFAULT_TIMEOUT;
  }

  start(): void {
    if (this.timer) return;
    console.log(`[health] Starting health checker (interval=${this.interval}ms)`);
    this.timer = setInterval(() => this.checkAll(), this.interval);
    // Run an initial check immediately
    this.checkAll();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      console.log('[health] Health checker stopped');
    }
  }

  private async checkAll(): Promise<void> {
    const instances = this.pool.getAllInstances();
    const checks = instances
      .filter(i => i.status !== 'DISABLED')
      .map(inst => this.checkOne(inst.id, inst.baseUrl));
    await Promise.allSettled(checks);
  }

  private async checkOne(id: string, baseUrl: string): Promise<void> {
    const instance = this.pool.getInstance(id);
    if (!instance) return;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const resp = await fetch(new URL('/v1/models', baseUrl).toString(), {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (resp.ok) {
        // If instance was DEAD, recover it
        if (instance.status === 'DEAD') {
          this.pool.markHealthy(id);
        }
        instance.consecutiveFailures = 0;
      } else {
        instance.consecutiveFailures++;
        if (instance.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          this.pool.markDead(id, `Health check HTTP ${resp.status}`);
        }
      }
    } catch (err) {
      instance.consecutiveFailures++;
      const message = err instanceof Error ? err.message : String(err);
      if (instance.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.pool.markDead(id, `Health check failed: ${message}`);
      }
    }
  }
}
