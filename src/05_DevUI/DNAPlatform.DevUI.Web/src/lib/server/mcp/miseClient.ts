/**
 * Genuine stdio JSON-RPC 2.0 Client for mcp-servers/mise-mcp/index.js
 *
 * Implements the architecture.md Section 2.3 requirement:
 * "The backend communicates with mcp-servers/mise-mcp/index.js over stdio JSON-RPC."
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { logStore } from '$lib/server/logStore';

export interface MiseRpcResult {
  success: boolean;
  tool: string;
  text: string;
  parsed?: any;
  isError?: boolean;
  durationMs: number;
  serverPath: string;
}

export function resolveRepoRoot(): string {
  const candidates = [
    process.cwd(),
    path.resolve(process.cwd(), '../../..'),
    '/app/applet'
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'mcp-servers', 'mise-mcp', 'index.js'))) {
      return dir;
    }
  }
  return process.cwd();
}

/**
 * Sends a single JSON-RPC 2.0 request to mcp-servers/mise-mcp/index.js over stdio
 * and parses the matching response frame.
 */
export async function invokeMiseMcpRpc(
  method: 'tools/list' | 'tools/call',
  params: Record<string, any> = {},
  timeoutMs = 20000
): Promise<{ result?: any; error?: any; durationMs: number; serverPath: string }> {
  const start = Date.now();
  const repoRoot = resolveRepoRoot();
  const serverPath = path.join(repoRoot, 'mcp-servers', 'mise-mcp', 'index.js');

  if (!fs.existsSync(serverPath)) {
    return {
      error: { code: -32000, message: `mise-mcp server script not found at ${serverPath}` },
      durationMs: Date.now() - start,
      serverPath
    };
  }

  return new Promise((resolve) => {
    const reqId = Date.now();
    const proc = spawn(process.execPath, [serverPath], {
      cwd: repoRoot,
      env: { ...process.env, NO_COLOR: '1', MISE_YES: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { proc.kill('SIGTERM'); } catch { /* ignore */ }
        resolve({
          error: { code: -32001, message: `mise-mcp stdio RPC timed out after ${timeoutMs}ms` },
          durationMs: Date.now() - start,
          serverPath
        });
      }
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.id === reqId && !settled) {
            settled = true;
            clearTimeout(timer);
            try { proc.kill('SIGTERM'); } catch { /* ignore */ }
            resolve({
              result: msg.result,
              error: msg.error,
              durationMs: Date.now() - start,
              serverPath
            });
          }
        } catch {
          // Wait for complete JSON line
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.on('close', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          error: { code: -32002, message: stderrBuf.trim() || 'mise-mcp exited before replying' },
          durationMs: Date.now() - start,
          serverPath
        });
      }
    });

    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          error: { code: -32003, message: err.message },
          durationMs: Date.now() - start,
          serverPath
        });
      }
    });

    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id: reqId,
      method,
      params
    });
    proc.stdin.write(payload + '\n');
    proc.stdin.end();
  });
}

export async function callMiseMcpTool(
  toolName: 'mise_list' | 'mise_current' | 'mise_install' | 'mise_doctor' | 'mise_plugins' | 'mise_run',
  args: Record<string, any> = {},
  timeoutMs = 25000
): Promise<MiseRpcResult> {
  logStore.add({
    timestamp: new Date().toISOString(),
    level: 'Information',
    category: 'MiseMCP',
    message: `[mise-mcp stdio] tools/call -> ${toolName}(${JSON.stringify(args)})`,
    source: 'backend'
  });

  const rpc = await invokeMiseMcpRpc('tools/call', { name: toolName, arguments: args }, timeoutMs);
  if (rpc.error) {
    return {
      success: false,
      tool: toolName,
      text: rpc.error.message || JSON.stringify(rpc.error),
      isError: true,
      durationMs: rpc.durationMs,
      serverPath: rpc.serverPath
    };
  }

  const text = rpc.result?.content?.[0]?.text || '';
  const isError = Boolean(rpc.result?.isError);
  let parsed: any = undefined;
  try {
    if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
      parsed = JSON.parse(text);
    }
  } catch {
    // plain text output
  }

  return {
    success: !isError,
    tool: toolName,
    text,
    parsed,
    isError,
    durationMs: rpc.durationMs,
    serverPath: rpc.serverPath
  };
}
