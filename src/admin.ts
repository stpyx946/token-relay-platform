import { Hono } from 'hono';
import type { TokenPool } from './pool.js';
import type { InstanceConfig } from './types.js';

export function createAdminRouter(pool: TokenPool): Hono {
  const admin = new Hono();

  // Admin key authentication middleware
  admin.use('*', async (c, next) => {
    const adminKey = process.env.ADMIN_KEY;
    if (!adminKey) {
      return await next();
    }

    const auth = c.req.header('Authorization');
    const key = auth?.startsWith('Bearer ') ? auth.slice(7) : c.req.query('key');

    if (key !== adminKey) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    return await next();
  });

  // GET /admin/instances - List all instances
  admin.get('/instances', (c) => {
    const instances = pool.getAllInstances().map(i => ({
      id: i.id,
      baseUrl: i.baseUrl,
      account: i.account,
      status: i.status,
      totalRequests: i.totalRequests,
      failedRequests: i.failedRequests,
      lastUsed: i.lastUsed,
      lastError: i.lastError,
      coolingUntil: i.coolingUntil,
    }));
    return c.json({ instances });
  });

  // POST /admin/instances - Register a new instance
  admin.post('/instances', async (c) => {
    const body = await c.req.json<InstanceConfig>();
    if (!body.id || !body.baseUrl) {
      return c.json({ error: 'Missing required fields: id, baseUrl' }, 400);
    }

    if (pool.getInstance(body.id)) {
      return c.json({ error: `Instance ${body.id} already exists` }, 409);
    }

    const instance = pool.addInstance(body);
    return c.json({ message: 'Instance added', instance: { id: instance.id, baseUrl: instance.baseUrl, status: instance.status } }, 201);
  });

  // DELETE /admin/instances/:id - Remove an instance
  admin.delete('/instances/:id', (c) => {
    const id = c.req.param('id');
    if (!pool.getInstance(id)) {
      return c.json({ error: `Instance ${id} not found` }, 404);
    }
    pool.removeInstance(id);
    return c.json({ message: `Instance ${id} removed` });
  });

  // POST /admin/instances/:id/enable - Enable an instance
  admin.post('/instances/:id/enable', (c) => {
    const id = c.req.param('id');
    if (!pool.getInstance(id)) {
      return c.json({ error: `Instance ${id} not found` }, 404);
    }
    pool.enableInstance(id);
    return c.json({ message: `Instance ${id} enabled` });
  });

  // POST /admin/instances/:id/disable - Disable an instance
  admin.post('/instances/:id/disable', (c) => {
    const id = c.req.param('id');
    if (!pool.getInstance(id)) {
      return c.json({ error: `Instance ${id} not found` }, 404);
    }
    pool.disableInstance(id);
    return c.json({ message: `Instance ${id} disabled` });
  });

  // GET /admin/stats - Pool statistics
  admin.get('/stats', (c) => {
    return c.json(pool.getStats());
  });

  return admin;
}
