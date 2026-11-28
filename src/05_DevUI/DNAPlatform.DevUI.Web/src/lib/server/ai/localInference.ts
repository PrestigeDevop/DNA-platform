import { mcpRegistry } from '$lib/server/mcp/registry';
import { skillRegistry } from '$lib/server/skills/registry';
import { logStore } from '$lib/server/logStore';
import {
  localModelRegistry,
  resolveSafeEnvSecret,
  validateModelEndpoint,
  type LocalModelConfig
} from './modelRegistry';

export interface ChatAttachment {
  type: 'image' | 'fasta' | 'file';
  name: string;
  data: string;
  mimeType?: string;
  size?: number;
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: ChatAttachment[];
}

export interface ExecutedToolCall {
  toolName: string;
  serverId?: string;
  arguments: Record<string, any>;
  result: any;
  durationMs: number;
}

export interface AgentChatParams {
  agentId: string;
  agentName: string;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  messages?: ChatTurnMessage[];
  availableTools?: string[];
  attachments?: ChatAttachment[];
  endpoint?: string;
}

export interface StreamCallbacks {
  onStatus?: (stage: string, detail?: string) => void;
  onToolCall?: (tool: ExecutedToolCall) => void;
  onDelta?: (text: string) => void;
}

export interface AgentChatResult {
  model: string;
  provider: string;
  response: string;
  toolCalls: ExecutedToolCall[];
  durationMs: number;
  endpointUsed: string;
}

interface ResolvedToolBinding {
  fnName: string;
  displayName: string;
  serverId?: string;
  toolName: string;
  kind: 'mcp' | 'skill';
  openAiTool: {
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: Record<string, any>;
    };
  };
}

function sanitizeFunctionName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^[^a-zA-Z_]+/, 'fn_');
  return cleaned.slice(0, 63) || 'mcp_tool';
}

function buildOpenAiToolBindings(requestedTools?: string[]): ResolvedToolBinding[] {
  const bindings: ResolvedToolBinding[] = [];
  const seenNames = new Set<string>();
  const servers = mcpRegistry.listServers().filter((s) => s.enabled !== false);

  const filterSet =
    Array.isArray(requestedTools) && requestedTools.length > 0
      ? new Set(requestedTools.map((t) => t.toLowerCase()))
      : null;

  const isAllowed = (serverId: string, toolName: string): boolean => {
    if (!filterSet) return true;
    const full = `${serverId}/${toolName}`.toLowerCase();
    return (
      filterSet.has(full) ||
      filterSet.has(toolName.toLowerCase()) ||
      filterSet.has(serverId.toLowerCase())
    );
  };

  for (const server of servers) {
    for (const tool of server.tools) {
      if (tool.enabled === false) continue;
      if (!isAllowed(server.serverId, tool.name)) continue;

      const fullDisplay = `${server.serverId}/${tool.name}`;
      let fnName = sanitizeFunctionName(`${server.serverId}__${tool.name}`);
      if (seenNames.has(fnName)) {
        fnName = sanitizeFunctionName(`${fnName}_${bindings.length}`);
      }
      seenNames.add(fnName);

      const schema =
        tool.inputSchema && typeof tool.inputSchema === 'object'
          ? tool.inputSchema
          : { type: 'object', properties: {} };

      bindings.push({
        fnName,
        displayName: fullDisplay,
        serverId: server.serverId,
        toolName: tool.name,
        kind: 'mcp',
        openAiTool: {
          type: 'function',
          function: {
            name: fnName,
            description: `[MCP ${server.name}] ${tool.description || tool.name}`,
            parameters: schema
          }
        }
      });
    }
  }

  if (!filterSet || filterSet.has('sequence-aligner')) {
    const fnName = 'skill__sequence_aligner';
    if (!seenNames.has(fnName)) {
      seenNames.add(fnName);
      bindings.push({
        fnName,
        displayName: 'sequence-aligner',
        toolName: 'sequence-aligner',
        kind: 'skill',
        openAiTool: {
          type: 'function',
          function: {
            name: fnName,
            description:
              'Perform global Needleman-Wunsch pairwise DNA sequence alignment between two sequences.',
            parameters: {
              type: 'object',
              properties: {
                sequence1: { type: 'string', description: "First DNA sequence (5' -> 3')" },
                sequence2: { type: 'string', description: "Second reference DNA sequence (5' -> 3')" }
              },
              required: ['sequence1', 'sequence2']
            }
          }
        }
      });
    }
  }

  return bindings;
}

