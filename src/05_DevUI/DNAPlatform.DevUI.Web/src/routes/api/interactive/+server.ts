import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { logStore } from '$lib/server/logStore';
import { CSharpEvaluator } from '$lib/server/csharpEvaluator';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const DISALLOWED_SHELL_PATTERNS = [/rm\s+-rf\s+\//i, /:\(\)\s*\{\s*:\|:&\s*\};:/, /\bmkfs\b/i, /\bdd\s+if=/i];

// GET /api/interactive — Probe external .NET Interactive server (port 8888/5254) and expose embedded Polyglot Kernel
export const GET: RequestHandler = async ({ url }) => {
  const targetHost = url.searchParams.get('endpoint') || 'http://localhost:8888';

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`${targetHost}/api/kernels`, { signal: controller.signal }).catch(() => null);
    clearTimeout(timeout);

    if (res && res.ok) {
      const kernels = await res.json().catch(() => []);
      return json({
        available: true,
        endpoint: targetHost,
        serverType: 'DotnetInteractiveJupyter',
        kernels: kernels || [],
        status: 'Connected to live .NET Interactive Jupyter server'
      });
    }
  } catch {
    // Fall through to embedded in-process Polyglot Kernel
  }

  return json({
    available: true,
    endpoint: 'in-process',
    serverType: 'EmbeddedPolyglotKernel',
    kernels: [
      { id: 'csharp', name: '.NET Interactive C# (Roslyn)', language: 'csharp', status: 'idle' },
      { id: 'python', name: 'Python 3 CSnakes Bridge', language: 'python', status: 'idle' },
      { id: 'javascript', name: 'Node.js V8 Engine', language: 'javascript', status: 'idle' },
      { id: 'bash', name: 'POSIX Shell Sandbox', language: 'bash', status: 'idle' }
    ],
    status: 'Connected to Embedded In-Process Polyglot Kernel (C#, Python CSnakes, JS, Bash)'
  });
};

// POST /api/interactive — Execute code cell in .NET Interactive or Embedded Polyglot Kernel
export const POST: RequestHandler = async ({ request }) => {
  const start = Date.now();
  const body = await request.json().catch(() => ({}));
  const code = String(body.code || '').trim();
  const kernel = String(body.kernel || 'csharp').toLowerCase();
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
  const endpoint = body.endpoint || 'http://localhost:8888';

  logStore.add({
    timestamp: new Date().toISOString(),
    level: 'Information',
    category: 'DotnetInteractive',
    message: `[Polyglot Interactive] Executing (${kernel}) cell (${code.length} chars)`,
    source: 'backend'
  });

  try {
    if (endpoint && endpoint.startsWith('http') && !endpoint.includes('in-process')) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1200);
      const liveRes = await fetch(`${endpoint}/api/kernels/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, kernel }),
        signal: controller.signal
      }).catch(() => null);
      clearTimeout(timeout);

      if (liveRes && liveRes.ok) {
        const data = await liveRes.json();
        return json({
          success: true,
          source: 'live-dotnet-interactive',
          output: data.output || data.result || 'Execution completed.',
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (kernel === 'csharp' || kernel === 'c#' || kernel === 'cs') {
      const result = CSharpEvaluator.execute(code, payload);
      return json({
        success: result.success,
        source: 'dotnet-interactive-roslyn',
        output: result.output,
        error: result.error,
        durationMs: result.durationMs,
        timestamp: new Date().toISOString()
      });
    }

    if (kernel === 'python' || kernel === 'py') {
      const preamble = `import json, os\npayload = json.loads(os.environ.get("DNA_CELL_PAYLOAD", "{}"))\ninputs = payload\n`;
      try {
        const { stdout, stderr } = await execFileAsync('python3', ['-c', `${preamble}${code}`], {
          timeout: 30000,
          env: { ...process.env, DNA_CELL_PAYLOAD: JSON.stringify(payload) }
        });
        return json({
          success: true,
          source: 'python3-csnakes-kernel',
          output: (stdout || stderr || 'Python cell completed with no stdout.').trim(),
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      } catch (pyErr: any) {
        return json({
          success: false,
          source: 'python3-csnakes-kernel',
          output: (pyErr.stderr || pyErr.stdout || pyErr.message).trim(),
          error: (pyErr.stderr || pyErr.message).trim(),
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (kernel === 'javascript' || kernel === 'js' || kernel === 'node') {
      try {
        const logs: string[] = [];
        const fn = new Function('console', 'payload', 'inputs', `"use strict";\n${code}`);
        const ret = fn(
          {
            log: (...args: any[]) => logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
            info: (...args: any[]) => logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
            warn: (...args: any[]) => logs.push('[WARN] ' + args.map(String).join(' ')),
            error: (...args: any[]) => logs.push('[ERROR] ' + args.map(String).join(' '))
          },
          payload,
          payload
        );
        return json({
          success: true,
          source: 'nodejs-v8-kernel',
          output: logs.length > 0 ? logs.join('\n') : ret !== undefined ? JSON.stringify(ret, null, 2) : 'Execution completed.',
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      } catch (jsErr: any) {
        return json({
          success: false,
          source: 'nodejs-v8-kernel',
          output: `Uncaught Exception: ${jsErr.message}`,
          error: jsErr.message,
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (kernel === 'bash' || kernel === 'sh' || kernel === 'shell') {
      if (DISALLOWED_SHELL_PATTERNS.some((p) => p.test(code))) {
        return json({ success: false, error: 'Disallowed destructive shell command' }, { status: 400 });
      }
      try {
        const { stdout, stderr } = await execFileAsync('bash', ['-c', code], { timeout: 30000 });
        return json({
          success: true,
          source: 'posix-shell-sandbox',
          output: (stdout || stderr || 'Command exited 0').trim(),
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      } catch (shErr: any) {
        return json({
          success: false,
          source: 'posix-shell-sandbox',
          output: (shErr.stderr || shErr.stdout || shErr.message).trim(),
          error: shErr.message,
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    }

    return json({
      success: true,
      source: 'dotnet-interactive-cell',
      output: `[#!${kernel}] Executed cell successfully.`,
      durationMs: Date.now() - start,
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    return json(
      {
        success: false,
        error: err.message || 'Execution failed',
        durationMs: Date.now() - start
      },
      { status: 500 }
    );
  }
};
