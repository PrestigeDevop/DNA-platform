import fs from 'fs';
import path from 'path';

export type ModelProviderKind =
  | 'in-process'
  | 'ollama'
  | 'foundry-local'
  | 'lm-studio'
  | 'vllm'
  | 'azure-openai'
  | 'openai-compatible';

export interface LocalModelConfig {
  id: string;
  name: string;
  modelId: string;
  provider: ModelProviderKind;
  endpoint: string;
  /** Optional server-side environment variable NAME (never the raw secret value) */
  apiKeyEnvVar?: string;
  contextWindow: number;
  maxTokens: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  supportsVision: boolean;
  isDefault?: boolean;
  isBuiltin?: boolean;
  description?: string;
  updatedAt: string;
}

export interface DiscoveredRuntime {
  provider: ModelProviderKind;
  name: string;
  endpoint: string;
  online: boolean;
  latencyMs: number;
  models: string[];
  detail: string;
}

export interface AutoSetupSnapshot {
  initialized: boolean;
  activeStrategy: 'local-daemon' | 'in-process';
  defaultModelId: string;
  runtimes: DiscoveredRuntime[];
  lastRunAt: string | null;
}

const ALLOWED_ENV_PREFIXES = [
  'LOCAL_LLM_',
  'AZURE_OPENAI_',
  'OPENAI_',
  'OLLAMA_',
  'FOUNDRY_',
  'VLLM_',
  'COPILOT_'
];

function resolveRepoDataDir(): string {
  let cur = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, 'scripts', '1-bootstrap.mjs'))) {
      return path.join(cur, '.data');
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(process.cwd(), '.data');
}

const DATA_DIR = resolveRepoDataDir();
const REGISTRY_FILE = path.join(DATA_DIR, 'local-models.json');