async function executeBinding(
  binding: ResolvedToolBinding,
  args: Record<string, any>
): Promise<ExecutedToolCall> {
  const start = Date.now();
  let result: any;
  try {
    if (binding.kind === 'mcp' && binding.serverId) {
      result = await mcpRegistry.callTool(binding.serverId, binding.toolName, args || {});
    } else {
      const skillRes = await skillRegistry.executeSkill(binding.toolName, args || {});
      result = skillRes.data ?? skillRes;
    }
  } catch (err: any) {
    result = { error: err?.message || 'Tool execution failed' };
  }
  return {
    toolName: binding.displayName,
    serverId: binding.serverId,
    arguments: args || {},
    result,
    durationMs: Math.max(1, Date.now() - start)
  };
}

function buildOpenAiMessages(
  params: AgentChatParams,
  bindings: ResolvedToolBinding[]
): Array<Record<string, any>> {
  const systemText = [
    params.systemPrompt ||
      'You are an expert computational biologist and AI software engineer inside DNA Platform.',
    `Agent Name: ${params.agentName}.`,
    bindings.length > 0
      ? `You have live MCP tools (${bindings.map((b) => b.displayName).join(', ')}). Invoke tools when computation or live system data is needed; answer directly in clean Markdown.`
      : 'Respond directly and conversationally in clean Markdown.'
  ].join('\n');

  const out: Array<Record<string, any>> = [{ role: 'system', content: systemText }];

  const history = Array.isArray(params.messages) ? params.messages : [];
  const trimmed =
    history.length > 0 &&
    history[history.length - 1].role === 'user' &&
    history[history.length - 1].content.trim() === params.userPrompt.trim()
      ? history.slice(0, -1)
      : history;

  for (const m of trimmed.slice(-14)) {
    if (m.role === 'system') continue;
    if (!m.content && (!m.attachments || m.attachments.length === 0)) continue;
    out.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content || ''
    });
  }

  const attachments = params.attachments || [];
  const hasImages = attachments.some((a) => a.type === 'image' || a.mimeType?.startsWith('image/'));

  if (hasImages) {
    const contentParts: any[] = [];
    for (const att of attachments) {
      if (att.type === 'image' || att.mimeType?.startsWith('image/')) {
        const url = att.data.startsWith('data:')
          ? att.data
          : `data:${att.mimeType || 'image/png'};base64,${att.data}`;
        contentParts.push({ type: 'image_url', image_url: { url } });
      } else if (att.data) {
        contentParts.push({
          type: 'text',
          text: `[Attached file: ${att.name}]\n\`\`\`\n${att.data.slice(0, 12000)}\n\`\`\``
        });
      }
    }
    if (params.userPrompt.trim()) {
      contentParts.push({ type: 'text', text: params.userPrompt });
    }
    out.push({ role: 'user', content: contentParts });
  } else {
    const filePrefix = attachments
      .filter((a) => a.data)
      .map((a) => `[Attached file: ${a.name}]\n\`\`\`\n${a.data.slice(0, 12000)}\n\`\`\``)
      .join('\n\n');
    const combined = [filePrefix, params.userPrompt].filter(Boolean).join('\n\n');
    out.push({ role: 'user', content: combined });
  }

  return out;
}

