import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { callMiseMcpTool } from '$lib/server/mcp/miseClient';

// POST /api/mise/install — Invoke genuine mise_install via stdio JSON-RPC to mcp-servers/mise-mcp/index.js
export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await request.json().catch(() => ({}));
    const tools: string[] = Array.isArray(body.tools) ? body.tools.map(String) : [];
    const singleTool = body.tool ? String(body.tool) : tools[0] || '';
    const force = Boolean(body.force);

    const rpcResult = await callMiseMcpTool(
      'mise_install',
      singleTool ? { tool: singleTool, force } : { force },
      25000
    );

    // Also fetch updated inventory via mise_list
    const listResult = await callMiseMcpTool('mise_list', { json: true }, 10000);

    return json({
      success: rpcResult.success,
      transport: 'stdio JSON-RPC 2.0 (mcp-servers/mise-mcp/index.js)',
      command: singleTool ? `mise install ${singleTool}` : 'mise install',
      stdout: rpcResult.text,
      inventory: listResult.parsed ?? listResult.text,
      durationMs: rpcResult.durationMs,
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    return json(
      {
        success: false,
        error: err.message || 'Failed to invoke mise-mcp install'
      },
      { status: 500 }
    );
  }
};
