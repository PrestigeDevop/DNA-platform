<script lang="ts">
  import { onMount, onDestroy, createEventDispatcher } from 'svelte';
  import { browser } from '$app/environment';

  export let value: string = '';
  export let language: string = 'javascript';
  export let readOnly: boolean = false;
  export let height: string = '240px';
  export let lineNumbers: 'on' | 'off' = 'on';
  export let minimap: boolean = false;
  export let placeholder: string = '';
  export let enableLsp: boolean = true;
  export let upstreamSchema: Record<string, { type: string; description?: string }> = {
    sequence: { type: 'string', description: 'Upstream DNA/RNA nucleotide sequence' },
    gcPercentage: { type: 'number', description: 'Computed GC content percentage (0-100)' },
    selectedSpacer: { type: 'string', description: '20-nt CRISPR-Cas9 protospacer sequence' }
  };

  const dispatch = createEventDispatcher();
  let containerEl: HTMLDivElement;
  let editor: any = null;
  let monacoInstance: any = null;
  let diagTimer: ReturnType<typeof setTimeout> | null = null;
  let lspDiagnosticsCount = 0;
  let lspReady = false;

  const langMap: Record<string, string> = {
    javascript: 'javascript',
    js: 'javascript',
    csharp: 'csharp',
    cs: 'csharp',
    python: 'python',
    py: 'python',
    bash: 'shell',
    shell: 'shell',
    json: 'json'
  };

  function resolveMonacoLang(lang: string): string {
    return langMap[(lang || 'javascript').toLowerCase()] || 'javascript';
  }

  async function runLspDiagnostics(text: string, lang: string) {
    if (!enableLsp || !editor || !monacoInstance) return;
    const model = editor.getModel();
    if (!model) return;

    try {
      const res = await fetch('/api/lsp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'textDocument/didChange',
          params: {
            textDocument: {
              uri: `inmemory://studio/file.${lang === 'csharp' ? 'cs' : lang === 'python' ? 'py' : 'js'}`,
              languageId: lang
            },
            text
          }
        })
      });

      if (!res.ok) return;
      const data = await res.json();
      const diagnostics = data?.result?.diagnostics || [];
      lspDiagnosticsCount = diagnostics.length;
      lspReady = true;

      const markers = diagnostics.map((d: any) => ({
        startLineNumber: (d.range?.start?.line ?? 0) + 1,
        startColumn: (d.range?.start?.character ?? 0) + 1,
        endLineNumber: (d.range?.end?.line ?? 0) + 1,
        endColumn: Math.max((d.range?.end?.character ?? 1) + 1, 2),
        message: d.message || 'Diagnostic warning',
        source: d.source || 'dna-lsp',
        severity:
          d.severity === 1
            ? monacoInstance.MarkerSeverity.Error
            : d.severity === 2
              ? monacoInstance.MarkerSeverity.Warning
              : monacoInstance.MarkerSeverity.Info
      }));

      monacoInstance.editor.setModelMarkers(model, 'dna-lsp', markers);
    } catch {
      // Non-blocking LSP diagnostics
    }
  }

  function scheduleDiagnostics(text: string, lang: string) {
    if (!enableLsp) return;
    if (diagTimer) clearTimeout(diagTimer);
    diagTimer = setTimeout(() => {
      runLspDiagnostics(text, lang);
    }, 350);
  }

  function registerLspCompletionProviders(monaco: any) {
    const win = window as any;
    if (win.__dnaLspProvidersRegistered) return;
    win.__dnaLspProvidersRegistered = true;

    for (const monacoLang of ['csharp', 'python', 'javascript']) {
      monaco.languages.registerCompletionItemProvider(monacoLang, {
        triggerCharacters: ['.', '[', '@'],
        provideCompletionItems: async (model: any, position: any) => {
          try {
            const word = model.getWordUntilPosition(position);
            const range = {
              startLineNumber: position.lineNumber,
              endLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endColumn: word.endColumn
            };

            const res = await fetch('/api/lsp', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: Date.now(),
                method: 'textDocument/completion',
                params: {
                  textDocument: { languageId: monacoLang },
                  text: model.getValue(),
                  position: { line: position.lineNumber - 1, character: position.column - 1 },
                  upstreamSchema: win.__dnaLspUpstreamSchema || {}
                }
              })
            });

            if (!res.ok) return { suggestions: [] };
            const data = await res.json();
            const items = data?.result?.items || [];

            return {
              suggestions: items.map((item: any) => ({
                label: item.label,
                kind:
                  item.kind === 5
                    ? monaco.languages.CompletionItemKind.Field
                    : item.kind === 2
                      ? monaco.languages.CompletionItemKind.Method
                      : monaco.languages.CompletionItemKind.Snippet,
                detail: item.detail || 'DNA Platform LSP',
                documentation: item.documentation || '',
                insertText: item.insertText || item.label,
                range
              }))
            };
          } catch {
            return { suggestions: [] };
          }
        }
      });
    }
  }

  $: if (browser && upstreamSchema) {
    (window as any).__dnaLspUpstreamSchema = upstreamSchema;
  }

  onMount(async () => {
    if (!browser) return;
    (window as any).__dnaLspUpstreamSchema = upstreamSchema;

    try {
      monacoInstance = await import('monaco-editor');

      monacoInstance.editor.defineTheme('dna-dark-theme', {
        base: 'vs-dark',
        inherit: true,
        rules: [
          { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
          { token: 'keyword', foreground: '38bdf8' },
          { token: 'identifier', foreground: 'e2e8f0' },
          { token: 'string', foreground: '34d399' },
          { token: 'number', foreground: 'fbbf24' },
          { token: 'delimiter', foreground: '94a3b8' }
        ],
        colors: {
          'editor.background': '#07090e',
          'editor.foreground': '#e2e8f0',
          'editorCursor.foreground': '#38bdf8',
          'editor.lineHighlightBackground': '#0f172a',
          'editorLineNumber.foreground': '#334155',
          'editorLineNumber.activeForeground': '#38bdf8',
          'editor.selectionBackground': '#1e3a5f',
          'editor.inactiveSelectionBackground': '#0f2744'
        }
      });

      if (enableLsp) {
        registerLspCompletionProviders(monacoInstance);
      }

      editor = monacoInstance.editor.create(containerEl, {
        value: value || '',
        language: resolveMonacoLang(language),
        theme: 'dna-dark-theme',
        automaticLayout: true,
        readOnly,
        lineNumbers,
        minimap: { enabled: minimap },
        fontSize: 13,
        fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Consolas, monospace",
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        tabSize: 2,
        padding: { top: 8, bottom: 8 },
        suggestOnTriggerCharacters: true,
        quickSuggestions: true
      });

      editor.onDidChangeModelContent(() => {
        const val = editor.getValue();
        if (val !== value) {
          value = val;
          dispatch('change', val);
        }
        scheduleDiagnostics(val, language);
      });

      if (enableLsp && value) {
        scheduleDiagnostics(value, language);
      }
    } catch (err) {
      console.warn('[MonacoEditor] Failed to load Monaco locally, using fallback:', err);
    }
  });

  $: if (editor && value !== undefined && value !== editor.getValue()) {
    editor.setValue(value || '');
    scheduleDiagnostics(value || '', language);
  }

  $: if (editor && monacoInstance && language) {
    const model = editor.getModel();
    if (model) {
      monacoInstance.editor.setModelLanguage(model, resolveMonacoLang(language));
      scheduleDiagnostics(editor.getValue(), language);
    }
  }

  onDestroy(() => {
    if (diagTimer) clearTimeout(diagTimer);
    if (editor) {
      editor.dispose();
      editor = null;
    }
  });
</script>

<div class="monaco-wrapper" style="height: {height};" bind:this={containerEl}>
  {#if !editor}
    <textarea
      class="fallback-textarea font-mono"
      style="height: {height};"
      bind:value
      on:input={() => dispatch('change', value)}
      {placeholder}
      {readOnly}
    ></textarea>
  {/if}
  {#if enableLsp && lspReady && lspDiagnosticsCount > 0}
    <div class="lsp-diag-pill" title="LSP diagnostics reported by /api/lsp">
      LSP: {lspDiagnosticsCount} issue{lspDiagnosticsCount === 1 ? '' : 's'}
    </div>
  {/if}
</div>

<style>
  .monaco-wrapper {
    width: 100%;
    position: relative;
    border: 1px solid #1e293b;
    border-radius: 6px;
    overflow: hidden;
    background: #07090e;
  }
  .fallback-textarea {
    width: 100%;
    height: 100%;
    background: #07090e;
    color: #38bdf8;
    border: none;
    font-size: 13px;
    line-height: 1.5;
    padding: 10px;
    resize: none;
    outline: none;
    box-sizing: border-box;
  }
  .lsp-diag-pill {
    position: absolute;
    right: 10px;
    bottom: 6px;
    z-index: 5;
    font-size: 11px;
    font-family: ui-monospace, monospace;
    padding: 2px 8px;
    border-radius: 4px;
    background: rgba(239, 68, 68, 0.2);
    border: 1px solid rgba(239, 68, 68, 0.45);
    color: #fca5a5;
    pointer-events: none;
  }
</style>
