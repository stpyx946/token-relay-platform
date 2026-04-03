import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { TokenPool } from './pool.js';
import { HealthChecker } from './health.js';
import { createAdminRouter } from './admin.js';
import { proxyRequest } from './proxy.js';

const app = new Hono();

// Initialize token pool from config
const pool = TokenPool.fromConfigFile();
const stats = pool.getStats();
console.log(`[init] Token Pool started with ${stats.activeInstances} instances (${stats.healthyInstances} healthy)`);

// Initialize health checker
const healthCheckInterval = parseInt(process.env.HEALTH_CHECK_INTERVAL ?? '30000', 10);
const healthCheckTimeout = parseInt(process.env.HEALTH_CHECK_TIMEOUT ?? '5000', 10);
const healthChecker = new HealthChecker(pool, {
  interval: healthCheckInterval,
  timeout: healthCheckTimeout,
});
healthChecker.start();

// Health endpoint for the pool service itself
app.get('/health', (c) => {
  const s = pool.getStats();
  const healthy = s.healthyInstances > 0;
  return c.json({
    status: healthy ? 'ok' : 'degraded',
    healthyInstances: s.healthyInstances,
    totalInstances: s.activeInstances,
    uptime: s.uptime,
  }, healthy ? 200 : 503);
});

// Admin routes
app.route('/admin', createAdminRouter(pool));

// API proxy routes — forward to copilot-api instances
app.post('/v1/chat/completions', (c) => proxyRequest(c, pool));
app.post('/v1/completions', (c) => proxyRequest(c, pool));
app.post('/v1/embeddings', (c) => proxyRequest(c, pool));
app.get('/v1/models', (c) => proxyRequest(c, pool));

// Catch-all for other /v1/* paths
app.all('/v1/*', (c) => proxyRequest(c, pool));

// Root
app.get('/', (c) => {
  return c.json({
    name: 'Token Relay Platform',
    version: '1.0.0',
    endpoints: {
      proxy: ['/v1/chat/completions', '/v1/completions', '/v1/embeddings', '/v1/models'],
      admin: ['/admin/instances', '/admin/stats'],
      health: '/health',
    },
  });
});

// Start server
const port = parseInt(process.env.PORT ?? '8080', 10);

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`[init] Listening on http://0.0.0.0:${info.port}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[init] SIGTERM received, shutting down...');
  healthChecker.stop();
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[init] SIGINT received, shutting down...');
  healthChecker.stop();
  process.exit(0);
});
