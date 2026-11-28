<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api } from '$lib/services/api';
  import { renderMarkdown } from '$lib/utils/markdown';
  import AgentModelManager, {
    type LocalModelConfig,
    type ManagedAgent,
    type McpToolOption
  } from './AgentModelManager.svelte';

  export let compact = false;

  interface ChatAttachment {
    type: 'image' | 'fasta' | 'file';
    name: string;
    data: string;
    mimeType?: string;
    size?: number;
  }

  interface ToolCallRecord {
    toolName: string;
    serverId?: string;
    arguments: Record<string, any>;
    result: any;
    durationMs: number;
  }

  interface ChatMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
    toolCalls?: ToolCallRecord[];
    model?: string;
    provider?: string;
    durationMs?: number;
    timestamp: string;
    streaming?: boolean;
    showTools?: boolean;
  }

  interface ChatThread {
    id: string;
    agentId: string;
    title: string;
    updatedAt: string;
    messages: ChatMessage[];
  }

  const STORAGE_THREADS_KEY = 'dna_platform_local_chat_threads_v2';

  const BUILTIN_AGENTS: ManagedAgent[] = [
    {
      id: 'mcp-copilot-agent',
      name: 'Bioinformatic Co-Scientist',
      type: 'Scientific Co-Pilot',
      summary: 'CRISPR spacer design, sequence analysis, and local polyglot workflows.',
      prompt:
        'You are an expert computational biologist and AI software engineer inside DNA Platform. Hold clear, thorough conversations about genomics, CRISPR-Cas9, molecular biology, Python/C# bioinformatics code, and experimental design.',
      model: 'copilot-local-onnx',
      assignedSkills: [
        'crispr-cas9-optimizer/crispr_scan_spacers',
        'dna-bioinformatics/reverse_complement',
        'dna-bioinformatics/gc_skew_analysis',
        'dna-bioinformatics/dna_to_protein',
        'csharp-runtime/get_current_time',
        'mise-mcp/mise_list',
        'sequence-aligner'
      ],
      isBuiltin: true
    },
    {
      id: 'mcp-kilo-agent',
      name: 'Notebook Data Analyst',
      type: 'Pipeline & Runtime Analyst',
      summary: 'FASTA validation, C# runtime checks, and mise toolchain diagnostics.',
      prompt:
        'You are a computational data analyst specializing in bioinformatics pipelines, polyglot C#/Python notebooks, FASTA/FASTQ processing, and reproducible workflow validation.',
      model: 'copilot-local-onnx',
      assignedSkills: [
        'csharp-runtime/get_current_time',
        'csharp-runtime/data_transform',
        'csharp-runtime/validate_sequence',
        'filesystem-workspace/read_file',
        'mise-mcp/mise_list'
      ],
      isBuiltin: true
    },
    {
      id: 'mcp-genomic-aligner',
      name: 'Genomic Alignment Specialist',
      type: 'Alignment & ORF Engine',
      summary: 'Pairwise Needleman-Wunsch alignment, reverse complement, and translation.',
      prompt:
        'You are a specialist in pairwise sequence alignment, open reading frames, codon translation, and variant interpretation.',
      model: 'copilot-local-onnx',
      assignedSkills: [
        'sequence-aligner',
        'dna-bioinformatics/dna_to_protein',
        'dna-bioinformatics/reverse_complement',
        'dna-bioinformatics/gc_skew_analysis'
      ],
      isBuiltin: true
    }
  ];

  const STARTER_CARDS: Record<string, Array<{ title: string; prompt: string }>> = {
    'mcp-copilot-agent': [
      {
        title: 'Scan CRISPR-Cas9 spacers',
        prompt: 'Scan ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCCGTTACTGCCCTGTGGGGCAAGGTGAACGTGG for CRISPR-Cas9 NGG spacers.'
      },
      {
        title: 'Reverse complement & GC',
        prompt: 'Compute the reverse complement and GC content of ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC.'
      },
      {
        title: 'Inspect local runtimes',
        prompt: 'Check the current C# runtime UTC clock and list our local mise runtimes.'
      },
      {
        title: 'CRISPR PAM fundamentals',
        prompt: 'Explain how SpCas9 and Cas12a PAM recognition works when selecting sgRNA candidates.'
      }
    ],
    'mcp-kilo-agent': [
      {
        title: 'Validate DNA sequence',
        prompt: 'Validate the IUPAC sequence ATGCGTACGTAGCTAGCTAAGGCC and check its GC skew.'
      },
      {
        title: 'Check mise toolchains',
        prompt: 'List installed mise runtimes and show the current UTC system clock.'
      },
      {
        title: 'CSnakes interop guide',
        prompt: 'How does CSnakes connect C# workflow nodes with BioPython in DNA Platform?'
      },
      {
        title: 'Connect Ollama locally',
        prompt: 'How do I connect Ollama or Azure AI Foundry Local to run models offline?'
      }
    ],
    'mcp-genomic-aligner': [
      {
        title: 'Pairwise alignment',
        prompt: 'Align ATGGTGCACCTGACTCCTGAG and ATGGTGCACCTGACTCCAGAG and report sequence identity.'
      },
      {
        title: 'Translate coding frame',
        prompt: 'Translate ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC into an amino acid sequence.'
      },
      {
        title: 'Reverse complement',
        prompt: 'Compute the reverse complement of GGCAGACTTCTCCTCAGGAGTCAGGTGCACCAT.'
      },
      {
        title: 'GC skew profile',
        prompt: 'Analyze GC content and GC skew for ATGCGATCGATCGATCGATCGGGCCCTTTAAA.'
      }
    ]
  };

  let viewMode: 'chat' | 'manager' = 'chat';
  let sidebarVisible = !compact;

  let models: LocalModelConfig[] = [];
  let agents: ManagedAgent[] = [...BUILTIN_AGENTS];
  let mcpToolOptions: McpToolOption[] = [];

  let activeAgentId = BUILTIN_AGENTS[0].id;
  let activeModelId = 'copilot-local-onnx';

  let threads: ChatThread[] = [];
  let activeThreadId = '';

  let composerText = '';
  let pendingAttachments: ChatAttachment[] = [];
  let isStreaming = false;
  let streamStatusText = '';
  let chatError = '';
  let lastFailedPrompt = '';
  let copiedMsgId = '';

  let messagesContainer: HTMLElement;
  let composerEl: HTMLTextAreaElement;
  let fileInputEl: HTMLInputElement;
  let abortController: AbortController | null = null;

  $: activeAgent = agents.find((a) => a.id === activeAgentId) || agents[0];
  $: activeModelObj =
    models.find((m) => m.modelId === activeModelId) ||
    models.find((m) => m.isDefault) ||
    models[0];
  $: activeThread = threads.find((t) => t.id === activeThreadId) || null;
  $: currentMessages = activeThread?.messages || [];
  $: starterCards =
    STARTER_CARDS[activeAgent?.id || ''] || STARTER_CARDS['mcp-copilot-agent'];

  function loadThreadsFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_THREADS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          threads = parsed.map((t: ChatThread) => ({
            ...t,
            messages: (t.messages || []).map((m) => ({ ...m, streaming: false }))
          }));
        }
      }
    } catch {
      threads = [];
    }
  }

  function persistThreads() {
    try {
      const safeThreads = threads.slice(0, 30).map((t) => ({
        ...t,
        messages: t.messages.map((m) => ({
          ...m,
          streaming: false,
          attachments: m.attachments?.map((a) =>
            a.type === 'image' && a.data.length > 120000
              ? { ...a, data: '' }
              : a
          )
        }))
      }));
      localStorage.setItem(STORAGE_THREADS_KEY, JSON.stringify(safeThreads));
    } catch {
      // Ignore quota exceeded
    }
  }

  async function runAutoSetup() {
    try {
      const res = await fetch('/api/models/setup');
      if (!res.ok) {
        await loadModels();
        return;
      }
      const data = await res.json();
      if (Array.isArray(data.models) && data.models.length > 0) {
        models = data.models;
        const def = models.find((m) => m.isDefault) || models[0];
        if (def) {
          activeModelId = def.modelId;
        }
      }
    } catch {
      await loadModels();
    }
  }

  async function loadModels() {
    try {
      const res = await fetch('/api/models');
      if (res.ok) {
        const data = await res.json();
        models = data.models || [];
        const def = models.find((m) => m.isDefault) || models[0];
        if (def && !models.some((m) => m.modelId === activeModelId)) {
          activeModelId = def.modelId;
        }
      }
    } catch {
      // Ignore
    }
  }

  async function loadAgents() {
    try {
      const res: any = await api.getAgents();
      const dbAgents: any[] = res?.agents || [];
      const defaultModel = models.find((m) => m.isDefault)?.modelId || 'copilot-local-onnx';

      const parsedDb: ManagedAgent[] = dbAgents.map((a) => {
        let sysPrompt = a.prompt || 'You are a helpful local bioinformatics AI assistant.';
        let skills: string[] = [
          'dna-bioinformatics/reverse_complement',
          'dna-bioinformatics/gc_skew_analysis'
        ];
        if (typeof a.prompt === 'string' && a.prompt.startsWith('{')) {
          try {
            const p = JSON.parse(a.prompt);
            if (p.systemPrompt) sysPrompt = p.systemPrompt;
            if (Array.isArray(p.skills)) skills = p.skills;
          } catch {
            // plain string prompt
          }
        }
        const safeModel =
          a.model && !String(a.model).toLowerCase().startsWith('gemini-')
            ? a.model
            : defaultModel;

        return {
          id: a.id,
          name: a.name || 'Custom Agent',
          type: a.type || 'Custom Agent',
          summary: 'Custom SQLite agent with local model routing.',
          prompt: sysPrompt,
          model: safeModel,
          assignedSkills: skills,
          isBuiltin: false
        };
      });

      const builtinIds = new Set(BUILTIN_AGENTS.map((b) => b.id));
      agents = [...BUILTIN_AGENTS, ...parsedDb.filter((a) => !builtinIds.has(a.id))];
    } catch {
      agents = [...BUILTIN_AGENTS];
    }
  }

  async function loadMcpTools() {
    try {
      const res = await fetch('/api/mcp/servers');
      if (!res.ok) return;
      const data = await res.json();
      const opts: McpToolOption[] = [];
      for (const srv of data.servers || []) {
        for (const t of srv.tools || []) {
          opts.push({
            id: `${srv.serverId}/${t.name}`,
            name: t.name,
            serverId: srv.serverId,
            serverName: srv.name,
            description: t.description || ''
          });
        }
      }
      opts.push({
        id: 'sequence-aligner',
        name: 'sequence-aligner',
        serverId: 'skills',
        serverName: 'Bioinformatics Skills',
        description: 'Pairwise Needleman-Wunsch DNA sequence alignment'
      });
      mcpToolOptions = opts;
    } catch {
      // Ignore
    }
  }

  function createNewThread(agentId = activeAgentId): ChatThread {
    const id = 'thr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const thread: ChatThread = {
      id,
      agentId,
      title: 'New conversation',
      updatedAt: new Date().toISOString(),
      messages: []
    };
    threads = [thread, ...threads];
    activeThreadId = id;
    chatError = '';
    persistThreads();
    return thread;
  }

  function ensureActiveThreadForAgent(agentId: string) {
    const existing = threads.find((t) => t.agentId === agentId);
    if (existing) {
      activeThreadId = existing.id;
    } else {
      createNewThread(agentId);
    }
  }

  function selectAgent(agent: ManagedAgent) {
    activeAgentId = agent.id;
    activeModelId = agent.model || models.find((m) => m.isDefault)?.modelId || 'copilot-local-onnx';
    chatError = '';
    ensureActiveThreadForAgent(agent.id);
    viewMode = 'chat';
  }

  function selectThread(thread: ChatThread) {
    activeThreadId = thread.id;
    activeAgentId = thread.agentId;
    const matched = agents.find((a) => a.id === thread.agentId);
    if (matched) activeModelId = matched.model;
    chatError = '';
    viewMode = 'chat';
    scrollToBottom();
  }

  function deleteThread(threadId: string) {
    threads = threads.filter((t) => t.id !== threadId);
    if (activeThreadId === threadId) {
      ensureActiveThreadForAgent(activeAgentId);
    }
    persistThreads();
  }

  function clearCurrentChat() {
    if (!activeThread) return;
    activeThread.messages = [];
    activeThread.title = 'New conversation';
    activeThread.updatedAt = new Date().toISOString();
    threads = [...threads];
    chatError = '';
    persistThreads();
  }

  async function handleFileSelect(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    for (const file of files) {
      const isImage = file.type.startsWith('image/');
      if (isImage) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
        pendingAttachments = [
          ...pendingAttachments,
          {
            type: 'image',
            name: file.name,
            data: dataUrl,
            mimeType: file.type,
            size: file.size
          }
        ];
      } else {
        const text = await file.text();
        pendingAttachments = [
          ...pendingAttachments,
          {
            type: file.name.match(/\.(fa|fasta|fna|fastq)$/i) ? 'fasta' : 'file',
            name: file.name,
            data: text.slice(0, 16000),
            mimeType: file.type || 'text/plain',
            size: file.size
          }
        ];
      }
    }
    input.value = '';
  }

  function removeAttachment(idx: number) {
    pendingAttachments = pendingAttachments.filter((_, i) => i !== idx);
  }

  function autoResizeComposer() {
    if (!composerEl) return;
    composerEl.style.height = 'auto';
    composerEl.style.height = Math.min(composerEl.scrollHeight, 180) + 'px';
  }

  function handleComposerKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }

  async function scrollToBottom() {
    await tick();
    if (messagesContainer) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  function stopStreaming() {
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    isStreaming = false;
    streamStatusText = '';
    if (activeThread) {
      activeThread.messages = activeThread.messages.map((m) => ({ ...m, streaming: false }));
      threads = [...threads];
      persistThreads();
    }
  }

  function toggleMessageTools(msg: ChatMessage) {
    msg.showTools = !msg.showTools;
    threads = [...threads];
  }

  async function copyMessageText(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.content);
      copiedMsgId = msg.id;
      setTimeout(() => (copiedMsgId = ''), 1600);
    } catch {
      // Ignore
    }
  }

  async function switchToInProcessAndRetry() {
    activeModelId = 'copilot-local-onnx';
    const promptToRetry = lastFailedPrompt;
    chatError = '';
    if (promptToRetry) {
      await sendMessage(promptToRetry);
    }
  }

  async function regenerateLast() {
    if (!activeThread || isStreaming) return;
    const msgs = [...activeThread.messages];
    let lastUserIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx < 0) return;
    const promptToRun = msgs[lastUserIdx].content;
    activeThread.messages = msgs.slice(0, lastUserIdx);
    threads = [...threads];
    await sendMessage(promptToRun);
  }

  async function sendMessage(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : composerText).trim();
    if ((!text && pendingAttachments.length === 0) || isStreaming || !activeAgent) return;

    let thread = activeThread;
    if (!thread) {
      thread = createNewThread(activeAgent.id);
    }

    chatError = '';
    lastFailedPrompt = text;
    const attachmentsToSend = [...pendingAttachments];
    pendingAttachments = [];
    if (overrideText === undefined) {
      composerText = '';
      if (composerEl) composerEl.style.height = 'auto';
    }

    const userMsg: ChatMessage = {
      id: 'u_' + Date.now().toString(36),
      role: 'user',
      content: text || `Attached ${attachmentsToSend.map((a) => a.name).join(', ')}`,
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    const assistantMsg: ChatMessage = {
      id: 'a_' + (Date.now() + 1).toString(36),
      role: 'assistant',
      content: '',
      toolCalls: [],
      model: activeModelId,
      provider: activeModelObj?.provider || 'in-process',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      streaming: true,
      showTools: false
    };

    if (thread.messages.length === 0) {
      thread.title = (text || attachmentsToSend[0]?.name || 'New conversation').slice(0, 42);
    }

    const historyForApi = thread.messages.map((m) => ({
      role: m.role,
      content: m.content
    }));

    thread.messages = [...thread.messages, userMsg, assistantMsg];
    thread.updatedAt = new Date().toISOString();
    threads = [thread, ...threads.filter((t) => t.id !== thread!.id)];
    await scrollToBottom();

    isStreaming = true;
    streamStatusText = `Running on ${activeModelObj?.name || activeModelId}...`;
    abortController = new AbortController();

    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(activeAgent.id)}/chat/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userPrompt: text,
          messages: historyForApi,
          model: activeModelId,
          systemPrompt: activeAgent.prompt,
          availableTools: activeAgent.assignedSkills,
          attachments: attachmentsToSend
        }),
        signal: abortController.signal
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${res.status}`);
      }

      if (!res.body) throw new Error('Streaming response body unavailable');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const evMatch = frame.match(/^event:\s*(.+)$/m);
          const dataMatch = frame.match(/^data:\s*(.+)$/m);
          if (!evMatch || !dataMatch) continue;

          const eventName = evMatch[1].trim();
          let payload: any = {};
          try {
            payload = JSON.parse(dataMatch[1]);
          } catch {
            continue;
          }

          if (eventName === 'status') {
            streamStatusText =
              payload.stage === 'tool_call'
                ? `Executing MCP tool ${payload.detail || ''}...`
                : payload.detail || 'Generating locally...';
          } else if (eventName === 'tool_call') {
            assistantMsg.toolCalls = [...(assistantMsg.toolCalls || []), payload];
            threads = [...threads];
            await scrollToBottom();
          } else if (eventName === 'delta') {
            assistantMsg.content += payload.text || '';
            threads = [...threads];
            await scrollToBottom();
          } else if (eventName === 'done') {
            assistantMsg.streaming = false;
            assistantMsg.model = payload.model || activeModelId;
            assistantMsg.provider = payload.provider || assistantMsg.provider;
            assistantMsg.durationMs = payload.durationMs;
            if (!assistantMsg.content && payload.response) {
              assistantMsg.content = payload.response;
            }
            threads = [...threads];
          } else if (eventName === 'error') {
            throw new Error(payload.error || 'Local inference failed');
          }
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        chatError = err?.message || 'Could not reach the selected inference server.';
        thread.messages = thread.messages.filter((m) => m.id !== assistantMsg.id);
      }
    } finally {
      assistantMsg.streaming = false;
      isStreaming = false;
      streamStatusText = '';
      abortController = null;
      threads = [...threads];
      persistThreads();
      await scrollToBottom();
    }
  }

  onMount(async () => {
    loadThreadsFromStorage();
    await runAutoSetup();
    await Promise.all([loadAgents(), loadMcpTools()]);
    const defModel = models.find((m) => m.isDefault)?.modelId || 'copilot-local-onnx';
    if (activeAgent) {
      activeModelId = defModel;
    }
    if (threads.length > 0) {
      activeThreadId = threads[0].id;
      activeAgentId = threads[0].agentId;
    } else {
      createNewThread(activeAgentId);
    }
  });
</script>

<div class="workspace" class:compact>
  <!-- TOP WORKSPACE BAR -->
  <header class="ws-bar">
    <div class="ws-bar-left">
      {#if viewMode === 'chat'}
        <button
          type="button"
          class="icon-btn"
          on:click={() => (sidebarVisible = !sidebarVisible)}
          title={sidebarVisible ? 'Hide conversations' : 'Show conversations'}
          aria-label={sidebarVisible ? 'Hide conversations' : 'Show conversations'}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </button>

        <div class="ws-identity">
          <span class="ws-agent-name">{activeAgent?.name || 'Local Assistant'}</span>
          <span class="ws-sep" aria-hidden="true">/</span>
          <select
            class="model-switcher font-mono"
            bind:value={activeModelId}
            aria-label="Select local inference model"
          >
            {#each models as m}
              <option value={m.modelId}>{m.name}</option>
            {/each}
          </select>
        </div>
      {:else}
        <span class="ws-agent-name">Local Inference &amp; Agent Control</span>
      {/if}
    </div>

    <div class="ws-bar-right">
      {#if viewMode === 'chat' && currentMessages.length > 0}
        <button type="button" class="text-btn" on:click={clearCurrentChat}>
          Clear
        </button>
      {/if}

      <div class="mode-switch" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'chat'}
          class="mode-tab"
          class:active={viewMode === 'chat'}
          on:click={() => (viewMode = 'chat')}
        >
          Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'manager'}
          class="mode-tab"
          class:active={viewMode === 'manager'}
          on:click={() => (viewMode = 'manager')}
        >
          Agent &amp; Model Manager
        </button>
      </div>
    </div>
  </header>

  {#if viewMode === 'manager'}
    <AgentModelManager
      {models}
      {agents}
      {mcpToolOptions}
      on:modelsChanged={(e) => {
        models = e.detail;
      }}
      on:agentsChanged={loadAgents}
      on:openAgentChat={(e) => selectAgent(e.detail)}
    />
  {:else}
    <div class="chat-body">
      <!-- COLLAPSIBLE CONVERSATIONS & AGENTS RAIL -->
      {#if sidebarVisible}
        <aside class="rail">
          <div class="rail-head">
            <button
              type="button"
              class="new-chat-btn"
              on:click={() => createNewThread(activeAgentId)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>New chat</span>
            </button>
          </div>

          <div class="rail-group">
            <div class="rail-label">Agents</div>
            <div class="rail-list">
              {#each agents as agent (agent.id)}
                <button
                  type="button"
                  class="rail-item"
                  class:selected={agent.id === activeAgentId}
                  on:click={() => selectAgent(agent)}
                >
                  <span class="rail-item-title">{agent.name}</span>
                  <span class="rail-item-sub font-mono">{agent.assignedSkills.length} tools</span>
                </button>
              {/each}
            </div>
          </div>

          <div class="rail-group history-group">
            <div class="rail-label">Conversations</div>
            {#if threads.length === 0}
              <div class="rail-empty">No conversations yet</div>
            {:else}
              <div class="rail-list">
                {#each threads as t (t.id)}
                  <div class="thread-wrap" class:selected={t.id === activeThreadId}>
                    <button
                      type="button"
                      class="thread-btn"
                      on:click={() => selectThread(t)}
                    >
                      <span class="rail-item-title">{t.title}</span>
                      <span class="rail-item-sub">
                        {t.messages.length} {t.messages.length === 1 ? 'message' : 'messages'}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="del-btn"
                      on:click={() => deleteThread(t.id)}
                      aria-label="Delete conversation"
                      title="Delete conversation"
                    >
                      ×
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        </aside>
      {/if}

      <!-- MAIN CONVERSATION VIEWPORT -->
      <section class="dialogue-stage">
        <div class="dialogue-scroll" bind:this={messagesContainer}>
          <div class="dialogue-column">
            {#if currentMessages.length === 0}
              <div class="welcome">
                <div class="welcome-mark" aria-hidden="true">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 2L2 7l10 5 10-5-10-5z" />
                    <path d="M2 17l10 5 10-5" />
                    <path d="M2 12l10 5 10-5" />
                  </svg>
                </div>
                <h1>{activeAgent?.name}</h1>
                <p class="welcome-sub">
                  {activeAgent?.summary || 'Local bioinformatics assistant with live MCP tool execution.'}
                </p>
                <div class="welcome-meta font-mono">
                  <span>{activeModelObj?.name || activeModelId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeAgent?.assignedSkills.length || 0} MCP tools</span>
                  <span aria-hidden="true">·</span>
                  <span>Local inference</span>
                </div>

                <div class="starter-grid">
                  {#each starterCards as card}
                    <button
                      type="button"
                      class="starter-card"
                      on:click={() => sendMessage(card.prompt)}
                    >
                      <span class="starter-title">{card.title}</span>
                      <span class="starter-preview">{card.prompt}</span>
                    </button>
                  {/each}
                </div>
              </div>
            {:else}
              {#each currentMessages as msg, idx (msg.id)}
                {#if msg.role === 'user'}
                  <div class="turn user-turn">
                    <div class="user-bubble">
                      {#if msg.attachments && msg.attachments.length > 0}
                        <div class="att-row">
                          {#each msg.attachments as att}
                            {#if att.type === 'image' && att.data}
                              <img
                                src={att.data}
                                alt={att.name}
                                class="att-img"
                                referrerpolicy="no-referrer"
                              />
                            {:else}
                              <span class="att-file font-mono">{att.name}</span>
                            {/if}
                          {/each}
                        </div>
                      {/if}
                      <div class="user-text">{msg.content}</div>
                    </div>
                  </div>
                {:else}
                  <div class="turn assistant-turn">
                    <div class="assistant-avatar" aria-hidden="true">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 2L2 7l10 5 10-5-10-5z" />
                        <path d="M2 17l10 5 10-5" />
                      </svg>
                    </div>

                    <div class="assistant-content">
                      <div class="assistant-meta">
                        <span class="assistant-label">{activeAgent?.name}</span>
                        <span class="meta-muted font-mono">
                          {msg.model || activeModelId} · {msg.timestamp}{#if msg.durationMs} · {(msg.durationMs / 1000).toFixed(1)}s{/if}
                        </span>
                      </div>

                      {#if msg.toolCalls && msg.toolCalls.length > 0}
                        <div class="tool-trace">
                          <button
                            type="button"
                            class="tool-trace-head"
                            on:click={() => toggleMessageTools(msg)}
                          >
                            <span class="tool-trace-summary">
                              Executed {msg.toolCalls.length} MCP {msg.toolCalls.length === 1 ? 'tool' : 'tools'}:
                              <span class="font-mono">{msg.toolCalls.map((t) => t.toolName.split('/').pop()).join(', ')}</span>
                            </span>
                            <span class="tool-toggle">{msg.showTools ? 'Hide details' : 'View output'}</span>
                          </button>

                          {#if msg.showTools}
                            <div class="tool-trace-body">
                              {#each msg.toolCalls as tc}
                                <div class="tool-entry">
                                  <div class="tool-entry-top font-mono">
                                    <span>{tc.toolName}</span>
                                    <span class="tabular-nums">{tc.durationMs} ms</span>
                                  </div>
                                  <div class="tool-io-grid">
                                    <div>
                                      <div class="io-cap">Input</div>
                                      <pre>{JSON.stringify(tc.arguments, null, 2)}</pre>
                                    </div>
                                    <div>
                                      <div class="io-cap">Output</div>
                                      <pre>{JSON.stringify(tc.result, null, 2)}</pre>
                                    </div>
                                  </div>
                                </div>
                              {/each}
                            </div>
                          {/if}
                        </div>
                      {/if}

                      {#if msg.streaming && !msg.content}
                        <div class="status-line">
                          <span class="spinner" aria-hidden="true"></span>
                          <span>{streamStatusText || 'Generating locally...'}</span>
                        </div>
                      {:else}
                        <div class="md-prose">
                          {@html renderMarkdown(msg.content)}
                          {#if msg.streaming}
                            <span class="caret" aria-hidden="true"></span>
                          {/if}
                        </div>
                      {/if}

                      {#if !msg.streaming && msg.content}
                        <div class="msg-actions">
                          <button type="button" class="action-link" on:click={() => copyMessageText(msg)}>
                            {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                          </button>
                          {#if idx === currentMessages.length - 1}
                            <button type="button" class="action-link" on:click={regenerateLast}>
                              Regenerate
                            </button>
                          {/if}
                        </div>
                      {/if}
                    </div>
                  </div>
                {/if}
              {/each}
            {/if}

            {#if chatError}
              <div class="error-card" role="alert">
                <div class="error-copy">
                  <div class="error-title">Local inference request could not be completed</div>
                  <div class="error-detail">{chatError}</div>
                </div>
                <div class="error-actions">
                  {#if activeModelId !== 'copilot-local-onnx'}
                    <button type="button" class="btn-recover" on:click={switchToInProcessAndRetry}>
                      Use In-Process Local &amp; Retry
                    </button>
                  {/if}
                  <button type="button" class="text-btn" on:click={() => (viewMode = 'manager')}>
                    Manage models
                  </button>
                  <button type="button" class="text-btn" on:click={() => (chatError = '')}>
                    Dismiss
                  </button>
                </div>
              </div>
            {/if}
          </div>
        </div>

        <!-- FLOATING ELEVATED COMPOSER -->
        <div class="composer-wrap">
          <div class="composer-card">
            {#if pendingAttachments.length > 0}
              <div class="pending-strip">
                {#each pendingAttachments as att, idx}
                  <div class="pending-chip">
                    {#if att.type === 'image' && att.data}
                      <img src={att.data} alt={att.name} class="pending-thumb" referrerpolicy="no-referrer" />
                    {/if}
                    <span class="pending-label font-mono">{att.name}</span>
                    <button
                      type="button"
                      class="pending-rm"
                      on:click={() => removeAttachment(idx)}
                      aria-label="Remove attachment"
                    >
                      ×
                    </button>
                  </div>
                {/each}
              </div>
            {/if}

            <textarea
              bind:this={composerEl}
              bind:value={composerText}
              on:input={autoResizeComposer}
              on:keydown={handleComposerKeydown}
              rows="1"
              placeholder="Message {activeAgent?.name || 'AI'} — paste a DNA sequence, ask a biology question, or attach FASTA/images..."
              disabled={isStreaming}
            ></textarea>

            <div class="composer-bar">
              <div class="composer-left">
                <input
                  type="file"
                  bind:this={fileInputEl}
                  on:change={handleFileSelect}
                  accept="image/*,.fasta,.fa,.fna,.fastq,.gb,.txt,.cs,.py,.js,.ts,.json,.csv"
                  multiple
                  class="sr-file"
                />
                <button
                  type="button"
                  class="tool-icon-btn"
                  on:click={() => fileInputEl?.click()}
                  disabled={isStreaming}
                  title="Attach image, FASTA, or code file"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                  <span>Attach</span>
                </button>

                <button
                  type="button"
                  class="tool-icon-btn"
                  on:click={() => (viewMode = 'manager')}
                  title="Manage local models & MCP tools"
                >
                  <span class="font-mono">{activeAgent?.assignedSkills.length || 0} MCP tools</span>
                </button>
              </div>

              <div class="composer-right">
                <span class="enter-hint">Enter to send</span>
                {#if isStreaming}
                  <button
                    type="button"
                    class="send-circle stop"
                    on:click={stopStreaming}
                    title="Stop response"
                    aria-label="Stop response"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="5" y="5" width="14" height="14" rx="2" />
                    </svg>
                  </button>
                {:else}
                  <button
                    type="button"
                    class="send-circle"
                    on:click={() => sendMessage()}
                    disabled={!composerText.trim() && pendingAttachments.length === 0}
                    title="Send message"
                    aria-label="Send message"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <line x1="12" y1="19" x2="12" y2="5" />
                      <polyline points="5 12 12 5 19 12" />
                    </svg>
                  </button>
                {/if}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
  .workspace {
    display: flex;
    flex-direction: column;
    height: calc(100vh - 60px);
    width: 100%;
    background: #0a0e17;
    color: #e2e8f0;
    overflow: hidden;
  }

  .workspace.compact {
    height: 700px;
    border: 1px solid #1e293b;
    border-radius: 12px;
  }

  /* TOP BAR */
  .ws-bar {
    height: 52px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0 1rem;
    background: #0c111c;
    border-bottom: 1px solid #1a2234;
  }

  .ws-bar-left {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    min-width: 0;
  }

  .ws-bar-right {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-shrink: 0;
  }

  .icon-btn {
    width: 34px;
    height: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 7px;
    color: #94a3b8;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .icon-btn:hover {
    background: #161f31;
    color: #f8fafc;
  }

  .ws-identity {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .ws-agent-name {
    font-size: 0.9rem;
    font-weight: 600;
    color: #f1f5f9;
    white-space: nowrap;
  }

  .ws-sep {
    color: #334155;
  }

  .model-switcher {
    background: #111827;
    border: 1px solid #1f2b40;
    color: #cbd5e1;
    font-size: 0.78rem;
    padding: 0.34rem 0.6rem;
    border-radius: 6px;
    max-width: 260px;
    cursor: pointer;
  }

  .model-switcher:focus {
    outline: none;
    border-color: #0ea5e9;
  }

  .mode-switch {
    display: inline-flex;
    background: #080b12;
    border: 1px solid #1d273b;
    border-radius: 8px;
    padding: 3px;
    gap: 2px;
  }

  .mode-tab {
    background: transparent;
    border: none;
    color: #94a3b8;
    font-size: 0.8rem;
    font-weight: 500;
    padding: 0.35rem 0.78rem;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .mode-tab:hover {
    color: #e2e8f0;
  }

  .mode-tab.active {
    background: #192438;
    color: #f8fafc;
  }

  .text-btn {
    background: none;
    border: none;
    color: #94a3b8;
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
    padding: 0.3rem 0.5rem;
    white-space: nowrap;
  }

  .text-btn:hover {
    color: #f8fafc;
  }

  .setup-note {
    font-size: 0.74rem;
    color: #7dd3fc;
    white-space: nowrap;
  }

  /* CHAT BODY */
  .chat-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  /* LEFT RAIL */
  .rail {
    width: 244px;
    flex-shrink: 0;
    background: #080c14;
    border-right: 1px solid #182032;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .rail-head {
    padding: 0.85rem 0.75rem 0.6rem 0.75rem;
  }

  .new-chat-btn {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    background: #131c2e;
    border: 1px solid #24324b;
    color: #f1f5f9;
    border-radius: 8px;
    padding: 0.55rem 0.8rem;
    font-size: 0.83rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .new-chat-btn:hover {
    background: #1a2740;
    border-color: #364b70;
  }

  .rail-group {
    padding: 0.55rem 0.65rem;
  }

  .history-group {
    flex: 1;
    overflow-y: auto;
    border-top: 1px solid #141c2c;
    margin-top: 0.25rem;
    padding-top: 0.75rem;
  }

  .rail-label {
    font-size: 0.73rem;
    font-weight: 600;
    color: #64748b;
    padding: 0 0.5rem 0.45rem 0.5rem;
  }

  .rail-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .rail-item,
  .thread-wrap {
    display: flex;
    align-items: center;
    border-radius: 7px;
    transition: background 0.14s ease;
  }

  .rail-item {
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    padding: 0.48rem 0.55rem;
    cursor: pointer;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.12rem;
  }

  .rail-item:hover,
  .thread-wrap:hover {
    background: rgba(148, 163, 184, 0.07);
  }

  .rail-item.selected,
  .thread-wrap.selected {
    background: rgba(14, 165, 233, 0.13);
  }

  .rail-item-title {
    font-size: 0.83rem;
    font-weight: 500;
    color: #e2e8f0;
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rail-item.selected .rail-item-title,
  .thread-wrap.selected .rail-item-title {
    color: #7dd3fc;
    font-weight: 600;
  }

  .rail-item-sub {
    font-size: 0.72rem;
    color: #64748b;
  }

  .thread-btn {
    flex: 1;
    min-width: 0;
    text-align: left;
    background: transparent;
    border: none;
    padding: 0.48rem 0.55rem;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
  }

  .del-btn {
    background: transparent;
    border: none;
    color: #64748b;
    padding: 0.25rem 0.45rem;
    font-size: 1rem;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ease, color 0.12s ease;
  }

  .thread-wrap:hover .del-btn {
    opacity: 1;
  }

  .del-btn:hover {
    color: #f87171;
  }

  .rail-empty {
    font-size: 0.78rem;
    color: #475569;
    padding: 0.35rem 0.55rem;
  }

  /* MAIN STAGE */
  .dialogue-stage {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: #0b0f19;
  }

  .dialogue-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 2rem 1.5rem 1.5rem 1.5rem;
  }

  .dialogue-column {
    max-width: 740px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 1.65rem;
  }

  /* WELCOME STATE */
  .welcome {
    margin: 5vh auto 0 auto;
    max-width: 640px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .welcome-mark {
    width: 44px;
    height: 44px;
    border-radius: 11px;
    background: #121b2d;
    border: 1px solid #22304a;
    color: #38bdf8;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 1.1rem;
  }

  .welcome h1 {
    margin: 0 0 0.45rem 0;
    font-size: 1.65rem;
    font-weight: 700;
    color: #f8fafc;
    letter-spacing: -0.015em;
    text-wrap: balance;
  }

  .welcome-sub {
    margin: 0 0 0.75rem 0;
    font-size: 0.94rem;
    color: #94a3b8;
    line-height: 1.55;
    max-width: 52ch;
  }

  .welcome-meta {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.45rem;
    font-size: 0.76rem;
    color: #64748b;
    margin-bottom: 2rem;
  }

  .starter-grid {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
    text-align: left;
  }

  .starter-card {
    background: #101624;
    border: 1px solid #1e293d;
    border-radius: 10px;
    padding: 0.9rem 1rem;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    text-align: left;
    transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
  }

  .starter-card:hover {
    border-color: #2f4366;
    background: #141c2e;
    transform: translateY(-1px);
  }

  .starter-title {
    font-size: 0.85rem;
    font-weight: 600;
    color: #f1f5f9;
  }

  .starter-preview {
    font-size: 0.79rem;
    color: #8b9bb4;
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* MESSAGE TURNS */
  .turn {
    display: flex;
    width: 100%;
  }

  .user-turn {
    justify-content: flex-end;
  }

  .user-bubble {
    max-width: 78%;
    background: #16263f;
    border: 1px solid #22395c;
    border-radius: 16px 16px 4px 16px;
    padding: 0.75rem 1.05rem;
    color: #f1f5f9;
  }

  .user-text {
    font-size: 0.94rem;
    line-height: 1.58;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .att-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }

  .att-img {
    max-width: 220px;
    max-height: 160px;
    border-radius: 8px;
    border: 1px solid #29436b;
  }

  .att-file {
    font-size: 0.75rem;
    color: #7dd3fc;
  }

  .assistant-turn {
    align-items: flex-start;
    gap: 0.85rem;
  }

  .assistant-avatar {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 7px;
    background: #121c30;
    border: 1px solid #223250;
    color: #38bdf8;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
  }

  .assistant-content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }

  .assistant-meta {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.55rem;
  }

  .assistant-label {
    font-size: 0.86rem;
    font-weight: 600;
    color: #f8fafc;
  }

  .meta-muted {
    font-size: 0.74rem;
    color: #64748b;
  }

  /* MCP TOOL TRACE */
  .tool-trace {
    background: #0e1422;
    border: 1px solid #1d283d;
    border-radius: 8px;
    overflow: hidden;
  }

  .tool-trace-head {
    width: 100%;
    background: transparent;
    border: none;
    padding: 0.52rem 0.8rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    color: #cbd5e1;
    font-size: 0.79rem;
    cursor: pointer;
    text-align: left;
  }

  .tool-trace-head:hover {
    background: rgba(148, 163, 184, 0.05);
  }

  .tool-trace-summary {
    color: #94a3b8;
  }

  .tool-trace-summary span {
    color: #7dd3fc;
  }

  .tool-toggle {
    color: #64748b;
    font-size: 0.75rem;
    white-space: nowrap;
  }

  .tool-trace-body {
    border-top: 1px solid #1a2438;
    padding: 0.7rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .tool-entry-top {
    display: flex;
    justify-content: space-between;
    font-size: 0.75rem;
    color: #7dd3fc;
    margin-bottom: 0.4rem;
  }

  .tool-io-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.65rem;
  }

  .io-cap {
    font-size: 0.7rem;
    color: #64748b;
    margin-bottom: 0.25rem;
  }

  .tool-io-grid pre {
    margin: 0;
    background: #070a11;
    border: 1px solid #182234;
    border-radius: 6px;
    padding: 0.5rem 0.65rem;
    font-size: 0.73rem;
    color: #cbd5e1;
    overflow-x: auto;
    max-height: 170px;
  }

  .status-line {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    font-size: 0.85rem;
    color: #94a3b8;
    padding: 0.25rem 0;
  }

  .spinner {
    width: 13px;
    height: 13px;
    border: 2px solid #24344f;
    border-top-color: #38bdf8;
    border-radius: 50%;
    animation: spin 0.75s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .caret {
    display: inline-block;
    width: 7px;
    height: 14px;
    background: #38bdf8;
    margin-left: 3px;
    vertical-align: middle;
    animation: blink 0.9s steps(1) infinite;
  }

  @keyframes blink {
    50% {
      opacity: 0;
    }
  }

  .msg-actions {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    padding-top: 0.15rem;
  }

  .action-link {
    background: none;
    border: none;
    color: #64748b;
    font-size: 0.76rem;
    font-weight: 500;
    cursor: pointer;
    padding: 0;
  }

  .action-link:hover {
    color: #e2e8f0;
  }

  /* ERROR RECOVERY CARD */
  .error-card {
    background: #17111a;
    border: 1px solid #4c2330;
    border-radius: 10px;
    padding: 0.95rem 1.1rem;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
  }

  .error-title {
    font-size: 0.86rem;
    font-weight: 600;
    color: #fca5a5;
  }

  .error-detail {
    font-size: 0.81rem;
    color: #cbd5e1;
    line-height: 1.5;
    margin-top: 0.2rem;
  }

  .error-actions {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    flex-wrap: wrap;
  }

  .btn-recover {
    background: #0ea5e9;
    color: #ffffff;
    border: none;
    border-radius: 6px;
    padding: 0.42rem 0.85rem;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
  }

  .btn-recover:hover {
    background: #0284c7;
  }

  /* FLOATING COMPOSER */
  .composer-wrap {
    flex-shrink: 0;
    padding: 0.5rem 1.5rem 1.25rem 1.5rem;
    background: linear-gradient(180deg, rgba(11, 15, 25, 0) 0%, #0b0f19 28%);
  }

  .composer-card {
    max-width: 740px;
    margin: 0 auto;
    background: #121826;
    border: 1px solid #243047;
    border-radius: 16px;
    padding: 0.7rem 0.85rem 0.55rem 0.85rem;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    transition: border-color 0.16s ease, box-shadow 0.16s ease;
  }

  .composer-card:focus-within {
    border-color: #0ea5e9;
    box-shadow: 0 0 0 3px rgba(14, 165, 233, 0.12);
  }

  .pending-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    padding-bottom: 0.3rem;
  }

  .pending-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    background: #0b101b;
    border: 1px solid #24324c;
    border-radius: 7px;
    padding: 0.25rem 0.5rem;
    font-size: 0.75rem;
    color: #cbd5e1;
  }

  .pending-thumb {
    width: 24px;
    height: 24px;
    object-fit: cover;
    border-radius: 4px;
  }

  .pending-rm {
    background: none;
    border: none;
    color: #94a3b8;
    cursor: pointer;
    font-size: 0.95rem;
    line-height: 1;
    padding: 0;
  }

  .composer-card textarea {
    width: 100%;
    background: transparent;
    border: none;
    color: #f8fafc;
    font-family: inherit;
    font-size: 0.94rem;
    line-height: 1.55;
    resize: none;
    min-height: 28px;
    max-height: 180px;
    padding: 0.2rem 0.25rem;
  }

  .composer-card textarea:focus {
    outline: none;
  }

  .composer-card textarea::placeholder {
    color: #64748b;
  }

  .composer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-top: 0.25rem;
  }

  .composer-left,
  .composer-right {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .sr-file {
    display: none;
  }

  .tool-icon-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    background: transparent;
    border: none;
    color: #94a3b8;
    font-size: 0.79rem;
    font-weight: 500;
    padding: 0.35rem 0.55rem;
    border-radius: 7px;
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease;
  }

  .tool-icon-btn:hover:not(:disabled) {
    background: #1a2438;
    color: #f1f5f9;
  }

  .enter-hint {
    font-size: 0.73rem;
    color: #475569;
  }

  .send-circle {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    border: none;
    background: #0ea5e9;
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.15s ease, opacity 0.15s ease;
  }

  .send-circle:hover:not(:disabled) {
    background: #0284c7;
  }

  .send-circle:disabled {
    background: #1e293b;
    color: #64748b;
    cursor: not-allowed;
  }

  .send-circle.stop {
    background: #dc2626;
  }

  .send-circle.stop:hover {
    background: #b91c1c;
  }

  @media (max-width: 820px) {
    .starter-grid,
    .tool-io-grid {
      grid-template-columns: 1fr;
    }

    .enter-hint {
      display: none;
    }
  }
</style>
