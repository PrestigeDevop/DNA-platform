import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { streamLocalAgentChat } from '$lib/server/ai/localInference';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

const BUILTIN_AGENTS: Record<string, { name: string; prompt: string; tools: string[]; model: string }> = {
  'mcp-copilot-agent': {
    name: 'Bioinformatic Co-Scientist',
    prompt:
      'You are an expert computational biologist and AI software engineer inside DNA Platform. Hold natural, clear conversations about genomics, CRISPR-Cas9, molecular biology, Python/C# bioinformatics code, and experimental design. Invoke live MCP tools when biological computation or runtime inspection is requested.',
    tools: [
      'crispr-cas9-optimizer/crispr_scan_spacers',
      'dna-bioinformatics/reverse_complement',
      'dna-bioinformatics/gc_skew_analysis',
      'dna-bioinformatics/dna_to_protein',
      'csharp-runtime/get_current_time',
      'mise-mcp/mise_list',
      'sequence-aligner'
    ],
    model: 'copilot-local-onnx'
  },
  'mcp-kilo-agent': {
    name: 'Notebook Data Analyst',
    prompt:
      'You are a computational data analyst specializing in bioinformatics pipelines, polyglot C#/Python notebooks, FASTA/FASTQ processing, and reproducible workflow validation.',
    tools: [
      'csharp-runtime/get_current_time',
      'csharp-runtime/data_transform',
      'csharp-runtime/validate_sequence',
      'filesystem-workspace/read_file',
      'mise-mcp/mise_list'
    ],
    model: 'copilot-local-onnx'
  },
  'mcp-genomic-aligner': {
    name: 'Genomic Alignment Specialist',
    prompt:
      'You are a specialist in pairwise sequence alignment, open reading frames, codon translation, and variant interpretation.',
    tools: [
      'sequence-aligner',
      'dna-bioinformatics/dna_to_protein',
      'dna-bioinformatics/reverse_complement',
      'dna-bioinformatics/gc_skew_analysis'
    ],
    model: 'copilot-local-onnx'
  }
};

export const POST: RequestHandler = async ({ params, request }) => {
  const agentId = params.id;
  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const {
    messages = [],
    userPrompt,
    prompt,
    model: overrideModel,
    systemPrompt: overrideSystemPrompt,
    availableTools: customTools,
    grantedTools,
    endpoint,
    attachments
  } = body;

  const currentPrompt = String(
    userPrompt || prompt || (messages.length > 0 ? messages[messages.length - 1].content : '')
  ).trim();

  if (!currentPrompt && (!attachments || attachments.length === 0)) {
    return new Response(JSON.stringify({ error: 'Message prompt is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const defaultModelId = localModelRegistry.getDefaultModel().modelId;

  let agentName = 'DNA Platform AI';
  let systemPrompt =
    'You are an expert computational biologist and AI assistant in DNA Platform.';
  let agentModel = defaultModelId;
  let agentTools: string[] = [];

  try {
    const dbAgent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (dbAgent) {
      agentName = dbAgent.name;
      if (dbAgent.prompt) {
        if (dbAgent.prompt.startsWith('{') && dbAgent.prompt.includes('systemPrompt')) {
          try {
            const parsed = JSON.parse(dbAgent.prompt);
            systemPrompt = parsed.systemPrompt || dbAgent.prompt;
            if (Array.isArray(parsed.skills)) agentTools = parsed.skills;
          } catch {
            systemPrompt = dbAgent.prompt;
          }
        } else {
          systemPrompt = dbAgent.prompt;
        }
      }
      if (dbAgent.model) agentModel = dbAgent.model;
    } else if (BUILTIN_AGENTS[agentId]) {
      const b = BUILTIN_AGENTS[agentId];
      agentName = b.name;
      systemPrompt = b.prompt;
      agentModel = b.model;
      agentTools = b.tools;
    }
  } catch {
    if (BUILTIN_AGENTS[agentId]) {
      const b = BUILTIN_AGENTS[agentId];
      agentName = b.name;
      systemPrompt = b.prompt;
      agentModel = b.model;
      agentTools = b.tools;
    }
  }

  const effectiveTools = Array.isArray(customTools)
    ? customTools
    : Array.isArray(grantedTools)
      ? grantedTools
      : agentTools;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: any) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream closed by client
        }
      };

      try {
        const result = await streamLocalAgentChat(
          {
            agentId,
            agentName,
            model: overrideModel || agentModel,
            systemPrompt: overrideSystemPrompt || systemPrompt,
            userPrompt: currentPrompt || 'Please analyze the attached file(s).',
            messages,
            availableTools: effectiveTools,
            attachments,
            endpoint
          },
          {
            onStatus: (stage, detail) => sendEvent('status', { stage, detail }),
            onToolCall: (tool) => sendEvent('tool_call', tool),
            onDelta: (text) => sendEvent('delta', { text })
          }
        );

        sendEvent('done', {
          model: result.model,
          provider: result.provider,
          response: result.response,
          toolCalls: result.toolCalls,
          durationMs: result.durationMs,
          endpointUsed: result.endpointUsed
        });
      } catch (err: any) {
        sendEvent('error', {
          error: err?.message || 'Local AI response generation failed'
        });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    }
  });
};
