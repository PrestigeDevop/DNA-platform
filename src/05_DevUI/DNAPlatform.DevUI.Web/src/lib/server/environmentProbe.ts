import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { invokeMiseMcpRpc, resolveRepoRoot } from '$lib/server/mcp/miseClient';

const execFileAsync = promisify(execFile);

export interface RuntimeStatus {
  id: string;
  name: string;
  requestedVersion: string;
  resolvedVersion: string | null;
  installed: boolean;
  active: boolean;
  source: string;
  status: 'green' | 'yellow' | 'red';
  message: string;
}

async function probeBinary(cmd: string, args: string[], cwd: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      timeout: 5000,
      env: { ...process.env, PATH: `${process.env.PATH || ''}:/usr/local/bin:/root/.local/bin` }
    });
    const out = (stdout || stderr || '').trim().split('\n')[0]?.trim();
    return out || null;
  } catch {
    return null;
  }
}

export async function probeHostEnvironment(verified = false) {
  const projectRoot = resolveRepoRoot();

  const [nodeVer, pythonVer, dotnetVer, miseVer] = await Promise.all([
    Promise.resolve(process.version),
    probeBinary('python3', ['--version'], projectRoot),
    probeBinary('dotnet', ['--version'], projectRoot),
    probeBinary('mise', ['--version'], projectRoot)
  ]);

  let miseMcpHealthy = false;
  let miseMcpTools: string[] = [];
  let miseMcpError: string | null = null;

  try {
    const rpc = await invokeMiseMcpRpc('tools/list');
    const tools = rpc.result?.tools;
    if (Array.isArray(tools) && tools.length > 0) {
      miseMcpHealthy = true;
      miseMcpTools = tools.map((t: any) => t.name);
    }
  } catch (err: any) {
    miseMcpError = err?.message || 'mise-mcp stdio bridge unreachable';
  }

  const miseTomlPath = path.resolve(projectRoot, '.mise.toml');
  const hasMiseToml = fs.existsSync(miseTomlPath);

  const runtimes: RuntimeStatus[] = [
    {
      id: 'node',
      name: 'Node.js',
      requestedVersion: '22',
      resolvedVersion: nodeVer,
      installed: true,
      active: true,
      source: miseVer ? 'mise / host' : 'host-system',
      status: 'green',
      message: `Node.js runtime ${verified ? 'verified' : 'active'} (${nodeVer})`
    },
    {
      id: 'python',
      name: 'Python 3 (CSnakes)',
      requestedVersion: '3.12',
      resolvedVersion: pythonVer ? pythonVer.replace(/^Python\s+/i, '') : null,
      installed: Boolean(pythonVer),
      active: Boolean(pythonVer),
      source: pythonVer ? 'host-system' : 'missing',
      status: pythonVer ? 'green' : 'yellow',
      message: pythonVer ? `${pythonVer} ready for CSnakes polyglot execution` : 'Python 3 not detected on PATH'
    },
    {
      id: 'dotnet',
      name: '.NET SDK / Roslyn',
      requestedVersion: '8.0',
      resolvedVersion: dotnetVer,
      installed: Boolean(dotnetVer),
      active: true,
      source: dotnetVer ? 'host-sdk' : 'in-process-evaluator',
      status: dotnetVer ? 'green' : 'yellow',
      message: dotnetVer
        ? `.NET SDK ${dotnetVer} active`
        : 'Host dotnet CLI unavailable — In-Process C# Roslyn Evaluator active'
    },
    {
      id: 'mise',
      name: 'mise Polyglot Manager',
      requestedVersion: 'latest',
      resolvedVersion: miseVer,
      installed: Boolean(miseVer),
      active: Boolean(miseVer),
      source: miseVer ? '/usr/local/bin/mise' : 'not-installed',
      status: miseVer ? 'green' : 'yellow',
      message: miseVer
        ? `mise ${miseVer} (${hasMiseToml ? '.mise.toml detected' : 'ready'})`
        : 'mise binary not installed; mise-mcp falls back to host runtimes'
    }
  ];

  const overallStatus = runtimes.every((r) => r.status === 'green')
    ? 'green'
    : runtimes.some((r) => r.status === 'red')
      ? 'red'
      : 'green';

  return {
    name: 'DNA Platform',
    projectRoot,
    miseInstalled: Boolean(miseVer),
    miseVersion: miseVer,
    miseTomlPresent: hasMiseToml,
    miseMcp: {
      status: miseMcpHealthy ? 'online' : 'degraded',
      transport: 'stdio JSON-RPC 2.0',
      serverScript: 'mcp-servers/mise-mcp/index.js',
      tools: miseMcpTools,
      error: miseMcpError
    },
    experimentalEnabled: true,
    overallStatus,
    runtimes,
    tasks: [
      { name: 'bootstrap', description: 'Install .NET, Python, and SvelteKit dependencies' },
      { name: 'dev', description: 'Start Vite/SvelteKit DevUI on port 3000' },
      { name: 'build', description: 'Compile production bundle' },
      { name: 'test', description: 'Run DNA Platform end-to-end verification suite' }
    ],
    checkedAt: new Date().toISOString()
  };
}
