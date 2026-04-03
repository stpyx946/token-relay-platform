// Instance status state machine:
// HEALTHY → COOLING (on 429/503) → HEALTHY (after cooldown)
// HEALTHY → DEAD (health check failure) → HEALTHY (health check recovery)
// Any → DISABLED (manual) → HEALTHY (manual enable)

export type InstanceStatus = 'HEALTHY' | 'COOLING' | 'DEAD' | 'DISABLED';

export interface InstanceConfig {
  id: string;
  baseUrl: string;
  account?: string;
}

export interface Instance extends InstanceConfig {
  status: InstanceStatus;
  totalRequests: number;
  failedRequests: number;
  lastUsed: number | null;
  lastError: string | null;
  coolingUntil: number | null;
  consecutiveFailures: number;
}

export interface PoolConfig {
  instances: InstanceConfig[];
  healthCheck: {
    interval: number;
    timeout: number;
  };
  cooling: {
    duration: number;
    maxRetries: number;
  };
}

export interface PoolStats {
  totalRequests: number;
  totalErrors: number;
  activeInstances: number;
  healthyInstances: number;
  coolingInstances: number;
  deadInstances: number;
  disabledInstances: number;
  uptime: number;
  instances: InstanceStats[];
}

export interface InstanceStats {
  id: string;
  status: InstanceStatus;
  totalRequests: number;
  failedRequests: number;
  lastUsed: number | null;
  lastError: string | null;
}
