import type { RequestHandler } from './$types';
import { mcpRegistry } from '$lib/server/mcp/registry';
import { logStore } from '$lib/server/logStore';

/**
 * GET /api/mcp/sse — Model Context Protocol (2024-11-05) HTTP/SSE Transport
 *
 * Implements docs/architecture.md Section 2.1:
 * - Emits `endpoint` event pointing web MCP clients to `/api/mcp`
 * - Emits initial server & tool capability snapshot
 * - Streams live `notifications/tools/list_changed` and `tool/executed` events
 */
export const GET: RequestHandler = async ({ url }) => {
  const sessionId = `mcp-sse-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const once = url.searchParams.get('once') === '1';

  logStore.add({
    timestamp: new Date().toISOString(),
    level: 'Information',
    category: 'MCP-SSE',
    message: `[MCP SSE] Client connected (session: ${sessionId})`,
    source: 'backend'
  });

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const sendEvent = (eventName: string, data: any) => {
        const payload = typeof data === 'string' ? data : JSON.stringify(data);
        controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${payload}\n\n`));
      };

      // 1. Standard MCP SSE `endpoint` handshake event
      sendEvent('endpoint', `/api/mcp?sessionId=${sessionId}`);

      // 2. Initial capability & tool snapshot notification
      const servers = mcpRegistry.listServers();
      sendEvent('message', {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: {
          protocolVersion: '2024-11-05',
          sessionId,
          serversCount: servers.length,
          toolsCount: servers.reduce((acc, s) => acc + s.tools.length, 0)
        }
      });

      if (once) {
        controller.close();
        return;
      }

      // 3. Subscribe to live registry events (hot-installed modules, tool calls)
      unsubscribe = mcpRegistry.subscribe((evt) => {
        try {
          sendEvent('message', {
            jsonrpc: '2.0',
            method: evt.type,
            params: { ...evt.payload, timestamp: evt.timestamp }
          });
        } catch {
          // stream closed
        }
      });

      // 4. Keep-alive heartbeat every 20s
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
        } catch {
          if (heartbeat) clearInterval(heartbeat);
        }
      }, 20000);
    },
    cancel() {
      if (unsubscribe) unsubscribe();
      if (heartbeat) clearInterval(heartbeat);
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-MCP-Protocol-Version': '2024-11-05'
    }
  });
};
