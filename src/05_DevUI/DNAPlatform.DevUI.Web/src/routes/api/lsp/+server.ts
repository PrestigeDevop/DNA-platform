import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logStore } from '$lib/server/logStore';

const execFileAsync = promisify(execFile);

export interface LspDiagnostic {
  severity: 1 | 2 | 3 | 4; // 1=Error, 2=Warning, 3=Info, 4=Hint
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  message: string;
  source: string;
  code?: string;
}

export interface LspCompletionItem {
  label: string;
  kind: 'Property' | 'Method' | 'Class' | 'Keyword' | 'Snippet' | 'Variable';
  detail: string;
  documentation: string;
  insertText: string;
}

export interface UpstreamFieldSchema {
  name: string;
  type: string;
  description?: string;
}

const DEFAULT_UPSTREAM_SCHEMA: UpstreamFieldSchema[] = [
  { name: 'sequence', type: 'DNA_Sequence', description: 'Upstream FASTA nucleotide sequence' },
  { name: 'gcPercentage', type: 'Float', description: 'Calculated GC content score (%)' },
  { name: 'selectedSpacer', type: 'String', description: '20-nt CRISPR guide RNA spacer' },
  { name: 'pamMotif', type: 'String', description: 'Selected PAM motif (NGG, NAG, NNGRRT)' },
  { name: 'offTargetRisk', type: 'Float', description: 'CSnakes GRCh38 off-target risk score' },
  { name: 'alignmentScore', type: 'Float', description: 'Needleman-Wunsch pairwise alignment score' }
];

function analyzeCSharpDiagnostics(code: string): LspDiagnostic[] {
  const diagnostics: LspDiagnostic[] = [];
  const lines = code.split('\n');

  let braceDepth = 0;
  let parenDepth = 0;
  const openBraceLines: number[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const raw = lines[idx];
    // Strip strings and single-line comments for bracket counting
    const stripped = raw.replace(/\$?"(?:\\.|[^"\\])*"/g, '""').replace(/\/\/.*$/, '');

    for (let c = 0; c < stripped.length; c++) {
      const ch = stripped[c];
      if (ch === '{') {
        braceDepth++;
        openBraceLines.push(lineNum);
      } else if (ch === '}') {
        braceDepth--;
        openBraceLines.pop();
        if (braceDepth < 0) {
          diagnostics.push({
            severity: 1,
            startLineNumber: lineNum,
            startColumn: c + 1,
            endLineNumber: lineNum,
            endColumn: c + 2,
            message: 'CS1513: Unexpected closing brace `}`',
            source: 'Roslyn-LSP',
            code: 'CS1513'
          });
          braceDepth = 0;
        }
      } else if (ch === '(') {
        parenDepth++;
      } else if (ch === ')') {
        parenDepth--;
        if (parenDepth < 0) {
          diagnostics.push({
            severity: 1,
            startLineNumber: lineNum,
            startColumn: c + 1,
            endLineNumber: lineNum,
            endColumn: c + 2,
            message: 'CS1026: Unexpected closing parenthesis `)`',
            source: 'Roslyn-LSP',
            code: 'CS1026'
          });
          parenDepth = 0;
        }
      }
    }

    const trimmed = stripped.trim();
    // Detect obvious JSON-in-C# hybrid mistakes like `"key": value,` outside strings
    if (/^""\s*:\s*/.test(trimmed)) {
      diagnostics.push({
        severity: 1,
        startLineNumber: lineNum,
        startColumn: 1,
        endLineNumber: lineNum,
        endColumn: raw.length + 1,
        message: 'CS1002: Raw JSON property syntax is not valid C#. Use Dictionary<string, object> or a typed record/class.',
        source: 'Roslyn-LSP',
        code: 'CS1002'
      });
    }

    // Missing semicolon check on simple statement lines
    if (
      trimmed.length > 0 &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('/*') &&
      !trimmed.startsWith('*') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith('[') &&
      !trimmed.endsWith(';') &&
      !trimmed.endsWith('{') &&
      !trimmed.endsWith('}') &&
      !trimmed.endsWith(',') &&
      !trimmed.endsWith('(') &&
      !trimmed.endsWith(')') &&
      !/^(?:public|private|protected|internal|namespace|class|record|enum|if|else|for|foreach|while|try|catch|finally|switch|case|default)\b/.test(trimmed) &&
      /\b(?:var|int|double|string|bool|return|Console\.WriteLine)\b/.test(trimmed)
    ) {
      diagnostics.push({
        severity: 1,
        startLineNumber: lineNum,
        startColumn: raw.length,
        endLineNumber: lineNum,
        endColumn: raw.length + 1,
        message: 'CS1002: ; expected',
        source: 'Roslyn-LSP',
        code: 'CS1002'
      });
    }
  }

  if (braceDepth > 0) {
    const ln = openBraceLines[openBraceLines.length - 1] || lines.length;
    diagnostics.push({
      severity: 1,
      startLineNumber: ln,
      startColumn: 1,
      endLineNumber: ln,
      endColumn: (lines[ln - 1]?.length || 1) + 1,
      message: `CS1513: } expected (${braceDepth} unclosed block${braceDepth > 1 ? 's' : ''})`,
      source: 'Roslyn-LSP',
      code: 'CS1513'
    });
  }

  if (parenDepth > 0) {
    diagnostics.push({
      severity: 1,
      startLineNumber: lines.length,
      startColumn: 1,
      endLineNumber: lines.length,
      endColumn: (lines[lines.length - 1]?.length || 1) + 1,
      message: 'CS1026: ) expected',
      source: 'Roslyn-LSP',
      code: 'CS1026'
    });
  }

  return diagnostics;
}