async function streamOpenAiCompatibleLocal(
  modelConfig: LocalModelConfig,
  params: AgentChatParams,
  callbacks?: StreamCallbacks
): Promise<AgentChatResult> {
  const start = Date.now();
  const validation = validateModelEndpoint(modelConfig.endpoint);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid model endpoint');
  }

  const base = modelConfig.endpoint.replace(/\/$/, '');
  const targetUrl = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const secret = resolveSafeEnvSecret(modelConfig.apiKeyEnvVar);

  const bindings = modelConfig.supportsTools ? buildOpenAiToolBindings(params.availableTools) : [];
  const bindingMap = new Map(bindings.map((b) => [b.fnName, b]));
  const openAiMessages = buildOpenAiMessages(params, bindings);
  const executedTools: ExecutedToolCall[] = [];
  let accumulatedText = '';
  let includeTools = bindings.length > 0;

  logStore.add({
    timestamp: new Date().toISOString(),
    level: 'Information',
    category: 'LocalInference',
    message: `[${params.agentName}] Streaming via ${modelConfig.provider} (${modelConfig.modelId}) at ${targetUrl}`,
    source: 'backend'
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (secret) {
    headers['Authorization'] = `Bearer ${secret}`;
    headers['api-key'] = secret;
  }

  for (let round = 0; round < 4; round++) {
    callbacks?.onStatus?.(
      round === 0 ? 'thinking' : 'streaming',
      `${modelConfig.name} (${modelConfig.modelId})`
    );

    const requestBody: Record<string, any> = {
      model: modelConfig.modelId,
      messages: openAiMessages,
      stream: modelConfig.supportsStreaming !== false,
      max_tokens: modelConfig.maxTokens || 2048
    };
    if (includeTools && bindings.length > 0) {
      requestBody.tools = bindings.map((b) => b.openAiTool);
      requestBody.tool_choice = 'auto';
    }

    let res: Response;
    try {
      res = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(45000)
      });
    } catch {
      throw new Error(
        `Could not reach local server "${modelConfig.name}" at ${modelConfig.endpoint}. Start ${modelConfig.provider} locally or switch to "Copilot In-Process Local".`
      );
    }

    if (res.status === 400 && includeTools) {
      includeTools = false;
      round--;
      continue;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Local server ${modelConfig.name} returned HTTP ${res.status}: ${errText.slice(0, 220)}`
      );
    }

    const contentType = res.headers.get('content-type') || '';
    const roundToolCalls: Array<{ id: string; name: string; argumentsText: string }> = [];
    let roundContent = '';

    if (contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const toolMap = new Map<number, { id: string; name: string; argumentsText: string }>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta;
            if (!delta) continue;

            if (typeof delta.content === 'string' && delta.content.length > 0) {
              roundContent += delta.content;
              accumulatedText += delta.content;
              callbacks?.onDelta?.(delta.content);
            }

            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = typeof tc.index === 'number' ? tc.index : 0;
                const entry = toolMap.get(idx) || {
                  id: tc.id || `call_${round}_${idx}`,
                  name: '',
                  argumentsText: ''
                };
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
                if (tc.function?.arguments) entry.argumentsText += tc.function.arguments;
                toolMap.set(idx, entry);
              }
            }
          } catch {
            // Skip malformed SSE line
          }
        }
      }

      for (const entry of toolMap.values()) {
        if (entry.name) roundToolCalls.push(entry);
      }
    } else {
      const data: any = await res.json();
      const message = data.choices?.[0]?.message;
      const text = message?.content || '';
      if (text) {
        roundContent = text;
        accumulatedText += text;
        callbacks?.onDelta?.(text);
      }
      if (Array.isArray(message?.tool_calls)) {
        for (const tc of message.tool_calls) {
          roundToolCalls.push({
            id: tc.id || `call_${round}`,
            name: tc.function?.name || '',
            argumentsText:
              typeof tc.function?.arguments === 'string'
                ? tc.function.arguments
                : JSON.stringify(tc.function?.arguments || {})
          });
        }
      }
    }

    if (roundToolCalls.length === 0) break;

    openAiMessages.push({
      role: 'assistant',
      content: roundContent || null,
      tool_calls: roundToolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.argumentsText || '{}' }
      }))
    });

    for (const tc of roundToolCalls) {
      const binding = bindingMap.get(tc.name);
      callbacks?.onStatus?.('tool_call', binding?.displayName || tc.name);
      let parsedArgs: Record<string, any> = {};
      try {
        parsedArgs = tc.argumentsText ? JSON.parse(tc.argumentsText) : {};
      } catch {
        parsedArgs = {};
      }

      const execRecord = binding
        ? await executeBinding(binding, parsedArgs)
        : {
            toolName: tc.name,
            arguments: parsedArgs,
            result: { error: `Unknown MCP tool: ${tc.name}` },
            durationMs: 1
          };

      executedTools.push(execRecord);
      callbacks?.onToolCall?.(execRecord);

      openAiMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(execRecord.result)
      });
    }
  }

  return {
    model: modelConfig.modelId,
    provider: modelConfig.provider,
    response: accumulatedText.trim() || 'Completed.',
    toolCalls: executedTools,
    durationMs: Date.now() - start,
    endpointUsed: targetUrl
  };
}

// ============================================================================
// Built-In Zero-Dependency Local Copilot + Live MCP Engine
// ============================================================================

function extractDnaSequences(text: string): string[] {
  const cleaned = text.replace(/^>.*$/gm, ' ');
  const matches = cleaned.match(/\b[ACGTUacgtu]{8,}\b/g) || [];
  return Array.from(new Set(matches.map((s) => s.toUpperCase())));
}

async function streamTextChunks(text: string, onDelta?: (chunk: string) => void) {
  if (!onDelta || !text) return;
  const words = text.split(/(\s+)/);
  let buffer = '';
  for (let i = 0; i < words.length; i++) {
    buffer += words[i];
    if (buffer.length >= 20 || i === words.length - 1) {
      onDelta(buffer);
      buffer = '';
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

async function runInProcessLocalChat(
  modelConfig: LocalModelConfig,
  params: AgentChatParams,
  callbacks?: StreamCallbacks
): Promise<AgentChatResult> {
  const start = Date.now();
  const prompt = (params.userPrompt || '').trim();
  const lower = prompt.toLowerCase();
  const attachments = params.attachments || [];

  callbacks?.onStatus?.('thinking', modelConfig.name);

  const attText = attachments
    .filter((a) => a.type !== 'image' && a.data)
    .map((a) => a.data)
    .join('\n');
  const combinedText = `${prompt}\n${attText}`;
  const sequences = extractDnaSequences(combinedText);

  const allowedSet =
    Array.isArray(params.availableTools) && params.availableTools.length > 0
      ? new Set(params.availableTools.map((t) => t.toLowerCase()))
      : null;

  const canUse = (serverId: string, toolName: string): boolean => {
    if (!allowedSet) return true;
    return (
      allowedSet.has(`${serverId}/${toolName}`.toLowerCase()) ||
      allowedSet.has(toolName.toLowerCase()) ||
      allowedSet.has(serverId.toLowerCase())
    );
  };

  const executedTools: ExecutedToolCall[] = [];

  const invokeMcp = async (
    serverId: string,
    toolName: string,
    args: Record<string, any>
  ): Promise<ExecutedToolCall | null> => {
    if (!canUse(serverId, toolName)) return null;
    const displayName = `${serverId}/${toolName}`;
    callbacks?.onStatus?.('tool_call', displayName);
    const t0 = Date.now();
    let result: any;
    try {
      result = await mcpRegistry.callTool(serverId, toolName, args);
    } catch (err: any) {
      result = { error: err?.message || 'MCP execution failed' };
    }
    const rec: ExecutedToolCall = {
      toolName: displayName,
      serverId,
      arguments: args,
      result,
      durationMs: Math.max(1, Date.now() - t0)
    };
    executedTools.push(rec);
    callbacks?.onToolCall?.(rec);
    return rec;
  };

  const invokeSkill = async (
    skillId: string,
    args: Record<string, any>
  ): Promise<ExecutedToolCall | null> => {
    if (allowedSet && !allowedSet.has(skillId.toLowerCase())) return null;
    callbacks?.onStatus?.('tool_call', skillId);
    const t0 = Date.now();
    let result: any;
    try {
      const res = await skillRegistry.executeSkill(skillId, args);
      result = res.data ?? res;
    } catch (err: any) {
      result = { error: err?.message || 'Skill execution failed' };
    }
    const rec: ExecutedToolCall = {
      toolName: skillId,
      arguments: args,
      result,
      durationMs: Math.max(1, Date.now() - t0)
    };
    executedTools.push(rec);
    callbacks?.onToolCall?.(rec);
    return rec;
  };

  const sections: string[] = [];
  const wantsCrispr = /crispr|cas9|spacer|pam|grna|sgrna|guide\s*rna/i.test(lower);
  const wantsRevComp = /reverse[\s-]*complement|revcomp|complement/i.test(lower);
  const wantsGc = /\bgc\b|gc[\s-]*content|gc[\s-]*skew|melting|composition/i.test(lower);
  const wantsTranslate = /translat|protein|amino\s*acid|orf|codon|peptide/i.test(lower);
  const wantsAlign = /align|needleman|pairwise|similarity|identity|compare\s+two/i.test(lower);
  const wantsTime = /\btime\b|clock|utc|timestamp|date\s+now/i.test(lower);
  const wantsMise = /\bmise\b|runtime|toolchain|installed\s+tools|environment/i.test(lower);
  const wantsValidate = /validat|iupac|check\s+sequence/i.test(lower);

  const primarySeq = sequences[0];

  if (wantsCrispr && primarySeq) {
    const rec = await invokeMcp('crispr-cas9-optimizer', 'crispr_scan_spacers', {
      sequence: primarySeq,
      pam: 'NGG'
    });
    if (rec?.result && !rec.result.error) {
      const spacers = rec.result.spacers || rec.result.candidates || [];
      sections.push(
        `### CRISPR-Cas9 Spacer Scan (\`NGG\` PAM)\n` +
          `Scanned **${primarySeq.length} bp** via \`crispr-cas9-optimizer/crispr_scan_spacers\` and found **${spacers.length}** candidate guide${spacers.length === 1 ? '' : 's'}.`
      );
      if (spacers.length > 0) {
        const rows = spacers
          .slice(0, 6)
          .map(
            (s: any, idx: number) =>
              `| ${idx + 1} | \`${s.spacer || s.sequence || '—'}\` | \`${s.pam || 'NGG'}\` | ${s.gcContent ?? s.gc ?? '—'}% | ${s.onTargetScore ?? s.score ?? '—'} |`
          )
          .join('\n');
        sections.push(
          `| # | 20-nt Spacer | PAM | GC % | Score |\n| --- | --- | --- | --- | --- |\n${rows}`
        );
      }
    }
  }

  if (wantsRevComp && primarySeq) {
    const rec = await invokeMcp('dna-bioinformatics', 'reverse_complement', {
      sequence: primarySeq
    });
    if (rec?.result && !rec.result.error) {
      sections.push(
        `### Reverse Complement\n` +
          `- **Input (5' → 3'):** \`${primarySeq}\`\n` +
          `- **Reverse Complement (5' → 3'):** \`${rec.result.reverse_complement || rec.result.reverseComplement || ''}\`\n` +
          `- **Length:** ${rec.result.length ?? primarySeq.length} bp`
      );
    }
  }

  if (wantsGc && primarySeq) {
    const rec = await invokeMcp('dna-bioinformatics', 'gc_skew_analysis', {
      sequence: primarySeq
    });
    if (rec?.result && !rec.result.error) {
      const gcPct = rec.result.gc_content ?? rec.result.gcContent ?? rec.result.gcPercent;
      const skew = rec.result.gc_skew ?? rec.result.gcSkew;
      sections.push(
        `### GC Content & Skew Analysis\n` +
          `- **Sequence Length:** ${primarySeq.length} bp\n` +
          `- **GC Content:** **${typeof gcPct === 'number' ? gcPct.toFixed(2) : gcPct}%**\n` +
          `- **GC Skew \`(G-C)/(G+C)\`:** \`${skew ?? '0.000'}\``
      );
    }
  }

  if (wantsTranslate && primarySeq) {
    const rec = await invokeMcp('dna-bioinformatics', 'dna_to_protein', {
      sequence: primarySeq
    });
    if (rec?.result && !rec.result.error) {
      sections.push(
        `### Protein Translation\n` +
          `- **Translated Peptide:** \`${rec.result.protein || rec.result.translation || ''}\`\n` +
          `- **Codons Evaluated:** ${Math.floor(primarySeq.length / 3)}`
      );
    }
  }

  if (wantsAlign && sequences.length >= 2) {
    const rec = await invokeSkill('sequence-aligner', {
      sequence1: sequences[0],
      sequence2: sequences[1]
    });
    if (rec?.result && !rec.result.error) {
      sections.push(
        `### Pairwise Sequence Alignment\n` +
          `- **Identity:** ${rec.result.identity ?? rec.result.percentIdentity ?? '—'}%\n` +
          `- **Alignment Score:** ${rec.result.score ?? '—'}\n` +
          (rec.result.aligned1
            ? `\`\`\`text\nSeq1: ${rec.result.aligned1}\nSeq2: ${rec.result.aligned2}\n\`\`\``
            : '')
      );
    }
  }

  if (wantsValidate && primarySeq) {
    const rec = await invokeMcp('csharp-runtime', 'validate_sequence', {
      sequence: primarySeq
    });
    if (rec?.result) {
      sections.push(
        `### Sequence Validation\n` +
          `- **Status:** ${rec.result.valid === false ? 'Invalid characters detected' : 'Valid IUPAC DNA sequence'}\n` +
          `- **Length:** ${primarySeq.length} bp`
      );
    }
  }

  if (wantsTime) {
    const rec = await invokeMcp('csharp-runtime', 'get_current_time', {});
    if (rec?.result) {
      sections.push(
        `### System Runtime Clock\n` +
          `- **UTC Timestamp:** \`${rec.result.utc || rec.result.timestamp || new Date().toISOString()}\``
      );
    }
  }

  if (wantsMise) {
    const rec = await invokeMcp('mise-mcp', 'mise_list', {});
    if (rec?.result) {
      const tools = rec.result.tools || rec.result.runtimes || [];
      if (Array.isArray(tools) && tools.length > 0) {
        const list = tools
          .slice(0, 8)
          .map((t: any) => `- **${t.name || t.tool || t}**: \`${t.version || t.active || 'installed'}\``)
          .join('\n');
        sections.push(`### Managed Local Runtimes (\`mise\`)\n${list}`);
      } else {
        sections.push(
          `### Managed Local Runtimes (\`mise\`)\n\`\`\`json\n${JSON.stringify(rec.result, null, 2).slice(0, 800)}\n\`\`\``
        );
      }
    }
  }

  if (sections.length === 0 && primarySeq) {
    const rev = await invokeMcp('dna-bioinformatics', 'reverse_complement', { sequence: primarySeq });
    const gc = await invokeMcp('dna-bioinformatics', 'gc_skew_analysis', { sequence: primarySeq });
    const prot = await invokeMcp('dna-bioinformatics', 'dna_to_protein', { sequence: primarySeq });

    sections.push(
      `### Sequence Summary (${primarySeq.length} bp)\n` +
        `- **Input (5' → 3'):** \`${primarySeq.slice(0, 72)}${primarySeq.length > 72 ? '…' : ''}\`\n` +
        (rev?.result?.reverse_complement
          ? `- **Reverse Complement:** \`${String(rev.result.reverse_complement).slice(0, 72)}${primarySeq.length > 72 ? '…' : ''}\`\n`
          : '') +
        (gc?.result?.gc_content !== undefined
          ? `- **GC Content:** **${Number(gc.result.gc_content).toFixed(2)}%** · **GC Skew:** \`${gc.result.gc_skew ?? 0}\`\n`
          : '') +
        (prot?.result?.protein
          ? `- **Frame-1 Translation:** \`${String(prot.result.protein).slice(0, 48)}\``
          : '')
    );
  }

  if (attachments.length > 0) {
    const attLines = attachments.map((a) => {
      if (a.type === 'image') {
        return `- **Image attached:** \`${a.name}\` (${a.mimeType || 'image'}, ${Math.round((a.size || a.data.length) / 1024)} KB)`;
      }
      const lineCount = (a.data || '').split('\n').length;
      return `- **File attached:** \`${a.name}\` (${lineCount} lines parsed)`;
    });
    sections.push(`### Attached Files\n${attLines.join('\n')}`);
  }

  if (sections.length === 0) {
    if (/^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening))\b/i.test(lower)) {
      sections.push(
        `Hello! I'm **${params.agentName}**, running locally via **${modelConfig.name}** with **${params.availableTools?.length || 0} MCP tools** active.\n\n` +
          `I can run local bioinformatics tools right away:\n` +
          `- **CRISPR-Cas9 scanning** — paste any sequence to detect \`NGG\` PAM spacers\n` +
          `- **Sequence metrics** — reverse complement, GC content/skew, codon translation, and pairwise alignment\n` +
          `- **Runtime diagnostics** — inspect \`mise\` toolchains or the C# system clock\n` +
          `- **Auto-connected local LLMs** — if you start Ollama, Azure AI Foundry Local, or LM Studio locally, DNA Platform automatically detects and imports your models`
      );
    } else if (/pam|crispr|cas9/i.test(lower)) {
      sections.push(
        `A **PAM (Protospacer Adjacent Motif)** is a short 2–6 bp DNA sequence immediately adjacent to the target site that Cas nucleases require before binding and cutting DNA.\n\n` +
          `- **SpCas9** requires \`5'-NGG-3'\` immediately 3' of the 20-nt protospacer.\n` +
          `- **Cas12a (Cpf1)** recognizes a T-rich \`5'-TTTV-3'\` PAM upstream (5') of the target.\n` +
          `- Strong sgRNA candidates typically fall in **40–60% GC content** and avoid \`TTTT\` termination runs.\n\n` +
          `Paste a DNA sequence here to scan live candidates with \`crispr-cas9-optimizer/crispr_scan_spacers\`.`
      );
    } else if (/csnakes|biopython|polyglot|python|c#/i.test(lower)) {
      sections.push(
        `In **DNA Platform**, C# and Python run together in-process via **CSnakes**, letting .NET workflow nodes call BioPython and NumPy without external HTTP hops.\n\n` +
          `Try running live C#, Python, JavaScript, or Bash cells in **Interactive Kernel** (\`/kernel\`) or authoring reusable polyglot packs in **Component Authoring** (\`/authoring\`).`
      );
    } else {
      sections.push(
        `Running locally on **${modelConfig.name}** (\`in-process://copilot-local\`).\n\n` +
          `Paste any DNA sequence (e.g. \`ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC\`) to execute live MCP bioinformatics tools, ask about CRISPR/CSnakes workflows, or start a local LLM server (**Ollama**, **Azure AI Foundry Local**, or **LM Studio**) and DNA Platform will automatically discover and attach it on startup.`
      );
    }
  }

  const finalResponse = sections.join('\n\n');
  callbacks?.onStatus?.('streaming', modelConfig.name);
  await streamTextChunks(finalResponse, callbacks?.onDelta);

  return {
    model: modelConfig.modelId,
    provider: 'in-process',
    response: finalResponse,
    toolCalls: executedTools,
    durationMs: Math.max(1, Date.now() - start),
    endpointUsed: modelConfig.endpoint
  };
}

