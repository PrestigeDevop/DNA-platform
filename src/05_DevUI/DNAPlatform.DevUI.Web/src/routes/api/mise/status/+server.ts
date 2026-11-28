import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { callMiseMcpTool, invokeMiseMcpRpc } from '$lib/server/mcp/miseClient';
import { execSync } from 'child_process';

// GET /api/mise/status — Query mise CLI and live mcp-servers/mise-mcp stdio JSON-RPC server
export const GET: RequestHandler = async () => {
  let version = 'not installed';
  let miseInstalled = false;
  try {
    version = execSync('mise --version 2>/dev/null', { encoding: 'utf8' }).trim();
    miseInstalled = Boolean(version);
  } catch {
    miseInstalled = false;
  }

  const toolsRpc = await invokeMiseMcpRpc('tools/list', {}, 8000);
  const listRes = miseInstalled ? await callMiseMcpTool('mise_list', { json: true }, 10000) : null;

  return json({
    success: true,
    miseInstalled,
    version,
    mcpServer: {
      transport: 'stdio JSON-RPC 2.0',
      script: toolsRpc.serverPath,
      reachable: !toolsRpc.error,
      toolsCount: toolsRpc.result?.tools?.length || 0,
      tools: (toolsRpc.result?.tools || []).map((t: any) => t.name)
    },
    inventory: listRes?.parsed ?? listRes?.text ?? null,
    timestamp: new Date().toISOString()
  });
};
