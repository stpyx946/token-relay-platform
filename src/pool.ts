import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Instance, InstanceConfig, InstanceStatus, PoolConfig, PoolStats } from './types.js';

const DEFAULT_COOLING_DURATION = 60_000;
const DEFAULT_MAX_RETRIES = 3;

export class TokenPool {
  private instances: Map<string, Instance> = new Map();
  private cursor = 0;
  private startTime = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private coolingDuration: number;
  private maxRetries: number;

  constructor(config?: PoolConfig) {
    this.coolingDuration = config?.cooling?.duration ?? DEFAULT_COOLING_DURATION;
    this.maxRetries = config?.cooling?.maxRetries ?? DEFAULT_MAX_RETRIES;

    if (config?.instances) {
      for (const inst of config.instances) {
        this.addInstance(inst);
      }
    }
  }

  /** Load instances from a JSON config file */
  static fromConfigFile(filePath?: string): TokenPool {
    const paths = [
      filePath,
      process.env.INSTANCES_CONFIG,
      resolve(process.cwd(), 'instances.json'),
      resolve(process.cwd(), 'config/instances.json'),
    ].filter(Boolean) as string[];

    for (const p of paths) {
      if (existsSync(p)) {
        const raw = readFileSync(p, 'utf-8');
        const config = JSON.parse(raw) as PoolConfig;
        console.log(`[pool] Loaded ${config.instances.length} instances from ${p}`);
        return new TokenPool(config);
      }
    }

    console.warn('[pool] No instances config found, starting with empty pool');
    return new TokenPool();
  }

  addInstance(cfg: InstanceConfig): Instance {
    const instance: Instance = {
      ...cfg,
      status: 'HEALTHY',
      totalRequests: 0,
      failedRequests: 0,
      lastUsed: null,
      lastError: null,
      coolingUntil: null,
      consecutiveFailures: 0,
    };
    this.instances.set(cfg.id, instance);
    console.log(`[pool] Added instance ${cfg.id} -> ${cfg.baseUrl}`);
    return instance;
  }

  removeInstance(id: string): boolean {
    return this.instances.delete(id);
  }

  getInstance(id: string): Instance | undefined {
    return this.instances.get(id);
  }

  getAllInstances(): Instance[] {
    return Array.from(this.instances.values());
  }

  /** Get the next healthy instance using Round Robin */
  getNextInstance(): Instance | null {
    // Check cooling instances that should be recovered
    this.recoverCoolingInstances();

    const healthy = this.getAllInstances().filter(i => i.status === 'HEALTHY');
    if (healthy.length === 0) return null;

    const instance = healthy[this.cursor % healthy.length];
    this.cursor = (this.cursor + 1) % healthy.length;
    return instance;
  }

  /** Mark an instance as cooling after 429/503 */
  markCooling(id: string, reason?: string): void {
    const inst = this.instances.get(id);
    if (!inst) return;
    inst.status = 'COOLING';
    inst.coolingUntil = Date.now() + this.coolingDuration;
    inst.lastError = reason ?? 'Rate limited';
    inst.consecutiveFailures++;
    console.log(`[pool] Instance ${id} -> COOLING (until ${new Date(inst.coolingUntil).toISOString()}): ${inst.lastError}`);
  }

  /** Mark an instance as dead (health check failure) */
  markDead(id: string, reason?: string): void {
    const inst = this.instances.get(id);
    if (!inst) return;
    inst.status = 'DEAD';
    inst.lastError = reason ?? 'Health check failed';
    inst.coolingUntil = null;
    console.log(`[pool] Instance ${id} -> DEAD: ${inst.lastError}`);
  }

  /** Mark an instance as healthy */
  markHealthy(id: string): void {
    const inst = this.instances.get(id);
    if (!inst) return;
    inst.status = 'HEALTHY';
    inst.coolingUntil = null;
    inst.consecutiveFailures = 0;
    console.log(`[pool] Instance ${id} -> HEALTHY`);
  }

  /** Manually disable an instance */
  disableInstance(id: string): boolean {
    const inst = this.instances.get(id);
    if (!inst) return false;
    inst.status = 'DISABLED';
    inst.coolingUntil = null;
    console.log(`[pool] Instance ${id} -> DISABLED (manual)`);
    return true;
  }

  /** Manually enable a disabled/dead instance */
  enableInstance(id: string): boolean {
    const inst = this.instances.get(id);
    if (!inst) return false;
    inst.status = 'HEALTHY';
    inst.coolingUntil = null;
    inst.consecutiveFailures = 0;
    console.log(`[pool] Instance ${id} -> HEALTHY (manual enable)`);
    return true;
  }

  /** Record a successful request */
  recordRequest(id: string): void {
    this.totalRequests++;
    const inst = this.instances.get(id);
    if (inst) {
      inst.totalRequests++;
      inst.lastUsed = Date.now();
    }
  }

  /** Record a failed request */
  recordError(id: string, error?: string): void {
    this.totalErrors++;
    const inst = this.instances.get(id);
    if (inst) {
      inst.failedRequests++;
      inst.lastError = error ?? 'Unknown error';
    }
  }

  get maxRetriesCount(): number {
    return this.maxRetries;
  }

  getStats(): PoolStats {
    const all = this.getAllInstances();
    return {
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      activeInstances: all.length,
      healthyInstances: all.filter(i => i.status === 'HEALTHY').length,
      coolingInstances: all.filter(i => i.status === 'COOLING').length,
      deadInstances: all.filter(i => i.status === 'DEAD').length,
      disabledInstances: all.filter(i => i.status === 'DISABLED').length,
      uptime: Date.now() - this.startTime,
      instances: all.map(i => ({
        id: i.id,
        status: i.status,
        totalRequests: i.totalRequests,
        failedRequests: i.failedRequests,
        lastUsed: i.lastUsed,
        lastError: i.lastError,
      })),
    };
  }

  private recoverCoolingInstances(): void {
    const now = Date.now();
    for (const inst of this.instances.values()) {
      if (inst.status === 'COOLING' && inst.coolingUntil && now >= inst.coolingUntil) {
        inst.status = 'HEALTHY';
        inst.coolingUntil = null;
        console.log(`[pool] Instance ${inst.id} -> HEALTHY (cooling period ended)`);
      }
    }
  }
}
