<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { api } from '$lib/services/api';

  export interface LocalModelConfig {
    id: string;
    name: string;
    modelId: string;
    provider: string;
    endpoint: string;
    apiKeyEnvVar?: string;
    envConfigured?: boolean;
    contextWindow: number;
    maxTokens: number;
    supportsStreaming: boolean;
    supportsTools: boolean;
    supportsVision: boolean;
    isDefault?: boolean;
    isBuiltin?: boolean;
    description?: string;
    updatedAt?: string;
  }

  export interface ManagedAgent {
    id: string;
    name: string;
    type: string;
    summary?: string;
    prompt: string;
    model: string;
    endpoint?: string;
    assignedSkills: string[];
    isBuiltin: boolean;
  }

  export interface McpToolOption {
    id: string;
    name: string;
    serverId: string;
    serverName: string;
    description: string;
  }

  interface DiscoveredRuntime {
    provider: string;
    name: string;
    endpoint: string;
    online: boolean;
    latencyMs: number;
    models: string[];
    detail: string;
  }

  export let models: LocalModelConfig[] = [];
  export let agents: ManagedAgent[] = [];
  export let mcpToolOptions: McpToolOption[] = [];

  const dispatch = createEventDispatcher<{
    modelsChanged: LocalModelConfig[];
    agentsChanged: void;
    openAgentChat: ManagedAgent;
  }>();

  let subTab: 'models' | 'agents' = 'models';
  let notice = '';
  let errorMsg = '';

  // Discovery & testing state
  let scanning = false;
  let discoveredRuntimes: DiscoveredRuntime[] = [];
  let testStatusById: Record<string, { testing?: boolean; online?: boolean; latencyMs?: number; detail?: string }> = {};

  // Model editor modal
  let showModelModal = false;
  let editingModelId: string | null = null;
  let modelForm = {
    name: '',
    modelId: '',
    provider: 'ollama',
    endpoint: 'http://127.0.0.1:11434/v1',
    apiKeyEnvVar: '',
    contextWindow: 32768,
    maxTokens: 4096,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    isDefault: false,
    description: ''
  };

  // Agent editor modal
  let showAgentModal = false;
  let editingAgent: ManagedAgent | null = null;
  let agentForm = {
    name: '',
    type: 'ScientificAgent',
    model: 'copilot-local-onnx',
    prompt: 'You are a computational biology assistant specializing in genomics and bioinformatics.',
    assignedSkills: [
      'dna-bioinformatics/reverse_complement',
      'dna-bioinformatics/gc_skew_analysis',
      'crispr-cas9-optimizer/crispr_scan_spacers'
    ] as string[]
  };

  const PROVIDER_PRESETS: Array<{ id: string; label: string; endpoint: string; sampleModel: string }> = [
    { id: 'in-process', label: 'In-Process Local', endpoint: 'in-process://copilot-local', sampleModel: 'copilot-local-onnx' },
    { id: 'ollama', label: 'Ollama', endpoint: 'http://127.0.0.1:11434/v1', sampleModel: 'qwen2.5-coder:7b' },
    { id: 'foundry-local', label: 'Foundry Local', endpoint: 'http://127.0.0.1:5272/v1', sampleModel: 'Phi-4-mini-instruct' },
    { id: 'lm-studio', label: 'LM Studio', endpoint: 'http://127.0.0.1:1234/v1', sampleModel: 'llama-3.2-3b-instruct' },
    { id: 'vllm', label: 'vLLM Local', endpoint: 'http://127.0.0.1:8000/v1', sampleModel: 'meta-llama/Llama-3.1-8B-Instruct' },
    { id: 'azure-openai', label: 'Azure / OpenAI API', endpoint: 'https://your-resource.openai.azure.com/openai/v1', sampleModel: 'gpt-4o' }
  ];

  const SAFE_ENV_VARS = [
    { value: '', label: 'None (Local loopback, no auth needed)' },
    { value: 'LOCAL_LLM_API_KEY', label: 'LOCAL_LLM_API_KEY (from server .env)' },
    { value: 'AZURE_OPENAI_API_KEY', label: 'AZURE_OPENAI_API_KEY (from server .env)' },
    { value: 'OPENAI_API_KEY', label: 'OPENAI_API_KEY (from server .env)' }
  ];

  function flashNotice(msg: string) {
    notice = msg;
    errorMsg = '';
    setTimeout(() => {
      if (notice === msg) notice = '';
    }, 3500);
  }

  async function scanLocalRuntimes(autoImport = false) {
    scanning = true;
    errorMsg = '';
    try {
      const res = await fetch('/api/models/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoImport })
      });
      const data = await res.json();
      discoveredRuntimes = data.runtimes || [];
      if (Array.isArray(data.models)) {
        models = data.models;
        dispatch('modelsChanged', models);
      }
      const onlineCount = discoveredRuntimes.filter((r) => r.online).length;
      flashNotice(`Scanned ${discoveredRuntimes.length} local runtimes · ${onlineCount} online`);
    } catch (err: any) {
      errorMsg = err?.message || 'Failed to scan local runtimes';
    } finally {
      scanning = false;
    }
  }

  async function testModel(m: LocalModelConfig) {
    testStatusById = { ...testStatusById, [m.id]: { testing: true } };
    try {
      const res = await fetch('/api/models/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.id })
      });
      const data = await res.json();
      testStatusById = {
        ...testStatusById,
        [m.id]: {
          testing: false,
          online: Boolean(data.online),
          latencyMs: data.latencyMs,
          detail: data.detail
        }
      };
    } catch (err: any) {
      testStatusById = {
        ...testStatusById,
        [m.id]: { testing: false, online: false, detail: err?.message || 'Test failed' }
      };
    }
  }

  async function setDefaultModel(id: string) {
    errorMsg = '';
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-default', id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not set default model');
      models = data.models || models;
      dispatch('modelsChanged', models);
      flashNotice('Default local model updated');
    } catch (err: any) {
      errorMsg = err?.message || 'Failed to update default model';
    }
  }

  async function removeModel(m: LocalModelConfig) {
    errorMsg = '';
    try {
      const res = await fetch(`/api/models?id=${encodeURIComponent(m.id)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete model');
      models = data.models || models.filter((x) => x.id !== m.id);
      dispatch('modelsChanged', models);
      flashNotice(`Removed ${m.name}`);
    } catch (err: any) {
      errorMsg = err?.message || 'Could not remove model';
    }
  }

  function openNewModelModal() {
    editingModelId = null;
    modelForm = {
      name: '',
      modelId: 'llama3.2:latest',
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434/v1',
      apiKeyEnvVar: '',
      contextWindow: 32768,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: false,
      isDefault: false,
      description: ''
    };
    showModelModal = true;
  }

  function openEditModelModal(m: LocalModelConfig) {
    editingModelId = m.id;
    modelForm = {
      name: m.name,
      modelId: m.modelId,
      provider: m.provider,
      endpoint: m.endpoint,
      apiKeyEnvVar: m.apiKeyEnvVar || '',
      contextWindow: m.contextWindow || 32768,
      maxTokens: m.maxTokens || 4096,
      supportsStreaming: m.supportsStreaming !== false,
      supportsTools: m.supportsTools !== false,
      supportsVision: Boolean(m.supportsVision),
      isDefault: Boolean(m.isDefault),
      description: m.description || ''
    };
    showModelModal = true;
  }

  function applyProviderPreset(presetId: string) {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    modelForm.provider = preset.id;
    modelForm.endpoint = preset.endpoint;
    if (!editingModelId) {
      modelForm.modelId = preset.sampleModel;
      if (!modelForm.name.trim()) {
        modelForm.name = `${preset.label} · ${preset.sampleModel}`;
      }
    }
  }

  async function saveModel() {
    if (!modelForm.name.trim() || !modelForm.modelId.trim() || !modelForm.endpoint.trim()) {
      errorMsg = 'Please fill in Display Name, Model ID, and Endpoint URL.';
      return;
    }
    errorMsg = '';
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingModelId ? { id: editingModelId } : {}),
          ...modelForm
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save model');
      models = data.models || models;
      dispatch('modelsChanged', models);
      showModelModal = false;
      flashNotice(`Saved model "${modelForm.name.trim()}"`);
    } catch (err: any) {
      errorMsg = err?.message || 'Failed to save model';
    }
  }

  // Agent Management
  function openCreateAgentModal() {
    editingAgent = null;
    const defaultModel = models.find((m) => m.isDefault)?.modelId || 'copilot-local-onnx';
    agentForm = {
      name: '',
      type: 'ScientificAgent',
      model: defaultModel,
      prompt: 'You are a local bioinformatics AI specialist assisting with DNA sequence analysis, CRISPR design, and code workflows.',
      assignedSkills: [
        'dna-bioinformatics/reverse_complement',
        'dna-bioinformatics/gc_skew_analysis',
        'crispr-cas9-optimizer/crispr_scan_spacers'
      ]
    };
    showAgentModal = true;
  }

  function openEditAgentModal(agent: ManagedAgent) {
    editingAgent = agent;
    agentForm = {
      name: agent.name,
      type: agent.type,
      model: agent.model || 'copilot-local-onnx',
      prompt: agent.prompt,
      assignedSkills: [...agent.assignedSkills]
    };
    showAgentModal = true;
  }

  function toggleAgentTool(toolId: string) {
    if (agentForm.assignedSkills.includes(toolId)) {
      agentForm.assignedSkills = agentForm.assignedSkills.filter((t) => t !== toolId);
    } else {
      agentForm.assignedSkills = [...agentForm.assignedSkills, toolId];
    }
  }

  async function saveAgent() {
    if (!agentForm.name.trim()) return;
    errorMsg = '';
    const promptEnvelope = JSON.stringify({
      systemPrompt: agentForm.prompt.trim(),
      skills: agentForm.assignedSkills
    });

    try {
      if (editingAgent && !editingAgent.isBuiltin) {
        await api.updateAgent(editingAgent.id, {
          name: agentForm.name.trim(),
          type: agentForm.type.trim() || 'ScientificAgent',
          model: agentForm.model,
          prompt: promptEnvelope
        });
        flashNotice(`Updated agent "${agentForm.name.trim()}"`);
      } else if (editingAgent && editingAgent.isBuiltin) {
        // Persist override for built-in agent into SQLite by id or create cloned custom agent
        await api.createAgent({
          name: agentForm.name.trim(),
          type: agentForm.type.trim() || 'ScientificAgent',
          model: agentForm.model,
          prompt: promptEnvelope
        });
        flashNotice(`Saved custom copy "${agentForm.name.trim()}"`);
      } else {
        await api.createAgent({
          name: agentForm.name.trim(),
          type: agentForm.type.trim() || 'ScientificAgent',
          model: agentForm.model,
          prompt: promptEnvelope
        });
        flashNotice(`Created agent "${agentForm.name.trim()}"`);
      }
      showAgentModal = false;
      dispatch('agentsChanged');
    } catch (err: any) {
      errorMsg = err?.message || 'Failed to save agent';
    }
  }

  async function quickAssignAgentModel(agent: ManagedAgent, nextModelId: string) {
    if (agent.isBuiltin) {
      agent.model = nextModelId;
      agents = [...agents];
      flashNotice(`Switched ${agent.name} to ${nextModelId}`);
      return;
    }
    try {
      await api.updateAgent(agent.id, {
        name: agent.name,
        type: agent.type,
        model: nextModelId,
        prompt: JSON.stringify({
          systemPrompt: agent.prompt,
          skills: agent.assignedSkills
        })
      });
      dispatch('agentsChanged');
      flashNotice(`Updated ${agent.name} model to ${nextModelId}`);
    } catch (err: any) {
      errorMsg = err?.message || 'Could not update agent model';
    }
  }

  async function removeAgent(agent: ManagedAgent) {
    if (agent.isBuiltin) return;
    try {
      await api.deleteAgent(agent.id);
      dispatch('agentsChanged');
      flashNotice(`Deleted agent "${agent.name}"`);
    } catch (err: any) {
      errorMsg = err?.message || 'Failed to delete agent';
    }
  }

  onMount(() => {
    scanLocalRuntimes(false);
  });
</script>

<div class="manager-wrap">
  <div class="manager-top">
    <div>
      <h2 class="manager-title">Agent &amp; Model Manager</h2>
      <p class="manager-sub">
        Configure local inference servers (Ollama, Foundry Local, LM Studio, vLLM) and assign models &amp; MCP tools to agents. Credentials stay strictly in server environment variables.
      </p>
    </div>

    <div class="manager-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={subTab === 'models'}
        class="seg-btn"
        class:active={subTab === 'models'}
        on:click={() => (subTab = 'models')}
      >
        Local Models ({models.length})
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={subTab === 'agents'}
        class="seg-btn"
        class:active={subTab === 'agents'}
        on:click={() => (subTab = 'agents')}
      >
        Agents ({agents.length})
      </button>
    </div>
  </div>

  {#if notice}
    <div class="feedback-bar ok">{notice}</div>
  {/if}
  {#if errorMsg}
    <div class="feedback-bar err" role="alert">
      <span>{errorMsg}</span>
      <button type="button" class="link-btn" on:click={() => (errorMsg = '')}>Dismiss</button>
    </div>
  {/if}

  {#if subTab === 'models'}
    <!-- RUNTIME DISCOVERY STRIP -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Local Runtime Detection</h3>
          <p class="panel-desc">
            Probes local loopback ports for active inference daemons. No secrets or cloud API keys required.
          </p>
        </div>
        <div class="head-actions">
          <button
            type="button"
            class="btn-outline"
            disabled={scanning}
            on:click={() => scanLocalRuntimes(true)}
          >
            {scanning ? 'Scanning...' : 'Scan & Auto-Import'}
          </button>
          <button type="button" class="btn-solid" on:click={openNewModelModal}>
            + Add Model
          </button>
        </div>
      </div>

      <div class="runtime-grid">
        {#each discoveredRuntimes as rt}
          <div class="runtime-cell">
            <div class="rt-top">
              <span class="rt-name">{rt.name}</span>
              <span class="rt-state" class:online={rt.online}>
                {rt.online ? '● Online' : '○ Offline'}
              </span>
            </div>
            <div class="rt-endpoint font-mono">{rt.endpoint}</div>
            <div class="rt-meta font-mono tabular-nums">
              {rt.detail}{#if rt.online} · {rt.latencyMs} ms{/if}
            </div>
          </div>
        {/each}
      </div>
    </section>

    <!-- REGISTERED MODELS TABLE -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Registered Inference Models</h3>
          <p class="panel-desc">
            Stored locally in <code>.data/local-models.json</code> (git-ignored). Auth headers reference server <code>.env</code> variable names only.
          </p>
        </div>
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Model</th>
              <th>Provider</th>
              <th>Endpoint</th>
              <th>Capabilities</th>
              <th>Status</th>
              <th class="col-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {#each models as m (m.id)}
              {@const probe = testStatusById[m.id]}
              <tr>
                <td>
                  <div class="cell-primary">
                    {m.name}
                    {#if m.isDefault}
                      <span class="default-mark">· Default</span>
                    {/if}
                  </div>
                  <div class="cell-secondary font-mono">{m.modelId}</div>
                </td>
                <td>
                  <span class="cell-mono font-mono">{m.provider}</span>
                  {#if m.apiKeyEnvVar}
                    <div class="cell-secondary font-mono">
                      env: {m.apiKeyEnvVar} ({m.envConfigured ? 'set' : 'unset'})
                    </div>
                  {/if}
                </td>
                <td class="font-mono cell-endpoint">{m.endpoint}</td>
                <td class="cell-caps">
                  {[
                    m.supportsStreaming ? 'Stream' : null,
                    m.supportsTools ? 'MCP Tools' : null,
                    m.supportsVision ? 'Vision' : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  <div class="cell-secondary font-mono tabular-nums">
                    {(m.contextWindow / 1024).toFixed(0)}k ctx
                  </div>
                </td>
                <td>
                  {#if probe?.testing}
                    <span class="status-muted">Testing...</span>
                  {:else if probe}
                    <span class="rt-state" class:online={probe.online}>
                      {probe.online ? `● Ready (${probe.latencyMs} ms)` : '✖ Unreachable'}
                    </span>
                  {:else if m.provider === 'in-process'}
                    <span class="rt-state online">● Auto-Ready</span>
                  {:else}
                    <span class="status-muted">Not tested</span>
                  {/if}
                </td>
                <td class="col-right">
                  <div class="row-actions">
                    <button type="button" class="link-btn" on:click={() => testModel(m)}>
                      Test
                    </button>
                    {#if !m.isDefault}
                      <button type="button" class="link-btn" on:click={() => setDefaultModel(m.id)}>
                        Set default
                      </button>
                    {/if}
                    <button type="button" class="link-btn" on:click={() => openEditModelModal(m)}>
                      Edit
                    </button>
                    {#if m.id !== 'copilot-local-inprocess' && m.id !== 'onnx-smollm2-135m'}
                      <button
                        type="button"
                        class="link-btn danger"
                        on:click={() => removeModel(m)}
                      >
                        Remove
                      </button>
                    {/if}
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {:else}
    <!-- AGENTS MANAGEMENT TAB -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Configured AI Agents</h3>
          <p class="panel-desc">
            Assign any local model and MCP toolset to built-in or custom SQLite agents.
          </p>
        </div>
        <button type="button" class="btn-solid" on:click={openCreateAgentModal}>
          + New Agent
        </button>
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Agent</th>
              <th>Assigned Local Model</th>
              <th>MCP Tools</th>
              <th class="col-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {#each agents as agent (agent.id)}
              <tr>
                <td>
                  <div class="cell-primary">
                    {agent.name}
                    <span class="cell-secondary">· {agent.isBuiltin ? 'Built-in' : 'Custom'}</span>
                  </div>
                  <div class="cell-secondary">{agent.type}</div>
                </td>
                <td>
                  <select
                    class="inline-select font-mono"
                    value={agent.model}
                    on:change={(e) => quickAssignAgentModel(agent, e.currentTarget.value)}
                  >
                    {#each models as m}
                      <option value={m.modelId}>{m.name}</option>
                    {/each}
                  </select>
                </td>
                <td class="font-mono tabular-nums">
                  {agent.assignedSkills.length} enabled
                </td>
                <td class="col-right">
                  <div class="row-actions">
                    <button
                      type="button"
                      class="link-btn accent"
                      on:click={() => dispatch('openAgentChat', agent)}
                    >
                      Open chat
                    </button>
                    <button
                      type="button"
                      class="link-btn"
                      on:click={() => openEditAgentModal(agent)}
                    >
                      {agent.isBuiltin ? 'Clone & edit' : 'Edit'}
                    </button>
                    {#if !agent.isBuiltin}
                      <button
                        type="button"
                        class="link-btn danger"
                        on:click={() => removeAgent(agent)}
                      >
                        Delete
                      </button>
                    {/if}
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
</div>

<!-- ADD / EDIT MODEL MODAL -->
{#if showModelModal}
  <div class="modal-backdrop" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-head">
        <h3>{editingModelId ? 'Edit Local Model' : 'Register Local Inference Model'}</h3>
        <button type="button" class="close-btn" on:click={() => (showModelModal = false)}>×</button>
      </div>

      <div class="modal-body">
        <div class="preset-row">
          {#each PROVIDER_PRESETS as p}
            <button
              type="button"
              class="preset-btn"
              class:selected={modelForm.provider === p.id}
              on:click={() => applyProviderPreset(p.id)}
            >
              {p.label}
            </button>
          {/each}
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="m-name">Display Name</label>
            <input
              id="m-name"
              type="text"
              bind:value={modelForm.name}
              placeholder="e.g. Ollama · Llama 3.2"
            />
          </div>
          <div class="field">
            <label for="m-id">Model ID (sent to server)</label>
            <input
              id="m-id"
              type="text"
              class="font-mono"
              bind:value={modelForm.modelId}
              placeholder="e.g. qwen2.5-coder:7b"
            />
          </div>
        </div>

        <div class="field">
          <label for="m-endpoint">Inference Endpoint URL</label>
          <input
            id="m-endpoint"
            type="text"
            class="font-mono"
            bind:value={modelForm.endpoint}
            placeholder="http://127.0.0.1:11434/v1"
          />
          <span class="field-hint">
            Local servers use http://127.0.0.1:... or in-process://copilot-local. Remote hosts require https://.
          </span>
        </div>

        <div class="field">
          <label for="m-env">Server Environment Variable for Optional Auth Header</label>
          <select id="m-env" bind:value={modelForm.apiKeyEnvVar}>
            {#each SAFE_ENV_VARS as ev}
              <option value={ev.value}>{ev.label}</option>
            {/each}
          </select>
          <span class="field-hint">
            For GitHub security, raw API keys are never entered or saved here — define the variable locally in your git-ignored <code>.env</code> file.
          </span>
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="m-ctx">Context Window</label>
            <input id="m-ctx" type="number" bind:value={modelForm.contextWindow} min="2048" step="1024" />
          </div>
          <div class="field">
            <label for="m-max">Max Output Tokens</label>
            <input id="m-max" type="number" bind:value={modelForm.maxTokens} min="256" step="256" />
          </div>
        </div>

        <div class="check-row">
          <label><input type="checkbox" bind:checked={modelForm.supportsStreaming} /> SSE Streaming</label>
          <label><input type="checkbox" bind:checked={modelForm.supportsTools} /> MCP Tool Calling</label>
          <label><input type="checkbox" bind:checked={modelForm.supportsVision} /> Multimodal Vision</label>
          <label><input type="checkbox" bind:checked={modelForm.isDefault} /> Set as Default</label>
        </div>
      </div>

      <div class="modal-foot">
        <button type="button" class="btn-outline" on:click={() => (showModelModal = false)}>
          Cancel
        </button>
        <button type="button" class="btn-solid" on:click={saveModel}>
          Save Model
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- ADD / EDIT AGENT MODAL -->
{#if showAgentModal}
  <div class="modal-backdrop" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-head">
        <h3>
          {editingAgent ? (editingAgent.isBuiltin ? 'Clone Built-in Agent' : 'Edit Agent') : 'Create New Agent'}
        </h3>
        <button type="button" class="close-btn" on:click={() => (showAgentModal = false)}>×</button>
      </div>

      <div class="modal-body">
        <div class="form-grid-2">
          <div class="field">
            <label for="a-name">Agent Name</label>
            <input id="a-name" type="text" bind:value={agentForm.name} placeholder="e.g. CRISPR Reviewer" />
          </div>
          <div class="field">
            <label for="a-type">Role / Type</label>
            <input id="a-type" type="text" bind:value={agentForm.type} />
          </div>
        </div>

        <div class="field">
          <label for="a-model">Assigned Local Model</label>
          <select id="a-model" bind:value={agentForm.model}>
            {#each models as m}
              <option value={m.modelId}>{m.name} ({m.provider})</option>
            {/each}
          </select>
        </div>

        <div class="field">
          <label for="a-prompt">System Instructions</label>
          <textarea id="a-prompt" rows="3" bind:value={agentForm.prompt}></textarea>
        </div>

        <div class="field">
          <span class="field-label">Enabled MCP Tools ({agentForm.assignedSkills.length})</span>
          <div class="tools-box">
            {#each mcpToolOptions as opt}
              <label class="tool-item">
                <input
                  type="checkbox"
                  checked={agentForm.assignedSkills.includes(opt.id)}
                  on:change={() => toggleAgentTool(opt.id)}
                />
                <span class="font-mono tool-name">{opt.name}</span>
                <span class="tool-srv">{opt.serverName}</span>
              </label>
            {/each}
          </div>
        </div>
      </div>

      <div class="modal-foot">
        <button type="button" class="btn-outline" on:click={() => (showAgentModal = false)}>
          Cancel
        </button>
        <button type="button" class="btn-solid" disabled={!agentForm.name.trim()} on:click={saveAgent}>
          Save Agent
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .manager-wrap {
    flex: 1;
    overflow-y: auto;
    padding: 1.75rem 2rem 2.5rem 2rem;
    max-width: 1180px;
    width: 100%;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .manager-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1.25rem;
    flex-wrap: wrap;
  }

  .manager-title {
    margin: 0 0 0.3rem 0;
    font-size: 1.3rem;
    font-weight: 600;
    color: #f8fafc;
  }

  .manager-sub {
    margin: 0;
    font-size: 0.875rem;
    color: #94a3b8;
    max-width: 68ch;
    line-height: 1.5;
  }

  .manager-tabs {
    display: inline-flex;
    background: #0e1420;
    border: 1px solid #1e293b;
    border-radius: 8px;
    padding: 3px;
    gap: 3px;
    flex-shrink: 0;
  }

  .seg-btn {
    background: transparent;
    border: none;
    color: #94a3b8;
    font-size: 0.82rem;
    font-weight: 500;
    padding: 0.42rem 0.9rem;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .seg-btn:hover {
    color: #e2e8f0;
  }

  .seg-btn.active {
    background: #1a2438;
    color: #f8fafc;
  }

  .feedback-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.65rem 0.95rem;
    border-radius: 8px;
    font-size: 0.84rem;
  }

  .feedback-bar.ok {
    background: rgba(16, 185, 129, 0.1);
    border: 1px solid rgba(16, 185, 129, 0.3);
    color: #6ee7b7;
  }

  .feedback-bar.err {
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.32);
    color: #fca5a5;
  }

  .panel {
    background: #0d121d;
    border: 1px solid #1e293b;
    border-radius: 10px;
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .panel-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .panel-head h3 {
    margin: 0 0 0.25rem 0;
    font-size: 0.98rem;
    font-weight: 600;
    color: #f1f5f9;
  }

  .panel-desc {
    margin: 0;
    font-size: 0.82rem;
    color: #94a3b8;
  }

  .panel-desc code {
    color: #7dd3fc;
    font-size: 0.78rem;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }

  .btn-solid {
    background: #0ea5e9;
    color: #ffffff;
    border: none;
    border-radius: 7px;
    padding: 0.5rem 0.95rem;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  .btn-solid:hover:not(:disabled) {
    background: #0284c7;
  }

  .btn-solid:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .btn-outline {
    background: transparent;
    color: #cbd5e1;
    border: 1px solid #263449;
    border-radius: 7px;
    padding: 0.48rem 0.9rem;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
  }

  .btn-outline:hover:not(:disabled) {
    border-color: #3b4f6e;
    color: #f8fafc;
    background: #131c2e;
  }

  .runtime-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(205px, 1fr));
    gap: 0.75rem;
  }

  .runtime-cell {
    background: #090d16;
    border: 1px solid #1b2538;
    border-radius: 8px;
    padding: 0.8rem 0.9rem;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .rt-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .rt-name {
    font-size: 0.84rem;
    font-weight: 600;
    color: #e2e8f0;
  }

  .rt-state {
    font-size: 0.75rem;
    font-weight: 500;
    color: #64748b;
    white-space: nowrap;
  }

  .rt-state.online {
    color: #34d399;
  }

  .rt-endpoint {
    font-size: 0.73rem;
    color: #7dd3fc;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rt-meta {
    font-size: 0.74rem;
    color: #64748b;
  }

  .table-scroll {
    overflow-x: auto;
  }

  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.84rem;
  }

  .data-table th {
    text-align: left;
    font-size: 0.75rem;
    font-weight: 600;
    color: #64748b;
    padding: 0.6rem 0.75rem;
    border-bottom: 1px solid #1e293b;
    white-space: nowrap;
  }

  .data-table td {
    padding: 0.75rem;
    border-bottom: 1px solid #151e30;
    vertical-align: middle;
    color: #cbd5e1;
  }

  .data-table tbody tr:last-child td {
    border-bottom: none;
  }

  .data-table tbody tr:hover td {
    background: rgba(148, 163, 184, 0.04);
  }

  .col-right {
    text-align: right;
  }

  .cell-primary {
    font-weight: 600;
    color: #f1f5f9;
  }

  .default-mark {
    font-weight: 500;
    color: #38bdf8;
    font-size: 0.78rem;
  }

  .cell-secondary {
    font-size: 0.75rem;
    color: #64748b;
    margin-top: 0.15rem;
  }

  .cell-mono {
    font-size: 0.78rem;
    color: #94a3b8;
  }

  .cell-endpoint {
    font-size: 0.76rem;
    color: #94a3b8;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cell-caps {
    font-size: 0.78rem;
    color: #cbd5e1;
    white-space: nowrap;
  }

  .status-muted {
    font-size: 0.76rem;
    color: #64748b;
  }

  .row-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    white-space: nowrap;
  }

  .link-btn {
    background: none;
    border: none;
    color: #94a3b8;
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
    padding: 0.2rem 0;
  }

  .link-btn:hover {
    color: #f8fafc;
  }

  .link-btn.accent {
    color: #38bdf8;
  }

  .link-btn.danger:hover {
    color: #f87171;
  }

  .inline-select {
    background: #090d16;
    border: 1px solid #243047;
    color: #e2e8f0;
    border-radius: 6px;
    padding: 0.38rem 0.6rem;
    font-size: 0.78rem;
    max-width: 260px;
  }

  /* MODALS */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(3, 6, 12, 0.75);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    z-index: 60;
  }

  .modal-card {
    width: 100%;
    max-width: 580px;
    background: #0e1420;
    border: 1px solid #243047;
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    max-height: 90vh;
  }

  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1rem 1.25rem;
    border-bottom: 1px solid #1e293b;
  }

  .modal-head h3 {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    color: #f8fafc;
  }

  .close-btn {
    background: none;
    border: none;
    color: #94a3b8;
    font-size: 1.3rem;
    cursor: pointer;
    line-height: 1;
    padding: 0.2rem 0.4rem;
  }

  .modal-body {
    padding: 1.25rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.95rem;
  }

  .modal-foot {
    padding: 0.9rem 1.25rem;
    border-top: 1px solid #1e293b;
    display: flex;
    justify-content: flex-end;
    gap: 0.6rem;
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .preset-btn {
    background: #090d16;
    border: 1px solid #1e293b;
    color: #94a3b8;
    border-radius: 6px;
    padding: 0.35rem 0.65rem;
    font-size: 0.78rem;
    cursor: pointer;
  }

  .preset-btn.selected {
    border-color: #0ea5e9;
    color: #7dd3fc;
    background: rgba(14, 165, 233, 0.12);
  }

  .form-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .field label,
  .field-label {
    font-size: 0.78rem;
    font-weight: 500;
    color: #cbd5e1;
  }

  .field input,
  .field select,
  .field textarea {
    background: #090d16;
    border: 1px solid #243047;
    color: #f1f5f9;
    border-radius: 7px;
    padding: 0.5rem 0.7rem;
    font-size: 0.85rem;
    font-family: inherit;
  }

  .field input:focus,
  .field select:focus,
  .field textarea:focus {
    outline: none;
    border-color: #0ea5e9;
  }

  .field-hint {
    font-size: 0.74rem;
    color: #64748b;
    line-height: 1.45;
  }

  .check-row {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    font-size: 0.82rem;
    color: #cbd5e1;
  }

  .check-row label {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    cursor: pointer;
  }

  .tools-box {
    max-height: 170px;
    overflow-y: auto;
    border: 1px solid #1e293b;
    border-radius: 8px;
    background: #090d16;
    padding: 0.4rem;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tool-item {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.35rem 0.5rem;
    border-radius: 5px;
    cursor: pointer;
    font-size: 0.8rem;
  }

  .tool-item:hover {
    background: rgba(148, 163, 184, 0.08);
  }

  .tool-name {
    color: #e2e8f0;
  }

  .tool-srv {
    margin-left: auto;
    color: #64748b;
    font-size: 0.74rem;
  }
</style>
