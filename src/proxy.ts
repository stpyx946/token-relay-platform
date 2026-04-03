import type { Context } from 'hono';
import type { TokenPool } from './pool.js';

/**
 * Proxy a request to a healthy copilot-api instance.
 * Supports SSE streaming by piping the response body directly.
 */
export async function proxyRequest(c: Context, pool: TokenPool): Promise<Response> {
  const maxRetries = pool.maxRetriesCount;
  let lastError: string | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const instance = pool.getNextInstance();
    if (!instance) {
      return c.json(
        { error: 'No healthy instances available', lastError },
        503,
      );
    }

    // Build the downstream URL using pathname to avoid double-encoding
    const reqUrl = new URL(c.req.url);
    const downstream = new URL(reqUrl.pathname + reqUrl.search, instance.baseUrl);

    try {
      // Clone headers, remove hop-by-hop headers
      const headers = new Headers();
      c.req.raw.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower !== 'host' && lower !== 'connection' && lower !== 'keep-alive') {
          headers.set(key, value);
        }
      });

      const resp = await fetch(downstream.toString(), {
        method: c.req.method,
        headers,
        body: c.req.method !== 'GET' && c.req.method !== 'HEAD'
          ? c.req.raw.body
          : undefined,
        // @ts-expect-error duplex is needed for streaming request body in Node
        duplex: 'half',
      });

      // Handle rate-limiting or overload: mark cooling and retry
      if (resp.status === 429 || resp.status === 503) {
        pool.markCooling(instance.id, `HTTP ${resp.status}`);
        pool.recordError(instance.id, `HTTP ${resp.status}`);
        lastError = `Instance ${instance.id} returned ${resp.status}`;
        continue;
      }

      pool.recordRequest(instance.id);

      // Stream the response directly (supports SSE)
      return new Response(resp.body, {
        status: resp.status,
        statusText: resp.statusText,
        headers: resp.headers,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pool.recordError(instance.id, message);
      pool.markDead(instance.id, message);
      lastError = `Instance ${instance.id}: ${message}`;
      continue;
    }
  }

  return c.json(
    { error: 'All retry attempts exhausted', lastError },
    502,
  );
}
