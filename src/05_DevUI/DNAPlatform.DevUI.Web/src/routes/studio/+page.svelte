<script lang="ts">
  import { onMount } from 'svelte';
  import MonacoEditor from '$lib/components/MonacoEditor.svelte';
  import AgentChatWorkspace from '$lib/components/AgentChatWorkspace.svelte';

  type StudioTab = 'kernel' | 'authoring' | 'agents';
  let activeTab: StudioTab = 'kernel';

  // ─────────────────────────────────────────────────────────────
  // TAB 1: POLYGLOT KERNEL STATE
  // ─────────────────────────────────────────────────────────────
  type KernelLang = 'csharp' | 'python' | 'javascript' | 'bash';
  const KERNEL_LANGS: KernelLang[] = ['python', 'csharp', 'javascript', 'bash'];
  let kernelLang: KernelLang = 'python';

  const KERNEL_PRESETS: Record<KernelLang, { title: string; code: string; payload: string }> = {
    python: {
      title: 'CSnakes DNA GC Skew & Complement',
      code: `def analyze_dna(sequence: str):\n    seq = sequence.upper()\n    g = seq.count('G')\n    c = seq.count('C')\n    skew = (g - c) / (g + c) if (g + c) > 0 else 0.0\n    comp = {'A': 'T', 'T': 'A', 'C': 'G', 'G': 'C'}\n    rev_comp = "".join(comp.get(base, base) for base in reversed(seq))\n    return {\n        "length": len(seq),\n        "gc_skew": round(skew, 4),\n        "reverse_complement": rev_comp\n    }\n\n# Payload injected as 'payload'\nresult = analyze_dna(payload.get('sequence', 'ATGCGATCGATCGATCG'))\nprint("Analysis complete:", result)`,
      payload: '{\n  "sequence": "ATGCGATCGATCGAATTCGC"\n}'
    },
    csharp: {
      title: '.NET Core System.DateTime & Guid Clock',
      code: `using System;\n\npublic class ClockProvider {\n    public static object GetTimestamp(string label) {\n        return new {\n            Label = label,\n            UtcTime = DateTime.UtcNow.ToString("o"),\n            Ticks = DateTime.UtcNow.Ticks,\n            SessionId = Guid.NewGuid().ToString("N")\n        };\n    }\n}\n\nvar res = ClockProvider.GetTimestamp(payload?.label ?? "Studio_Run");\nConsole.WriteLine($"[C# Core Engine] Timestamp: {res}");`,
      payload: '{\n  "label": "Automated_Bio_Pass"\n}'
    },
    javascript: {
      title: 'V8 Node Sequence Filter & Stats',
      code: `const seq = (payload.sequence || "ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC").toUpperCase();\nconst counts = { A: 0, T: 0, C: 0, G: 0 };\nfor (const char of seq) {\n  if (counts[char] !== undefined) counts[char]++;\n}\nconst gcContent = ((counts.G + counts.C) / seq.length * 100).toFixed(2);\nconsole.log({ length: seq.length, counts, gcContent: gcContent + "%" });`,
      payload: '{\n  "sequence": "ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC"\n}'
    },
    bash: {
      title: 'Shell Toolchain & Mise Environment Probe',
      code: `echo "=== Host Environment ==="\nuname -a\necho "Python: $(python3 --version 2>&1)"\necho "Node:   $(node -v 2>&1)"\necho "Dotnet: $(dotnet --version 2>&1 || echo 'Containerized')"\necho "Payload input: $PAYLOAD_VAR"`,
      payload: '{\n  "PAYLOAD_VAR": "Production_Studio_Context"\n}'
    }
  };

  let kernelCode = KERNEL_PRESETS.python.code;
  let kernelPayload = KERNEL_PRESETS.python.payload;
  let kernelRunning = false;
  let kernelOutput = '';
  let kernelError = '';
  let kernelDurationMs = 0;

  function setKernelLang(lang: KernelLang) {
    kernelLang = lang;
    kernelCode = KERNEL_PRESETS[lang].code;
    kernelPayload = KERNEL_PRESETS[lang].payload;
    kernelOutput = '';
    kernelError = '';
  }

  async function runKernelCode() {
    kernelRunning = true;
    kernelOutput = '';
    kernelError = '';
    const start = performance.now();

    try {
      let parsedPayload = {};
      try {
        parsedPayload = JSON.parse(kernelPayload);
      } catch (e) {
        parsedPayload = { raw: kernelPayload };
      }

      const res = await fetch('/api/polyglot/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: kernelLang,
          code: kernelCode,
          payload: parsedPayload
        })
      });

      const data = await res.json();
      kernelDurationMs = Math.round(performance.now() - start);

      if (data.success) {
        kernelOutput = data.output || data.stdout || JSON.stringify(data.result, null, 2);
      } else {
        kernelError = data.error || data.stderr || 'Execution failed';
        kernelOutput = data.stdout || '';
      }
    } catch (err: any) {
      kernelDurationMs = Math.round(performance.now() - start);
      kernelError = 'Network or server error: ' + (err.message || String(err));
    } finally {
      kernelRunning = false;
    }
  }

  // ─────────────────────────────────────────────────────────────
  // TAB 2: SMART COMPONENT AUTHORING STATE
  // ─────────────────────────────────────────────────────────────
  interface ReflectedSchema {
    className: string;
    description: string;
    category?: string;
    properties: Array<{
      name: string;
      type: string;
      defaultValue?: any;
      default?: any;
      min?: number;
      max?: number;
      options?: string[];
      description?: string;
    }>;
    inputs: Array<{ name: string; type: string }>;
    outputs: Array<{ name: string; type: string }>;
    tools: Array<{ name: string; description: string; parameters: any }>;
    miseToml?: string;
    dnaModuleManifest?: any;
  }

  const AUTHORING_TEMPLATES: Record<'csharp' | 'python', string> = {
    csharp: `using System;
using System.Collections.Generic;
using System.ComponentModel;
using DNAPlatform.Core;

namespace DNAPlatform.Skills.Bioinformatics
{
    [McpServer("gc-window-filter", Version = "1.0.0")]
    [Description("High-throughput sequence GC window analyzer with dynamic thresholds")]
    public class GcWindowFilterSkill
    {
        [Range(10, 200)]
        [Description("Window size for rolling window GC analysis")]
        public int WindowSize { get; set; } = 50;

        [Range(0.0, 100.0)]
        [Description("Minimum GC threshold percentage to pass filter")]
        public double MinGcPercent { get; set; } = 40.0;

        [Description("Require strict IUPAC nucleotide alphabet validation")]
        public bool StrictIupac { get; set; } = true;

        [McpTool("filter_high_gc_windows", "Filters DNA sequence by GC ratio windows")]
        public Dictionary<string, object> Execute(
            [McpParameter("Input DNA sequence", Required = true)] string sequence)
        {
            var upper = sequence.ToUpperInvariant();
            int matches = 0;
            for (int i = 0; i <= upper.Length - WindowSize; i += WindowSize)
            {
                var sub = upper.Substring(i, WindowSize);
                int gc = 0;
                foreach (var c in sub) if (c == 'G' || c == 'C') gc++;
                double pct = (double)gc / WindowSize * 100.0;
                if (pct >= MinGcPercent) matches++;
            }
            return new Dictionary<string, object>
            {
                ["TotalWindows"] = upper.Length / WindowSize,
                ["FilteredMatches"] = matches
            };
        }
    }
}`,
    python: `from typing import Dict, Any

# [Description("Python CSnakes sliding-window GC & motif analyzer")]
class PyGcMotifAnalyzer:
    window_size: int = 30
    min_gc_percent: float = 45.0
    strict_mode: bool = True

    @mcp_tool("py_scan_gc_motifs", "Scans a DNA sequence for high-GC windows using CSnakes Python 3")
    def scan_motifs(self, sequence: str) -> Dict[str, Any]:
        seq = sequence.upper()
        g = seq.count("G")
        c = seq.count("C")
        gc_pct = round(((g + c) / max(len(seq), 1)) * 100.0, 2)
        return {"length": len(seq), "gc_percent": gc_pct, "passes": gc_pct >= self.min_gc_percent}
`
  };

  let authoringLang: 'csharp' | 'python' = 'csharp';
  let authoringCode = AUTHORING_TEMPLATES.csharp;

  let reflectedSchema: ReflectedSchema | null = null;
  let inspectorValues: Record<string, any> = {};
  let reflecting = false;
  let reflectError = '';
  let publishStatus = '';
  let publishing = false;
  let packaging = false;
  let pipelineResult: any = null;
  let syncingMise = false;
  let miseSyncOutput = '';

  function switchAuthoringLang(lang: 'csharp' | 'python') {
    authoringLang = lang;
    authoringCode = AUTHORING_TEMPLATES[lang];
    pipelineResult = null;
    publishStatus = '';
    reflectComponent();
  }

  async function reflectComponent() {
    reflecting = true;
    reflectError = '';
    publishStatus = '';
    try {
      const res = await fetch('/api/authoring/reflect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: authoringCode, language: authoringLang })
      });
      const data = await res.json();
      if (data.success && data.result) {
        reflectedSchema = data.result;
        const vals: Record<string, any> = {};
        for (const p of data.result.properties || []) {
          vals[p.name] = p.defaultValue ?? p.default ?? '';
        }
        inspectorValues = vals;
      } else {
        reflectError = data.error || 'Failed to extract AST schema';
      }
    } catch (e: any) {
      reflectError = 'Reflection error: ' + (e.message || String(e));
    } finally {
      reflecting = false;
    }
  }

  async function publishComponent() {
    if (!reflectedSchema) return;
    publishing = true;
    publishStatus = '';
    try {
      const res = await fetch('/api/authoring/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: reflectedSchema.className || 'CustomSkill',
          description: reflectedSchema.description || 'Custom authored component',
          category: reflectedSchema.category || 'Bioinformatics',
          language: authoringLang,
          code: authoringCode,
          schema: reflectedSchema
        })
      });
      const data = await res.json();
      if (data.success) {
        const filesNote = data.savedFiles?.length ? ` (${data.savedFiles.length} files saved to workspace & SQLite)` : '';
        publishStatus = `✔ Published ${reflectedSchema.className}${filesNote} and registered ${data.toolsCount} MCP tool(s)!`;
      } else {
        publishStatus = `⚠ Publish failed: ${data.error || 'Unknown error'}`;
      }
    } catch (e: any) {
      publishStatus = `⚠ Publish error: ${e.message || String(e)}`;
    } finally {
      publishing = false;
    }
  }

  async function packageAndInstallPipeline() {
    if (!reflectedSchema) return;
    packaging = true;
    pipelineResult = null;
    publishStatus = '';
    try {
      const res = await fetch('/api/mcp/marketplace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'install-module',
          manifest: reflectedSchema.dnaModuleManifest,
          sourceCode: authoringCode,
          miseToml: reflectedSchema.miseToml
        })
      });
      const data = await res.json();
      pipelineResult = data;
      if (data.success) {
        publishStatus = `✔ 4-Stage dna-module.json pipeline completed! Archive SHA-256: ${String(data.sha256 || '').slice(0, 16)}…`;
      } else {
        publishStatus = `⚠ Pipeline halted: ${data.error || 'Security or verification check failed'}`;
      }
    } catch (e: any) {
      publishStatus = `⚠ Packaging pipeline error: ${e.message || String(e)}`;
    } finally {
      packaging = false;
    }
  }

  async function syncMiseToolchains() {
    syncingMise = true;
    miseSyncOutput = '';
    try {
      const res = await fetch('/api/mise/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ miseToml: reflectedSchema?.miseToml || '' })
      });
      const data = await res.json();
      if (data.success) {
        miseSyncOutput = `✔ mise-mcp stdio RPC ok: ${data.output || 'All declared runtimes verified'}`;
      } else {
        miseSyncOutput = `⚠ mise-mcp notice: ${data.error || 'See logs'}`;
      }
    } catch (e: any) {
      miseSyncOutput = `⚠ mise-mcp error: ${e.message || String(e)}`;
    } finally {
      syncingMise = false;
    }
  }

  // ─────────────────────────────────────────────────────────────
  // TAB 3: REAL-TIME AGENT INTERACTION STATE
  // ─────────────────────────────────────────────────────────────
  const STUDIO_AGENTS = [
    {
      id: 'mcp-copilot-agent',
      name: 'Microsoft Copilot Bioinformatician',
      model: 'Microsoft-Copilot-Local-ONNX',
      systemPrompt: 'You are Microsoft Copilot, an expert computational biologist. You analyze sequences, verify reading frames, and synthesize findings using local ONNX runtime reasoning and registered MCP tools.',
      availableTools: [
        'csharp-runtime/get_current_time',
        'sequence-aligner',
        'dna-bioinformatics/reverse_complement',
        'dna-bioinformatics/gc_skew_analysis',
        'crispr-cas9-optimizer/crispr_scan_spacers',
        'mise-mcp/mise_list'
      ]
    },
    {
      id: 'mcp-kilo-agent',
      name: 'Kilo Notebook Data Agent',
      model: 'Phi-3.5-mini-ONNX',
      systemPrompt: 'You are Kilo, a notebook-first computational biology agent. Validate DAG node inputs, execute polyglot cells, and cite verifiable metrics.',
      availableTools: [
        'csharp-runtime/get_current_time',
        'data-transform',
        'validation',
        'filesystem-workspace/read_file'
      ]
    }
  ];

  let selectedAgent = STUDIO_AGENTS[0];
  let grantedTools = [...selectedAgent.availableTools];
  let agentPrompt = 'Report the current C# system time and compute the reverse complement of: ATGGTGCACCTGACTCCTGAGGAGAAGTCTGCC';
  let agentRunning = false;
  let agentResponse: any = null;
  let agentError = '';

  function toggleGrantedTool(tool: string) {
    if (grantedTools.includes(tool)) {
      grantedTools = grantedTools.filter((t) => t !== tool);
    } else {
      grantedTools = [...grantedTools, tool];
    }
  }

  async function executeAgentTest() {
    agentRunning = true;
    agentResponse = null;
    agentError = '';

    try {
      const res = await fetch(`/api/agents/${selectedAgent.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: agentPrompt,
          model: selectedAgent.model,
          grantedTools: grantedTools,
          systemPrompt: selectedAgent.systemPrompt
        })
      });

      const data = await res.json();
      if (data.success || data.response) {
        agentResponse = data;
      } else {
        agentError = data.error || 'Agent execution failed';
      }
    } catch (e: any) {
      agentError = 'Agent chat error: ' + (e.message || String(e));
    } finally {
      agentRunning = false;
    }
  }

  onMount(() => {
    // Initial reflection preview
    reflectComponent();
  });
</script>

<svelte:head>
  <title>Studio Playground — DNA Platform</title>
</svelte:head>

<div class="studio-container">
  <!-- Studio Header -->
  <header class="studio-header">
    <div class="header-titles">
      <h1>🛠️ Studio Playground & Testing Ground</h1>
      <p>End-to-End Testbed for Polyglot Execution, Smart Component Authoring, and MCP Agent Tool Exposition</p>
    </div>

    <!-- Navigation Sub-Tabs -->
    <div class="tab-nav">
      <button
        class="tab-btn"
        class:active={activeTab === 'kernel'}
        on:click={() => (activeTab = 'kernel')}
      >
        <span class="tab-icon">⚡</span>
        <span>Polyglot Kernel</span>
      </button>

      <button
        class="tab-btn"
        class:active={activeTab === 'authoring'}
        on:click={() => (activeTab = 'authoring')}
      >
        <span class="tab-icon">📐</span>
        <span>Smart Component Authoring</span>
      </button>

      <button
        class="tab-btn"
        class:active={activeTab === 'agents'}
        on:click={() => (activeTab = 'agents')}
      >
        <span class="tab-icon">🤖</span>
        <span>Real-Time Agent Interaction</span>
      </button>
    </div>
  </header>

  <!-- TAB 1: POLYGLOT KERNEL -->
  {#if activeTab === 'kernel'}
    <div class="tab-content kernel-tab">
      <div class="control-bar">
        <div class="lang-selector">
          <span class="label">Kernel:</span>
          {#each KERNEL_LANGS as lang}
            <button
              class="lang-pill"
              class:selected={kernelLang === lang}
              on:click={() => setKernelLang(lang)}
            >
              {lang === 'csharp' ? 'C# (.NET Core)' : lang === 'python' ? 'Python (CSnakes)' : lang.toUpperCase()}
            </button>
          {/each}
        </div>

        <button
          class="btn-run"
          on:click={runKernelCode}
          disabled={kernelRunning}
        >
          {kernelRunning ? '⏳ Executing...' : '▶ Run in Kernel'}
        </button>
      </div>

      <div class="grid-split">
        <!-- Code & Payload Panel -->
        <div class="panel code-panel">
          <div class="panel-header">
            <h3>📝 Kernel Code Editor ({kernelLang})</h3>
            <span class="preset-tag">{KERNEL_PRESETS[kernelLang].title}</span>
          </div>
          <div class="editor-wrap">
            <MonacoEditor
              bind:value={kernelCode}
              language={kernelLang === 'csharp' ? 'csharp' : kernelLang === 'python' ? 'python' : 'javascript'}
              readOnly={false}
            />
          </div>

          <div class="payload-section">
            <label for="kernel-payload">📥 Test Payload (JSON):</label>
            <textarea
              id="kernel-payload"
              rows="3"
              bind:value={kernelPayload}
              placeholder="JSON payload provided to kernel as 'payload'"
            ></textarea>
          </div>
        </div>

        <!-- Output Terminal Panel -->
        <div class="panel output-panel">
          <div class="panel-header">
            <h3>🖥️ Execution Output & Telemetry</h3>
            {#if kernelDurationMs > 0}
              <span class="duration-badge">⏱️ {kernelDurationMs} ms</span>
            {/if}
          </div>

          <div class="terminal-body">
            {#if kernelRunning}
              <div class="loading-state">
                <span class="spinner"></span>
                <span>Evaluating script in {kernelLang} runtime sandbox...</span>
              </div>
            {:else if kernelError}
              <div class="error-box">
                <h4>⚠ Execution Error:</h4>
                <pre>{kernelError}</pre>
                {#if kernelOutput}
                  <h4>Standard Output:</h4>
                  <pre>{kernelOutput}</pre>
                {/if}
              </div>
            {:else if kernelOutput}
              <pre class="stdout-box">{kernelOutput}</pre>
            {:else}
              <div class="empty-state">
                <p>Click <strong>▶ Run in Kernel</strong> to evaluate the code in the live runtime sandbox.</p>
                <small>Outputs, return payloads, and standard error streams will appear here.</small>
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {/if}

  <!-- TAB 2: SMART COMPONENT AUTHORING -->
  {#if activeTab === 'authoring'}
    <div class="tab-content authoring-tab">
      <div class="control-bar" style="flex-wrap:wrap;gap:0.75rem;">
        <div class="lang-selector">
          <span class="label">Component Language:</span>
          <button
            class="lang-pill"
            class:selected={authoringLang === 'csharp'}
            on:click={() => switchAuthoringLang('csharp')}
          >
            C# (Unity-Style Reflection)
          </button>
          <button
            class="lang-pill"
            class:selected={authoringLang === 'python'}
            on:click={() => switchAuthoringLang('python')}
          >
            Python (CSnakes Decorators)
          </button>
        </div>

        <div class="btn-group" style="flex-wrap:wrap;">
          <button
            class="btn-secondary"
            on:click={reflectComponent}
            disabled={reflecting}
          >
            {reflecting ? '🔍 Inspecting...' : '🔍 Inspect & Reflect AST'}
          </button>
          <button
            class="btn-secondary"
            on:click={syncMiseToolchains}
            disabled={syncingMise}
          >
            {syncingMise ? '⏳ Syncing mise...' : '⚙️ Sync Runtimes (mise mcp)'}
          </button>
          <button
            class="btn-secondary"
            on:click={packageAndInstallPipeline}
            disabled={packaging || !reflectedSchema}
          >
            {packaging ? '📦 Running 4-Stage Pipeline...' : '🗜️ Package .tar.gz & Install Pipeline'}
          </button>
          <button
            class="btn-run"
            on:click={publishComponent}
            disabled={publishing || !reflectedSchema}
          >
            {publishing ? '📦 Publishing...' : '📦 Publish to Server CRUD'}
          </button>
        </div>
      </div>

      {#if publishStatus}
        <div class="publish-banner">{publishStatus}</div>
      {/if}
      {#if miseSyncOutput}
        <div class="publish-banner" style="background:rgba(14,165,233,0.12);border-color:#0ea5e9;color:#38bdf8;">
          {miseSyncOutput}
        </div>
      {/if}

      <div class="grid-split">
        <!-- Code Editor -->
        <div class="panel code-panel">
          <div class="panel-header">
            <h3>💻 Component Source Code (LSP Enabled)</h3>
            <span class="hint-tag">[McpServer] [McpTool] [Range] Attributes Enabled</span>
          </div>
          <div class="editor-wrap">
            <MonacoEditor
              bind:value={authoringCode}
              language={authoringLang}
              height="480px"
              readOnly={false}
            />
          </div>
        </div>

        <!-- Inspector & Reflected Schema -->
        <div class="panel inspector-panel">
          <div class="panel-header">
            <h3>🎛️ Live Component Inspector & dna-module.json</h3>
            {#if reflectedSchema}
              <span class="class-badge">{reflectedSchema.className}</span>
            {/if}
          </div>

          <div class="inspector-body">
            {#if reflecting}
              <div class="loading-state">
                <span class="spinner"></span>
                <span>Extracting AST tokens and serialized properties...</span>
              </div>
            {:else if reflectError}
              <div class="error-box">
                <pre>{reflectError}</pre>
              </div>
            {:else if reflectedSchema}
              <div class="inspector-card">
                <div class="card-head">
                  <h4>{reflectedSchema.className}</h4>
                  <p class="desc">{reflectedSchema.description || 'No description provided.'}</p>
                </div>

                <!-- Unity-style Live Inspector Controls -->
                <div class="section">
                  <div class="section-title">Unity-Style Inspector Properties ({reflectedSchema.properties?.length || 0}):</div>
                  <div class="props-list">
                    {#each (reflectedSchema.properties || []) as prop}
                      <div class="prop-row" style="justify-content:space-between;flex-wrap:wrap;">
                        <div>
                          <span class="prop-name">{prop.name}</span>
                          <span class="prop-type">({prop.type})</span>
                        </div>
                        <div>
                          {#if prop.type === 'boolean'}
                            <input type="checkbox" bind:checked={inspectorValues[prop.name]} />
                          {:else if prop.type === 'number' && prop.min !== undefined && prop.max !== undefined}
                            <div style="display:flex;align-items:center;gap:0.4rem;">
                              <input type="range" min={prop.min} max={prop.max} step="1" bind:value={inspectorValues[prop.name]} />
                              <span class="prop-val">{inspectorValues[prop.name]}</span>
                            </div>
                          {:else if prop.options && prop.options.length > 0}
                            <select bind:value={inspectorValues[prop.name]} style="background:#1e293b;color:#f1f5f9;border:1px solid #334155;border-radius:4px;padding:2px 6px;">
                              {#each prop.options as opt}
                                <option value={opt}>{opt}</option>
                              {/each}
                            </select>
                          {:else if prop.type === 'number'}
                            <input
                              type="number"
                              bind:value={inspectorValues[prop.name]}
                              style="background:#1e293b;color:#f1f5f9;border:1px solid #334155;border-radius:4px;padding:2px 6px;width:110px;"
                            />
                          {:else}
                            <input
                              type="text"
                              bind:value={inspectorValues[prop.name]}
                              style="background:#1e293b;color:#f1f5f9;border:1px solid #334155;border-radius:4px;padding:2px 6px;width:140px;"
                            />
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>
                </div>

                <!-- Input / Output Ports -->
                <div class="section">
                  <div class="section-title">DAG Connectors:</div>
                  <div class="ports-grid">
                    <div class="port-col">
                      <span class="col-title">Inputs:</span>
                      {#each (reflectedSchema.inputs || []) as inp}
                        <span class="port-tag in">➔ {inp.name} ({inp.type})</span>
                      {/each}
                    </div>
                    <div class="port-col">
                      <span class="col-title">Outputs:</span>
                      {#each (reflectedSchema.outputs || []) as outp}
                        <span class="port-tag out">➔ {outp.name} ({outp.type})</span>
                      {/each}
                    </div>
                  </div>
                </div>

                <!-- MCP Tools Generated -->
                <div class="section">
                  <div class="section-title">Reflected MCP Tool Endpoints ({reflectedSchema.tools?.length || 0}):</div>
                  {#each (reflectedSchema.tools || []) as tool}
                    <div class="mcp-tool-preview" style="margin-bottom:0.4rem;">
                      <code>{tool.name}({(tool.parameters || []).map((p) => `${p.name}: ${p.type}`).join(', ')})</code>
                      <p class="tool-desc">{tool.description || 'Registers dynamically into MCP Tool Registry on publish.'}</p>
                    </div>
                  {/each}
                </div>

                <!-- 4-Stage Packaging Pipeline Trace -->
                {#if pipelineResult?.stages}
                  <div class="section">
                    <div class="section-title">4-Stage Installation Pipeline Trace:</div>
                    <div class="props-list">
                      {#each pipelineResult.stages as st}
                        <div class="prop-row" style="justify-content:space-between;">
                          <span>Stage {st.stage}: {st.name}</span>
                          <span style="color:{st.status === 'passed' ? '#34d399' : '#f87171'};">
                            {st.status.toUpperCase()} — {st.details || st.detail}
                          </span>
                        </div>
                      {/each}
                    </div>
                  </div>
                {/if}

                <!-- Generated dna-module.json & .mise.toml -->
                {#if reflectedSchema.dnaModuleManifest}
                  <div class="section">
                    <div class="section-title">Generated dna-module.json Manifest:</div>
                    <pre style="margin:0;background:#090d16;border:1px solid #334155;padding:0.65rem;border-radius:6px;font-size:0.75rem;color:#38bdf8;max-height:180px;overflow:auto;">{JSON.stringify(reflectedSchema.dnaModuleManifest, null, 2)}</pre>
                  </div>
                {/if}
              </div>
            {:else}
              <div class="empty-state">
                <p>Click <strong>Inspect & Reflect AST</strong> to generate the live serialized inspector interface.</p>
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {/if}

  <!-- TAB 3: REAL-TIME AGENT INTERACTION -->
  {#if activeTab === 'agents'}
    <div class="tab-content agents-tab">
      <AgentChatWorkspace compact={true} />
    </div>
  {/if}
</div>

<style>
  .studio-container {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    padding: 0.5rem;
  }

  .studio-header {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 1rem;
  }

  .header-titles h1 {
    font-size: 1.5rem;
    font-weight: 700;
    color: #f1f5f9;
    margin: 0;
  }

  .header-titles p {
    font-size: 0.875rem;
    color: #94a3b8;
    margin: 0.25rem 0 0 0;
  }

  .tab-nav {
    display: flex;
    gap: 0.5rem;
  }

  .tab-btn {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.6rem 1.2rem;
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 0.5rem;
    color: #94a3b8;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
  }

  .tab-btn:hover {
    background: #334155;
    color: #f8fafc;
  }

  .tab-btn.active {
    background: #0ea5e9;
    border-color: #0284c7;
    color: #ffffff;
    box-shadow: 0 0 12px rgba(14, 165, 233, 0.4);
  }

  .control-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 0.5rem;
    padding: 0.75rem 1rem;
    margin-bottom: 1rem;
  }

  .lang-selector, .agent-selector {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .label {
    font-size: 0.85rem;
    color: #94a3b8;
    font-weight: 600;
  }

  .lang-pill {
    background: #0f172a;
    border: 1px solid #334155;
    color: #cbd5e1;
    padding: 0.4rem 0.8rem;
    border-radius: 0.375rem;
    font-size: 0.8rem;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .lang-pill:hover {
    border-color: #0ea5e9;
  }

  .lang-pill.selected {
    background: #0ea5e9;
    border-color: #38bdf8;
    color: #ffffff;
    font-weight: 600;
  }

  .btn-run {
    background: #10b981;
    color: #ffffff;
    border: none;
    padding: 0.5rem 1.25rem;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .btn-run:hover:not(:disabled) {
    background: #059669;
    box-shadow: 0 0 10px rgba(16, 185, 129, 0.4);
  }

  .btn-run:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .btn-secondary {
    background: #334155;
    color: #f1f5f9;
    border: 1px solid #475569;
    padding: 0.5rem 1rem;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }

  .btn-group {
    display: flex;
    gap: 0.5rem;
  }

  .grid-split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
    min-height: 540px;
  }

  .panel {
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 0.5rem;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .panel-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #0f172a;
    padding: 0.75rem 1rem;
    border-bottom: 1px solid #334155;
  }

  .panel-header h3 {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 600;
    color: #e2e8f0;
  }

  .preset-tag, .duration-badge, .class-badge, .hint-tag, .model-badge {
    font-size: 0.75rem;
    padding: 0.2rem 0.5rem;
    border-radius: 0.25rem;
    background: #334155;
    color: #94a3b8;
  }

  .duration-badge {
    background: rgba(16, 185, 129, 0.2);
    color: #34d399;
  }

  .class-badge {
    background: rgba(14, 165, 233, 0.2);
    color: #38bdf8;
  }

  .editor-wrap {
    flex: 1;
    min-height: 340px;
  }

  .payload-section {
    padding: 0.75rem 1rem;
    border-top: 1px solid #334155;
    background: #0f172a;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .payload-section label {
    font-size: 0.8rem;
    font-weight: 600;
    color: #94a3b8;
  }

  .payload-section textarea {
    background: #1e293b;
    border: 1px solid #334155;
    color: #f1f5f9;
    border-radius: 0.25rem;
    font-family: monospace;
    font-size: 0.8rem;
    padding: 0.5rem;
    resize: vertical;
  }

  .terminal-body, .inspector-body, .setup-body, .trace-body {
    flex: 1;
    padding: 1rem;
    overflow-y: auto;
  }

  .stdout-box {
    margin: 0;
    background: #090d16;
    border: 1px solid #1e293b;
    color: #10b981;
    font-family: monospace;
    font-size: 0.85rem;
    padding: 1rem;
    border-radius: 0.375rem;
    white-space: pre-wrap;
    word-break: break-word;
    height: 100%;
    min-height: 420px;
  }

  .error-box {
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.3);
    border-radius: 0.375rem;
    padding: 1rem;
    color: #f87171;
  }

  .error-box pre {
    white-space: pre-wrap;
    word-break: break-word;
    margin: 0.5rem 0 0 0;
    font-family: monospace;
    font-size: 0.85rem;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 280px;
    color: #64748b;
    text-align: center;
  }

  .loading-state {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    color: #38bdf8;
    padding: 2rem;
    justify-content: center;
  }

  .spinner {
    width: 20px;
    height: 20px;
    border: 2px solid #38bdf8;
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .publish-banner {
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid #10b981;
    color: #34d399;
    padding: 0.6rem 1rem;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    font-weight: 600;
  }

  .inspector-card {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .card-head h4 {
    margin: 0;
    color: #f1f5f9;
    font-size: 1.1rem;
  }

  .card-head .desc {
    margin: 0.25rem 0 0 0;
    font-size: 0.85rem;
    color: #94a3b8;
  }

  .section-title {
    font-size: 0.8rem;
    font-weight: 700;
    color: #94a3b8;
    text-transform: uppercase;
    margin-bottom: 0.5rem;
  }

  .props-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .prop-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    background: #0f172a;
    padding: 0.4rem 0.75rem;
    border-radius: 0.25rem;
    font-family: monospace;
    font-size: 0.825rem;
  }

  .prop-name { color: #f1f5f9; font-weight: 600; }
  .prop-type { color: #38bdf8; }
  .prop-val { color: #e2e8f0; }

  .ports-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }

  .port-col {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .col-title {
    font-size: 0.75rem;
    color: #64748b;
  }

  .port-tag {
    font-size: 0.8rem;
    padding: 0.3rem 0.5rem;
    border-radius: 0.25rem;
    font-family: monospace;
  }

  .port-tag.in { background: rgba(14, 165, 233, 0.15); color: #38bdf8; }
  .port-tag.out { background: rgba(16, 185, 129, 0.15); color: #34d399; }

  .mcp-tool-preview {
    background: #0f172a;
    padding: 0.75rem;
    border-radius: 0.375rem;
    border: 1px solid #334155;
  }

  .mcp-tool-preview code {
    color: #fbbf24;
    font-size: 0.85rem;
  }

  .tool-desc {
    font-size: 0.75rem;
    color: #94a3b8;
    margin: 0.35rem 0 0 0;
  }

  .field-block {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-bottom: 1rem;
  }

  .field-block label, .label-heading {
    font-size: 0.85rem;
    font-weight: 600;
    color: #cbd5e1;
  }

  .field-block textarea {
    background: #0f172a;
    border: 1px solid #334155;
    color: #f1f5f9;
    border-radius: 0.375rem;
    padding: 0.6rem;
    font-size: 0.875rem;
  }

  .tools-matrix {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 0.375rem;
    padding: 0.6rem;
  }

  .tool-checkbox {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.825rem;
    color: #cbd5e1;
    cursor: pointer;
  }

  .system-prompt-peek {
    background: #0f172a;
    border-left: 3px solid #0ea5e9;
    padding: 0.6rem 0.8rem;
    font-size: 0.8rem;
    color: #94a3b8;
  }

  .system-prompt-peek label {
    font-weight: 600;
    color: #cbd5e1;
    display: block;
    margin-bottom: 0.25rem;
  }

  .agent-output-card {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .response-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .status-pill.success {
    background: rgba(16, 185, 129, 0.2);
    color: #34d399;
    font-size: 0.75rem;
    padding: 0.2rem 0.6rem;
    border-radius: 1rem;
    font-weight: 600;
  }

  .model-tag {
    font-size: 0.75rem;
    color: #64748b;
  }

  .text-bubble {
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 0.375rem;
    padding: 0.85rem;
    color: #f1f5f9;
    font-size: 0.9rem;
    line-height: 1.5;
  }

  .tool-calls-trace h4 {
    margin: 0 0 0.5rem 0;
    font-size: 0.85rem;
    color: #94a3b8;
  }

  .call-card {
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 0.375rem;
    margin-bottom: 0.5rem;
    overflow: hidden;
  }

  .call-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #1e293b;
    padding: 0.4rem 0.75rem;
    font-size: 0.8rem;
  }

  .call-name { color: #38bdf8; font-weight: 600; font-family: monospace; }
  .call-dur { color: #64748b; font-size: 0.75rem; }

  .call-io {
    padding: 0.5rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .sub-label {
    font-size: 0.75rem;
    color: #64748b;
    display: block;
  }

  .call-io pre {
    margin: 0;
    background: #090d16;
    padding: 0.4rem;
    border-radius: 0.25rem;
    font-family: monospace;
    font-size: 0.75rem;
    color: #cbd5e1;
    max-height: 120px;
    overflow-y: auto;
  }
</style>