async function analyzePythonDiagnostics(code: string): Promise<LspDiagnostic[]> {
  if (!code.trim()) return [];
  try {
    const checker = `import ast, json, sys
src = sys.stdin.read()
try:
    ast.parse(src)
    print("[]")
except SyntaxError as e:
    print(json.dumps([{
        "severity": 1,
        "startLineNumber": e.lineno or 1,
        "startColumn": e.offset or 1,
        "endLineNumber": e.end_lineno or e.lineno or 1,
        "endColumn": (e.end_offset or (e.offset or 1) + 1),
        "message": f"SyntaxError: {e.msg}",
        "source": "Pyright-AST-LSP",
        "code": "PY001"
    }]))`;
    const procPromise = new Promise<string>((resolve) => {
      import('child_process').then(({ spawn }) => {
        const proc = spawn('python3', ['-c', checker]);
        let out = '';
        proc.stdout.on('data', (d) => (out += d.toString()));
        proc.on('close', () => resolve(out.trim()));
        proc.on('error', () => resolve('[]'));
        proc.stdin.write(code);
        proc.stdin.end();
      });
    });
    const raw = await procPromise;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function analyzeJavaScriptDiagnostics(code: string): LspDiagnostic[] {
  if (!code.trim()) return [];
  try {
    new Function('inputs', 'payload', 'console', `"use strict";\n${code}`);
    return [];
  } catch (err: any) {
    return [
      {
        severity: 1,
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 20,
        message: `JS SyntaxError: ${err.message}`,
        source: 'TS-V8-LSP',
        code: 'JS1001'
      }
    ];
  }
}

function buildCompletions(language: string, upstreamSchema: UpstreamFieldSchema[]): LspCompletionItem[] {
  const schema = upstreamSchema.length > 0 ? upstreamSchema : DEFAULT_UPSTREAM_SCHEMA;
  const lang = language.toLowerCase();

  const upstreamItems: LspCompletionItem[] = schema.map((f) => ({
    label: lang === 'python' ? `payload.get("${f.name}")` : `inputs.${f.name}`,
    kind: 'Property',
    detail: `[${f.type}] Upstream Node Variable`,
    documentation: f.description || `Injected upstream workflow variable (${f.type})`,
    insertText: lang === 'python' ? `payload.get("${f.name}", "")` : `inputs.${f.name}`
  }));

  if (lang === 'csharp' || lang === 'cs') {
    return [
      ...upstreamItems,
      {
        label: '[McpServer("...")]',
        kind: 'Snippet',
        detail: 'DNAPlatform.Core.Attributes.McpServerAttribute',
        documentation: 'Expose class as a native MCP server module',
        insertText: '[McpServer("dna-genomics", Version = "1.0.0")]'
      },
      {
        label: '[McpTool("...", "...")]',
        kind: 'Snippet',
        detail: 'DNAPlatform.Core.Attributes.McpToolAttribute',
        documentation: 'Expose method as an executable MCP tool for Agents',
        insertText: '[McpTool("calculate_gc_skew", "Calculates GC content and GC skew")]'
      },
      {
        label: '[McpParameter("...")]',
        kind: 'Snippet',
        detail: 'DNAPlatform.Core.Attributes.McpParameterAttribute',
        documentation: 'Annotate MCP tool parameter for JSON Schema generation',
        insertText: '[McpParameter("Nucleotide sequence (A, C, G, T, N)", Required = true)]'
      },
      {
        label: '[Range(0.0, 1.0)]',
        kind: 'Snippet',
        detail: 'DNAPlatform.Core.Attributes.RangeAttribute',
        documentation: 'Render a Unity-style Inspector slider control',
        insertText: '[Range(0.01, 0.10)]'
      },
      {
        label: 'DnaSequence',
        kind: 'Class',
        detail: 'DNAPlatform.Core.DnaSequence',
        documentation: 'Biological sequence primitive (CalculateGc, CalculateGcSkew, ReverseComplement)',
        insertText: 'new DnaSequence(sequence)'
      },
      {
        label: 'NeedlemanWunschAligner.Align',
        kind: 'Method',
        detail: 'NeedlemanWunschAligner.Align(seq1, seq2)',
        documentation: 'Global pairwise sequence alignment returning Score & IdentityPercentage',
        insertText: 'NeedlemanWunschAligner.Align(seq1, seq2)'
      },
      {
        label: 'Console.WriteLine',
        kind: 'Method',
        detail: 'System.Console.WriteLine(string)',
        documentation: 'Emit line to Polyglot Kernel stdout',
        insertText: 'Console.WriteLine($"${1:output}");'
      },
      {
        label: 'DateTime.UtcNow',
        kind: 'Property',
        detail: 'System.DateTime.UtcNow',
        documentation: 'High-precision .NET Core UTC timestamp provider',
        insertText: 'DateTime.UtcNow.ToString("O")'
      }
    ];
  }

  if (lang === 'python' || lang === 'py') {
    return [
      ...upstreamItems,
      {
        label: '@tool',
        kind: 'Snippet',
        detail: 'CSnakes MCP Tool Decorator',
        documentation: 'Expose Python function as an MCP tool',
        insertText: '@tool(name="analyze_seq", description="Analyze DNA sequence")'
      },
      {
        label: 'payload.get',
        kind: 'Method',
        detail: 'dict.get(key, default)',
        documentation: 'Read injected upstream JSON workflow payload',
        insertText: 'payload.get("sequence", "ATGGTGCACCTGACTCCTG")'
      },
      {
        label: 'Bio.Seq',
        kind: 'Class',
        detail: 'BioPython Seq primitive',
        documentation: 'CSnakes BioPython sequence object',
        insertText: 'from Bio.Seq import Seq'
      }
    ];
  }

  return [
    ...upstreamItems,
    {
      label: 'inputs',
      kind: 'Variable',
      detail: 'Record<string, any> Upstream Node Outputs',
      documentation: 'Contextual upstream outputs injected from connected DAG nodes',
      insertText: 'inputs'
    },
    {
      label: 'console.log',
      kind: 'Method',
      detail: 'Console.log(...args)',
      documentation: 'Write formatted output to the Polyglot Kernel cell',
      insertText: 'console.log('
    }
  ];
}

// GET /api/lsp — Language Server Protocol Capabilities Discovery
export const GET: RequestHandler = async () => {
  return json({
    protocol: 'LSP',
    jsonrpc: '2.0',
    serverName: 'DeNovoAutomata Polyglot LSP Bridge',
    version: '1.0.0',
    supportedLanguages: ['csharp', 'python', 'javascript', 'typescript'],
    capabilities: {
      textDocumentSync: 1,
      diagnosticProvider: true,
      completionProvider: {
        triggerCharacters: ['.', '[', '"', '@']
      },
      upstreamSchemaInjection: true
    },
    defaultUpstreamSchema: DEFAULT_UPSTREAM_SCHEMA
  });
};

// POST /api/lsp — JSON-RPC 2.0 Language Server Protocol Dispatcher
export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await request.json();
    const id = body.id ?? 1;
    const method = String(body.method || '');
    const params = body.params || {};

    if (method === 'initialize') {
      return json({
        jsonrpc: '2.0',
        id,
        result: {
          capabilities: {
            textDocumentSync: 1,
            diagnosticProvider: true,
            completionProvider: { triggerCharacters: ['.', '[', '@'] }
          },
          serverInfo: {
            name: 'DeNovoAutomata-LSP-Bridge',
            version: '1.0.0'
          }
        }
      });
    }

    if (method === 'textDocument/didChange' || method === 'textDocument/diagnostic') {
      const language = String(params.languageId || params.language || 'csharp').toLowerCase();
      const text = String(params.text || params.code || '');

      let diagnostics: LspDiagnostic[] = [];
      if (language === 'csharp' || language === 'cs') {
        diagnostics = analyzeCSharpDiagnostics(text);
      } else if (language === 'python' || language === 'py') {
        diagnostics = await analyzePythonDiagnostics(text);
      } else if (language === 'javascript' || language === 'js' || language === 'typescript' || language === 'ts') {
        diagnostics = analyzeJavaScriptDiagnostics(text);
      }

      return json({
        jsonrpc: '2.0',
        id,
        result: {
          method: 'textDocument/publishDiagnostics',
          languageId: language,
          diagnostics
        }
      });
    }

    if (method === 'textDocument/completion') {
      const language = String(params.languageId || params.language || 'csharp').toLowerCase();
      const upstreamSchema: UpstreamFieldSchema[] = Array.isArray(params.upstreamSchema)
        ? params.upstreamSchema
        : DEFAULT_UPSTREAM_SCHEMA;

      const items = buildCompletions(language, upstreamSchema);
      return json({
        jsonrpc: '2.0',
        id,
        result: {
          isIncomplete: false,
          items
        }
      });
    }

    logStore.add({
      timestamp: new Date().toISOString(),
      level: 'Warning',
      category: 'LSP',
      message: `[LSP] Unknown JSON-RPC method: ${method}`,
      source: 'backend'
    });

    return json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  } catch (err: any) {
    return json(
      {
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32700, message: err.message || 'LSP parse error' }
      },
      { status: 400 }
    );
  }
};
