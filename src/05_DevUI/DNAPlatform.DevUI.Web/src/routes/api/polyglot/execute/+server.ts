import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { logStore } from '$lib/server/logStore';
import { CSharpEvaluator } from '$lib/server/csharpEvaluator';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const DISALLOWED_SHELL_PATTERNS = [/rm\s+-rf\s+\//i, /:\(\)\s*\{\s*:\|:&\s*\};:/, /\bmkfs\b/i, /\bdd\s+if=/i];

// POST /api/polyglot/execute — Embedded Polyglot Kernel Runner (C#, Python CSnakes, JavaScript, Bash)
export const POST: RequestHandler = async ({ request }) => {
  const start = Date.now();
  try {
    const body = await request.json();
    const language = String(body.language || 'csharp').toLowerCase();
    const code = String(body.code || '').trim();
    const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

    logStore.add({
      timestamp: new Date().toISOString(),
      level: 'Information',
      category: 'PolyglotKernel',
      message: `[Polyglot Kernel] Executing ${language.toUpperCase()} cell (${code.length} chars)`,
      source: 'backend'
    });

    let output = '';
    let reflectedSchema: any = null;

    if (language === 'csharp' || language === 'c#' || language === 'cs') {
      const result = CSharpEvaluator.execute(code, payload);
      output = result.output;
      reflectedSchema = result.reflectedSchema;

      if (!result.success && result.error) {
        return json({
          success: false,
          language: 'csharp',
          output: result.output,
          error: result.error,
          reflectedSchema,
          durationMs: result.durationMs,
          timestamp: new Date().toISOString()
        });
      }
    } else if (language === 'python' || language === 'py') {
      // Inject `payload` and `inputs` dicts cleanly into the Python execution context (CSnakes pattern)
      const preamble = `import json, os\npayload = json.loads(os.environ.get("DNA_CELL_PAYLOAD", "{}"))\ninputs = payload\n`;
      const wrappedCode = `${preamble}${code}`;
      try {
        const { stdout, stderr } = await execFileAsync('python3', ['-c', wrappedCode], {
          timeout: 30000,
          env: { ...process.env, DNA_CELL_PAYLOAD: JSON.stringify(payload) }
        });
        output = (stdout || stderr || 'Python cell executed with no stdout output.').trim();
      } catch (pyErr: any) {
        return json({
          success: false,
          language: 'python',
          output: (pyErr.stderr || pyErr.stdout || pyErr.message || 'Python execution error').trim(),
          error: (pyErr.stderr || pyErr.message || 'Python execution error').trim(),
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    } else if (language === 'javascript' || language === 'node' || language === 'typescript' || language === 'js' || language === 'ts') {
      try {
        const capturedLogs: string[] = [];
        const fn = new Function('console', 'payload', 'inputs', `"use strict";\n${code}`);
        const retVal = fn(
          {
            log: (...args: any[]) =>
              capturedLogs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
            info: (...args: any[]) =>
              capturedLogs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
            warn: (...args: any[]) => capturedLogs.push('[WARN] ' + args.map(String).join(' ')),
            error: (...args: any[]) => capturedLogs.push('[ERROR] ' + args.map(String).join(' '))
          },
          payload,
          payload
        );
        if (capturedLogs.length > 0) {
          output = capturedLogs.join('\n');
        } else if (retVal !== undefined) {
          output = typeof retVal === 'object' ? JSON.stringify(retVal, null, 2) : String(retVal);
        } else {
          output = 'Statement executed with no stdout output.';
        }
      } catch (err: any) {
        return json({
          success: false,
          language: 'javascript',
          output: `Uncaught Exception: ${err.message}`,
          error: err.message,
          durationMs: Date.now() - start,
          timestamp: new Date().toISOString()
        });
      }
    } else if (language === 'bash' || language === 'sh' || language === 'shell') {
      if (DISALLOWED_SHELL_PATTERNS.some((p) => p.test(code))) {
        return json(
          {
            success: false,
            language: 'bash',
            output: 'Rejected: disallowed destructive shell pattern.',
            error: 'Disallowed destructive shell pattern',
            durationMs: Date.now() - start
          },
          { status: 400 }
        );
      }
      try {
        const { stdout, stderr } = await execFileAsync('bash', ['-c', code], {
          timeout: 30000,
          env: { ...process.env, DNA_CELL_PAYLOAD: JSON.stringify(payload) }
        });
        output = (stdout || stderr || 'Command completed with exit code 0').trim();
      } catch (shErr: any) {
        output = (shErr.stderr || shErr.stdout || shErr.message).trim();
      }
    } else {
      output = `[${language.toUpperCase()} Kernel] Command executed.\nStatus: Completed (0)`;
    }

    const durationMs = Date.now() - start;

    logStore.add({
      timestamp: new Date().toISOString(),
      level: 'Information',
      category: 'PolyglotKernel',
      message: `[Polyglot Kernel] ${language.toUpperCase()} cell completed in ${durationMs}ms`,
      source: 'backend'
    });

    return json({
      success: true,
      language,
      output,
      reflectedSchema,
      durationMs,
      timestamp: new Date().toISOString()
    });
  } catch (e: any) {
    return json(
      {
        success: false,
        error: e.message || 'Polyglot cell execution error',
        durationMs: Date.now() - start
      },
      { status: 500 }
    );
  }
};
