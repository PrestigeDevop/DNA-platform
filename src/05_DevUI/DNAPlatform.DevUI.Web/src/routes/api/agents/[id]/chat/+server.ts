import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { runLocalAgentChat } from '$lib/server/ai/localInference';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

const BUILTIN_FALLBACK_AGENTS: Record<string, { name: string; type: string; prompt: string; tools: string[]; model: string }> = {
  'mcp-copilot-agent': {
    name: 'Bioinformatic Co-Scientist',
    type: 'ScientificAgent',
    prompt:
      'You are an expert computational biologist and AI software engineer inside DNA Platform. Answer clearly in Markdown and invoke live MCP tools when biological computation, CRISPR scanning, or runtime checks are requested.',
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
    type: 'NotebookAnalysisAgent',
    prompt:
      'You are a computational data analyst specializing in bioinformatics pipelines, polyglot C#/Python notebooks, and reproducible data analysis.',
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
    type: 'GenomicAnalysisAgent',
    prompt:
      'Specialized pairwise alignment and codon translation agent performing Needleman-Wunsch alignment and open reading frame analysis.',
    tools: [
      'sequence-aligner',
      'dna-bioinformatics/dna_to_protein',
      'dna-bioinformatics/reverse_complement',
      'dna-bioinformatics/gc_skew_analysis'
    ],
    model: 'copilot-local-onnx'
  }
};

// POST /api/agents/[id]/chat — Local-first multi-turn AI chat with live MCP tool calling
export const POST: RequestHandler = async ({ params, request }) => {
  try {
    const agentId = params.id;
    const body = await request.json();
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
      return json({ success: false, error: 'User prompt is required' }, { status: 400 });
    }

    const defaultModelId = localModelRegistry.getDefaultModel().modelId;

    let agentName = 'DNA Platform AI';
    let systemPrompt = 'You are an expert computational biologist and AI assistant in DNA Platform.';
    let agentModel = defaultModelId;
    let agentTools: string[] = ['csharp-runtime/get_current_time', 'dna-bioinformatics/gc_skew_analysis'];

    try {
      const dbAgent = await prisma.agent.findUnique({ where: { id: agentId } });
      if (dbAgent) {
        agentName = dbAgent.name;
        if (dbAgent.prompt) {
          if (dbAgent.prompt.startsWith('{') && dbAgent.prompt.includes('systemPrompt')) {
            try {
              const parsed = JSON.parse(dbAgent.prompt);
              systemPrompt = parsed.systemPrompt || dbAgent.prompt;
              if (Array.isArray(parsed.skills) && parsed.skills.length > 0) {
                agentTools = parsed.skills;
              }
            } catch {
              systemPrompt = dbAgent.prompt;
            }
          } else {
            systemPrompt = dbAgent.prompt;
          }
        }
        if (dbAgent.model) agentModel = dbAgent.model;
      } else if (BUILTIN_FALLBACK_AGENTS[agentId]) {
        const builtin = BUILTIN_FALLBACK_AGENTS[agentId];
        agentName = builtin.name;
        systemPrompt = builtin.prompt;
        agentModel = builtin.model;
        agentTools = builtin.tools;
      }
    } catch {
      if (BUILTIN_FALLBACK_AGENTS[agentId]) {
        const builtin = BUILTIN_FALLBACK_AGENTS[agentId];
        agentName = builtin.name;
        systemPrompt = builtin.prompt;
        agentModel = builtin.model;
        agentTools = builtin.tools;
      }
    }

    const requestedTools =
      Array.isArray(customTools) && customTools.length > 0
        ? customTools
        : Array.isArray(grantedTools) && grantedTools.length > 0
          ? grantedTools
          : agentTools;

    const result = await runLocalAgentChat({
      agentId,
      agentName,
      model: overrideModel || agentModel,
      systemPrompt: overrideSystemPrompt || systemPrompt,
      userPrompt: currentPrompt || 'Please analyze the attached file(s).',
      messages,
      availableTools: requestedTools,
      attachments,
      endpoint
    });

    const assistantMessage = {
      id: 'msg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      role: 'assistant',
      content: result.response,
      toolCalls: result.toolCalls,
      model: result.model,
      provider: result.provider,
      timestamp: new Date().toISOString()
    };

    return json({
      success: true,
      agentId,
      agentName,
      model: result.model,
      provider: result.provider,
      response: result.response,
      message: assistantMessage,
      toolCalls: result.toolCalls,
      endpointUsed: result.endpointUsed,
      durationMs: result.durationMs
    });
  } catch (err: any) {
    console.error('Error in agent chat endpoint:', err);
    return json(
      {
        success: false,
        error: err?.message || 'Agent chat processing failed'
      },
      { status: 500 }
    );
  }
};