export async function streamLocalAgentChat(
  params: AgentChatParams,
  callbacks?: StreamCallbacks
): Promise<AgentChatResult> {
  if (!localModelRegistry.getAutoSetupSnapshot().initialized) {
    await localModelRegistry.runAutomaticSetup(false);
  }

  let modelConfig = localModelRegistry.getModel(params.model);

  if (params.endpoint && params.endpoint.trim()) {
    const trimmedEp = params.endpoint.trim();
    if (!modelConfig || modelConfig.endpoint !== trimmedEp) {
      modelConfig = {
        id: 'custom-inline',
        name: params.model || 'Custom Local Endpoint',
        modelId: params.model || 'local-model',
        provider: trimmedEp.startsWith('in-process://') ? 'in-process' : 'openai-compatible',
        endpoint: trimmedEp,
        contextWindow: 32768,
        maxTokens: 4096,
        supportsStreaming: true,
        supportsTools: true,
        supportsVision: true,
        updatedAt: new Date().toISOString()
      };
    }
  }

  if (!modelConfig) {
    modelConfig = localModelRegistry.getDefaultModel();
  }

  if (
    modelConfig.provider === 'in-process' ||
    modelConfig.endpoint.startsWith('in-process://')
  ) {
    return runInProcessLocalChat(modelConfig, params, callbacks);
  }

  return streamOpenAiCompatibleLocal(modelConfig, params, callbacks);
}

export async function runLocalAgentChat(params: AgentChatParams): Promise<AgentChatResult> {
  return streamLocalAgentChat(params);
}