export function isValidEnvVarName(name?: string): boolean {
  if (!name || !name.trim()) return true;
  const trimmed = name.trim();
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(trimmed)) return false;
  return ALLOWED_ENV_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function resolveSafeEnvSecret(envVarName?: string): string | undefined {
  if (!envVarName || !envVarName.trim()) return undefined;
  const trimmed = envVarName.trim();
  if (!isValidEnvVarName(trimmed)) return undefined;
  const value = process.env[trimmed];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export function isEnvVarConfigured(envVarName?: string): boolean {
  return Boolean(resolveSafeEnvSecret(envVarName));
}

/**
 * Validates model inference endpoints:
 * - Allows in-process:// built-in local runtime
 * - Allows http:// strictly for local loopback servers (localhost, 127.0.0.1, [::1], host.docker.internal)
 * - Allows https:// for enterprise/self-hosted gateways
 * - Blocks cloud metadata & link-local addresses (169.254.x.x, 0.0.0.0, fe80::)
 */
export function validateModelEndpoint(endpoint: string): { valid: boolean; error?: string } {
  const trimmed = (endpoint || '').trim();
  if (!trimmed) return { valid: false, error: 'Endpoint URL is required.' };
  if (trimmed.startsWith('in-process://')) return { valid: true };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Endpoint must be a valid URL (e.g. http://127.0.0.1:11434/v1).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http://, https://, and in-process:// endpoints are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === '0.0.0.0' ||
    host.startsWith('fe80:') ||
    host.startsWith('[fe80:') ||
    host === 'metadata.google.internal'
  ) {
    return { valid: false, error: 'Link-local and metadata endpoints are blocked for security.' };
  }

  const isLocalHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === 'host.docker.internal';

  if (parsed.protocol === 'http:' && !isLocalHost) {
    return {
      valid: false,
      error: 'Plain http:// is only allowed for local loopback runtimes; use https:// for remote endpoints.'
    };
  }

  return { valid: true };
}

function createDefaultModels(): LocalModelConfig[] {
  const now = new Date().toISOString();
  const defaults: LocalModelConfig[] = [
    {
      id: 'copilot-local-inprocess',
      name: 'Copilot In-Process Local (Auto-Ready)',
      modelId: 'copilot-local-onnx',
      provider: 'in-process',
      endpoint: 'in-process://copilot-local',
      contextWindow: 32768,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: true,
      isDefault: true,
      isBuiltin: true,
      description: 'Built-in zero-dependency local inference runtime with live MCP bioinformatics tools.',
      updatedAt: now
    },
    {
      id: 'ollama-qwen25-coder',
      name: 'Ollama · Qwen 2.5 Coder 7B',
      modelId: 'qwen2.5-coder:7b',
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434/v1',
      contextWindow: 32768,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: false,
      isDefault: false,
      isBuiltin: true,
      description: 'Local Ollama OpenAI-compatible runtime on port 11434.',
      updatedAt: now
    },
    {
      id: 'foundry-local-phi4',
      name: 'Azure AI Foundry Local · Phi-4 Mini',
      modelId: 'Phi-4-mini-instruct',
      provider: 'foundry-local',
      endpoint: 'http://127.0.0.1:5272/v1',
      contextWindow: 16384,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: false,
      isDefault: false,
      isBuiltin: true,
      description: 'Microsoft Foundry Local ONNX runtime on port 5272.',
      updatedAt: now
    },
    {
      id: 'lmstudio-llama32',
      name: 'LM Studio · Llama 3.2 Vision',
      modelId: 'llama-3.2-11b-vision-instruct',
      provider: 'lm-studio',
      endpoint: 'http://127.0.0.1:1234/v1',
      contextWindow: 32768,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: true,
      isDefault: false,
      isBuiltin: true,
      description: 'Local LM Studio inference server on port 1234.',
      updatedAt: now
    }
  ];

  const envBase = process.env.LOCAL_LLM_BASE_URL?.trim();
  const envModel = process.env.LOCAL_LLM_MODEL?.trim();
  if (envBase && validateModelEndpoint(envBase).valid) {
    defaults.forEach((m) => (m.isDefault = false));
    defaults.unshift({
      id: 'env-local-llm',
      name: `Local Server · ${envModel || 'Default Model'}`,
      modelId: envModel || 'local-model',
      provider: 'openai-compatible',
      endpoint: envBase,
      apiKeyEnvVar: process.env.LOCAL_LLM_API_KEY ? 'LOCAL_LLM_API_KEY' : undefined,
      contextWindow: 32768,
      maxTokens: 4096,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: true,
      isDefault: true,
      isBuiltin: false,
      description: 'Auto-configured from LOCAL_LLM_BASE_URL environment variable.',
      updatedAt: now
    });
  }

  return defaults;
}

class LocalModelRegistry {
  private models: LocalModelConfig[] = [];
  private loaded = false;
  private autoSetupStarted = false;
  private autoSetupPromise: Promise<AutoSetupSnapshot> | null = null;
  private lastRuntimes: DiscoveredRuntime[] = [];
  private lastAutoSetupAt: string | null = null;
  private activeStrategy: 'local-daemon' | 'in-process' = 'in-process';

  private ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (fs.existsSync(REGISTRY_FILE)) {
        const raw = fs.readFileSync(REGISTRY_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.models = parsed.filter((m: any) => m.provider !== 'onnx-local');
          if (this.models.length > 0) {
            if (!this.models.some((m) => m.isDefault)) {
              this.models[0].isDefault = true;
            }
            return;
          }
        }
      }
    } catch {
      // Fall back to defaults
    }
    this.models = createDefaultModels();
  }

  private persist() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(REGISTRY_FILE, JSON.stringify(this.models, null, 2), 'utf-8');
    } catch {
      // Non-fatal
    }
  }

  listModels(): Array<LocalModelConfig & { envConfigured: boolean }> {
    this.ensureLoaded();
    return this.models.map((m) => ({
      ...m,
      envConfigured: m.apiKeyEnvVar ? isEnvVarConfigured(m.apiKeyEnvVar) : true
    }));
  }

  getModel(idOrModelId?: string): LocalModelConfig | undefined {
    this.ensureLoaded();
    if (!idOrModelId) return this.getDefaultModel();
    const target = idOrModelId.trim().toLowerCase();
    return (
      this.models.find((m) => m.id.toLowerCase() === target) ||
      this.models.find((m) => m.modelId.toLowerCase() === target) ||
      this.models.find((m) => m.name.toLowerCase() === target)
    );
  }

  getDefaultModel(): LocalModelConfig {
    this.ensureLoaded();
    return this.models.find((m) => m.isDefault) || this.models[0] || createDefaultModels()[0];
  }

  upsertModel(
    input: Partial<LocalModelConfig> & { name: string; modelId: string; endpoint: string }
  ): LocalModelConfig {
    this.ensureLoaded();
    const endpointCheck = validateModelEndpoint(input.endpoint);
    if (!endpointCheck.valid) {
      throw new Error(endpointCheck.error || 'Invalid endpoint URL');
    }

    const envName = input.apiKeyEnvVar?.trim() || undefined;
    if (envName && !isValidEnvVarName(envName)) {
      throw new Error(
        `Environment variable name "${envName}" must be uppercase and start with one of: ${ALLOWED_ENV_PREFIXES.join(', ')}`
      );
    }

    const now = new Date().toISOString();
    const id =
      input.id?.trim() ||
      `${(input.provider || 'ollama').replace(/[^a-z0-9-]/gi, '')}-${input.modelId
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 32)}-${Date.now().toString(36).slice(-4)}`;

    const existingIdx = this.models.findIndex((m) => m.id === id);

    if (input.isDefault) {
      this.models = this.models.map((m) => ({ ...m, isDefault: false }));
    }

    const record: LocalModelConfig = {
      id,
      name: input.name.trim(),
      modelId: input.modelId.trim(),
      provider:
        input.provider ||
        (input.endpoint.startsWith('in-process://') ? 'in-process' : 'openai-compatible'),
      endpoint: input.endpoint.trim(),
      apiKeyEnvVar: envName,
      contextWindow: Number(input.contextWindow) || 32768,
      maxTokens: Number(input.maxTokens) || 4096,
      supportsStreaming: input.supportsStreaming !== false,
      supportsTools: input.supportsTools !== false,
      supportsVision: Boolean(input.supportsVision),
      isDefault: Boolean(input.isDefault),
      isBuiltin: existingIdx >= 0 ? this.models[existingIdx].isBuiltin : false,
      description: input.description?.trim() || '',
      updatedAt: now
    };

    if (existingIdx >= 0) {
      this.models[existingIdx] = record;
    } else {
      this.models = [record, ...this.models];
    }

    if (!this.models.some((m) => m.isDefault) && this.models.length > 0) {
      this.models[0].isDefault = true;
    }

    this.persist();
    return record;
  }

  setDefault(id: string): LocalModelConfig | null {
    this.ensureLoaded();
    const target = this.models.find((m) => m.id === id);
    if (!target) return null;
    this.models = this.models.map((m) => ({
      ...m,
      isDefault: m.id === id
    }));
    this.persist();
    return target;
  }

  deleteModel(id: string): boolean {
    this.ensureLoaded();
    const target = this.models.find((m) => m.id === id);
    if (!target) return false;
    if (target.id === 'copilot-local-inprocess') {
      throw new Error('The built-in In-Process Local runtime cannot be deleted.');
    }
    this.models = this.models.filter((m) => m.id !== id);
    if (!this.models.some((m) => m.isDefault) && this.models.length > 0) {
      this.models[0].isDefault = true;
    }
    this.persist();
    return true;
  }

  async testConnection(model: LocalModelConfig): Promise<{
    online: boolean;
    latencyMs: number;
    detail: string;
    discoveredModels?: string[];
  }> {
    const start = Date.now();
    if (model.provider === 'in-process' || model.endpoint.startsWith('in-process://')) {
      return {
        online: true,
        latencyMs: Math.max(1, Date.now() - start),
        detail: 'In-process local inference engine is active with live MCP tool execution.'
      };
    }

    const check = validateModelEndpoint(model.endpoint);
    if (!check.valid) {
      return { online: false, latencyMs: 0, detail: check.error || 'Invalid endpoint' };
    }

    const secret = resolveSafeEnvSecret(model.apiKeyEnvVar);
    const headers: Record<string, string> = {};
    if (secret) {
      headers['Authorization'] = `Bearer ${secret}`;
      headers['api-key'] = secret;
    }

    const base = model.endpoint.replace(/\/$/, '');
    const probeUrls =
      model.provider === 'ollama'
        ? [`${base.replace(/\/v1$/, '')}/api/tags`, `${base}/models`]
        : [`${base}/models`, base];

    for (const url of probeUrls) {
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(2000)
        });
        if (res.ok) {
          const data: any = await res.json().catch(() => ({}));
          const found: string[] = Array.isArray(data.models)
            ? data.models.map((m: any) => m.name || m.id).filter(Boolean)
            : Array.isArray(data.data)
              ? data.data.map((m: any) => m.id).filter(Boolean)
              : [];
          return {
            online: true,
            latencyMs: Date.now() - start,
            detail:
              found.length > 0
                ? `Connected (${found.length} model${found.length === 1 ? '' : 's'} available)`
                : 'Connected to local inference server',
            discoveredModels: found
          };
        }
      } catch {
        // Try next probe URL
      }
    }

    return {
      online: false,
      latencyMs: Date.now() - start,
      detail: `Server unreachable at ${model.endpoint}. Start your local runtime or use Copilot In-Process Local.`
    };
  }

  async discoverLocalRuntimes(autoImport = true): Promise<DiscoveredRuntime[]> {
    this.ensureLoaded();
    const probes: Array<{
      provider: ModelProviderKind;
      name: string;
      endpoint: string;
      probeUrl: string;
    }> = [
      {
        provider: 'in-process',
        name: 'Copilot In-Process Local',
        endpoint: 'in-process://copilot-local',
        probeUrl: ''
      },
      {
        provider: 'ollama',
        name: 'Ollama Local Server',
        endpoint: 'http://127.0.0.1:11434/v1',
        probeUrl: 'http://127.0.0.1:11434/api/tags'
      },
      {
        provider: 'foundry-local',
        name: 'Azure AI Foundry Local',
        endpoint: 'http://127.0.0.1:5272/v1',
        probeUrl: 'http://127.0.0.1:5272/v1/models'
      },
      {
        provider: 'lm-studio',
        name: 'LM Studio Local Server',
        endpoint: 'http://127.0.0.1:1234/v1',
        probeUrl: 'http://127.0.0.1:1234/v1/models'
      },
      {
        provider: 'vllm',
        name: 'vLLM / OpenAI Local Server',
        endpoint: 'http://127.0.0.1:8000/v1',
        probeUrl: 'http://127.0.0.1:8000/v1/models'
      }
    ];

    const results = await Promise.all(
      probes.map(async (p): Promise<DiscoveredRuntime> => {
        const start = Date.now();
        if (p.provider === 'in-process') {
          return {
            provider: 'in-process',
            name: p.name,
            endpoint: p.endpoint,
            online: true,
            latencyMs: 1,
            models: ['copilot-local-onnx'],
            detail: 'Active inside DNA Platform server'
          };
        }
        try {
          const res = await fetch(p.probeUrl, { signal: AbortSignal.timeout(1200) });
          if (!res.ok) {
            return {
              provider: p.provider,
              name: p.name,
              endpoint: p.endpoint,
              online: false,
              latencyMs: Date.now() - start,
              models: [],
              detail: `HTTP ${res.status}`
            };
          }
          const data: any = await res.json().catch(() => ({}));
          const found: string[] = Array.isArray(data.models)
            ? data.models.map((m: any) => m.name || m.id).filter(Boolean)
            : Array.isArray(data.data)
              ? data.data.map((m: any) => m.id).filter(Boolean)
              : [];

          if (autoImport && found.length > 0) {
            for (const mId of found.slice(0, 12)) {
              const existing = this.models.find(
                (m) => m.endpoint === p.endpoint && m.modelId === mId
              );
              if (!existing) {
                this.upsertModel({
                  name: `${p.name.split(' ')[0]} · ${mId}`,
                  modelId: mId,
                  provider: p.provider,
                  endpoint: p.endpoint,
                  supportsStreaming: true,
                  supportsTools: true,
                  supportsVision: /vision|llava|vl|4o|pixtral/i.test(mId),
                  description: `Auto-discovered from ${p.name}`
                });
              }
            }
          }

          return {
            provider: p.provider,
            name: p.name,
            endpoint: p.endpoint,
            online: true,
            latencyMs: Date.now() - start,
            models: found,
            detail: `${found.length} model${found.length === 1 ? '' : 's'} detected`
          };
        } catch {
          return {
            provider: p.provider,
            name: p.name,
            endpoint: p.endpoint,
            online: false,
            latencyMs: Date.now() - start,
            models: [],
            detail: 'Not running locally'
          };
        }
      })
    );

    this.lastRuntimes = results;
    return results;
  }

  /**
   * Automatic zero-click local inference setup:
   * Probes & auto-imports any running local LLM daemon (Ollama, Foundry Local, LM Studio, vLLM)
   * and promotes its first detected model automatically; otherwise activates Copilot In-Process Local.
   */
  async runAutomaticSetup(forceRescan = false): Promise<AutoSetupSnapshot> {
    this.ensureLoaded();

    if (this.autoSetupPromise && !forceRescan) {
      return this.autoSetupPromise;
    }

    this.autoSetupStarted = true;

    this.autoSetupPromise = (async () => {
      const runtimes = await this.discoverLocalRuntimes(true);
      this.lastAutoSetupAt = new Date().toISOString();

      const liveDaemon = runtimes.find(
        (r) => r.provider !== 'in-process' && r.online && r.models.length > 0
      );

      if (liveDaemon) {
        this.activeStrategy = 'local-daemon';
        const imported = this.models.find(
          (m) => m.endpoint === liveDaemon.endpoint && m.modelId === liveDaemon.models[0]
        );
        if (imported) {
          this.setDefault(imported.id);
        }
      } else {
        this.activeStrategy = 'in-process';
      }

      return this.getAutoSetupSnapshot();
    })();

    return this.autoSetupPromise;
  }

  getAutoSetupSnapshot(): AutoSetupSnapshot {
    this.ensureLoaded();
    const def = this.getDefaultModel();
    return {
      initialized: this.autoSetupStarted,
      activeStrategy: this.activeStrategy,
      defaultModelId: def.modelId,
      runtimes: this.lastRuntimes,
      lastRunAt: this.lastAutoSetupAt
    };
  }
}

export const localModelRegistry = new LocalModelRegistry();
