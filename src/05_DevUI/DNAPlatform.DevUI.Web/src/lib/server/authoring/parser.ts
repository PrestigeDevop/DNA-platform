export interface ParsedTool {
  name: string;
  description: string;
  role: 'worker' | 'evaluator' | 'system' | 'assistant';
  requiresApproval?: boolean;
  entryPoint?: string;
  parameters: Array<{ name: string; type: string; description?: string; required?: boolean }>;
}

export interface ParsedProperty {
  name: string;
  type: 'enum' | 'vectordb' | 'number' | 'boolean' | 'string' | 'custom';
  description?: string;
  defaultValue?: any;
  min?: number;
  max?: number;
  step?: number;
  options?: string[]; // For enum
  vectorDbConfig?: {
    provider: 'pgvector' | 'chroma' | 'qdrant' | 'milvus';
    collection: string;
    dimension: number;
    connectionUri: string;
  };
}

export interface MiseRequirements {
  runtimes: Record<string, string>;
  dependencies: {
    nuget?: string[];
    pip?: string[];
    npm?: string[];
  };
  miseToml: string;
}

export interface ParseResult {
  componentName: string;
  className: string;
  description: string;
  serverName?: string;
  serverVersion?: string;
  category: string;
  language: string;
  isMiddleware: boolean;
  tools: ParsedTool[];
  properties: ParsedProperty[];
  mise: MiseRequirements;
  dnaModuleManifest?: Record<string, any>;
  inputs: Array<{ name: string; type: string }>;
  outputs: Array<{ name: string; type: string }>;
}

export function parseComponentCode(code: string, language: string): ParseResult {
  const lang = (language || 'csharp').toLowerCase();
  
  if (lang === 'csharp' || lang === 'c#') {
    return parseCSharpCode(code);
  } else if (lang === 'python' || lang === 'py') {
    return parsePythonCode(code);
  } else {
    return parseJavaScriptCode(code);
  }
}

function parseCSharpCode(code: string): ParseResult {
  const tools: ParsedTool[] = [];
  const properties: ParsedProperty[] = [];
  const nugetPackages: string[] = [];
  const runtimes: Record<string, string> = { dotnet: '8.0' };

  // Component Name, [McpServer], [Category], Class [Description]
  let componentName = 'CustomCSharpLogic';
  const classMatch = code.match(/public\s+(?:sealed\s+|static\s+)?class\s+([A-Za-z0-9_]+)/);
  if (classMatch) componentName = classMatch[1];

  const mcpServerMatch = code.match(/\[McpServer\("([^"]+)"(?:,\s*Version\s*=\s*"([^"]+)")?[^\]]*\)\]/);
  const serverName = mcpServerMatch ? mcpServerMatch[1] : componentName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const serverVersion = mcpServerMatch?.[2] || '1.0.0';

  let category = 'Bioinformatics';
  const catMatch = code.match(/\[Category\("([^"]+)"\)\]/);
  if (catMatch) category = catMatch[1];

  const classDescMatch = code.match(/\[Description\("([^"]+)"\)\]\s*(?:\[[^\]]+\]\s*)*public\s+(?:sealed\s+|static\s+)?class/);
  const description = classDescMatch ? classDescMatch[1] : `Authored C# logic component (${componentName})`;

  // Check for Microsoft Agent Framework Middleware
  const isMiddleware = code.includes('IAgentMiddleware') || code.includes('AgentMiddleware');
  if (isMiddleware) {
    nugetPackages.push('Microsoft.Agents.Core', 'Microsoft.Agents.Protocols');
  }
  if (code.includes('CSnakes') || code.includes('BioPython')) {
    runtimes.python = '3.11';
  }

  // Parse [Tool("name", "desc")] AND [McpTool("name", "desc")] with optional [McpParameter] annotations
  const toolRegex = /\[(?:McpTool|Tool)\("([^"]+)"(?:,\s*"([^"]*)")?([^\]]*)\)\]\s*(?:public\s+(?:static\s+|async\s+|override\s+)*[^\(\n]+\s+([A-Za-z0-9_]+)\s*\(([^\)]*)\))?/gs;
  let tMatch;
  while ((tMatch = toolRegex.exec(code)) !== null) {
    const tName = tMatch[1];
    const tDesc = tMatch[2] || `Tool ${tName}`;
    const extraAttrs = tMatch[3] || '';
    const methodName = tMatch[4] || tName;
    const paramsStr = tMatch[5] || '';
    const requiresApproval = /RequiresApproval\s*=\s*true/i.test(extraAttrs);

    const params = paramsStr
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const paramDescMatch = p.match(/\[McpParameter\("([^"]+)"(?:,\s*(?:Required\s*=\s*)?(true|false))?[^\]]*\)\]/i);
        const cleaned = p.replace(/\[[^\]]+\]\s*/g, '').replace(/=[^,]+$/, '').trim();
        const parts = cleaned.split(/\s+/);
        return {
          name: parts[parts.length - 1] || 'param',
          type: parts[0] || 'string',
          description: paramDescMatch?.[1],
          required: paramDescMatch?.[2] ? paramDescMatch[2].toLowerCase() === 'true' : !p.includes('=')
        };
      });

    tools.push({
      name: tName,
      description: tDesc,
      entryPoint: `${componentName}.${methodName}`,
      requiresApproval,
      role: tName.includes('validate') ? 'evaluator' : 'worker',
      parameters: params
    });
  }

  // Parse Enum definitions
  const enumRegex = /public\s+enum\s+([A-Za-z0-9_]+)\s*\{([^}]+)\}/g;
  const declaredEnums = new Map<string, string[]>();
  let eMatch;
  while ((eMatch = enumRegex.exec(code)) !== null) {
    const eName = eMatch[1];
    const members = eMatch[2].split(',').map(m => m.trim().split('=')[0].trim()).filter(Boolean);
    declaredEnums.set(eName, members);
  }

  // Parse Properties with optional [Range(min, max)] and [Description("...")]
  const propRegex = /((?:\s*\[[^\]]+\]\s*)*)public\s+([A-Za-z0-9_<>]+)\s+([A-Za-z0-9_]+)\s*\{\s*get;\s*set;\s*\}\s*(?:=\s*([^;]+);)?/g;
  let pMatch;
  while ((pMatch = propRegex.exec(code)) !== null) {
    const attrBlock = pMatch[1] || '';
    const pDescMatch = attrBlock.match(/\[Description\("([^"]+)"\)\]/);
    const pRangeMatch = attrBlock.match(/\[Range\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)(?:\s*,\s*Step\s*=\s*([-0-9.]+))?\s*\)\]/);
    const pDesc = pDescMatch?.[1];
    const pType = pMatch[2];
    const pName = pMatch[3];
    const pDefaultRaw = pMatch[4]?.trim();

    // Check if property is VectorDB / pgvector
    if (pName.toLowerCase().includes('vectordb') || pName.toLowerCase().includes('embedding') || pType.toLowerCase().includes('vector')) {
      properties.push({
        name: pName,
        type: 'vectordb',
        description: pDesc || 'Vector Database connection and collection schema (default pgvector)',
        defaultValue: 'pgvector',
        vectorDbConfig: {
          provider: 'pgvector',
          collection: 'genomic_embeddings',
          dimension: 1536,
          connectionUri: 'postgresql://postgres:postgres@localhost:5432/dnaplatform'
        }
      });
      nugetPackages.push('Pgvector', 'Npgsql');
      continue;
    }

    // Check if property is an Enum
    if (declaredEnums.has(pType)) {
      const options = declaredEnums.get(pType) || [];
      properties.push({
        name: pName,
        type: 'enum',
        description: pDesc || `Enum selection for ${pName}`,
        options,
        defaultValue: pDefaultRaw ? pDefaultRaw.replace(/^[^.]+\./, '') : options[0]
      });
      continue;
    }

    // Standard types
    let propType: ParsedProperty['type'] = 'string';
    let defVal: any = pDefaultRaw ? pDefaultRaw.replace(/^["']|["']$/g, '') : '';
    let min: number | undefined;
    let max: number | undefined;
    let step: number | undefined;

    if (pType === 'bool' || pType === 'Boolean') {
      propType = 'boolean';
      defVal = pDefaultRaw === 'true';
    } else if (pType === 'double' || pType === 'float' || pType === 'int' || pType === 'Int32' || pType === 'decimal') {
      propType = 'number';
      defVal = pDefaultRaw ? parseFloat(pDefaultRaw) : 0;
      if (pRangeMatch) {
        min = parseFloat(pRangeMatch[1]);
        max = parseFloat(pRangeMatch[2]);
        step = pRangeMatch[3] ? parseFloat(pRangeMatch[3]) : pType === 'int' ? 1 : 0.05;
      } else if (pType === 'int' || pType === 'Int32') {
        min = 0;
        max = Math.max(100, Math.ceil((defVal || 50) * 4));
        step = 1;
      } else {
        min = 0;
        max = defVal > 1 ? Math.ceil(defVal * 2) : 1;
        step = defVal > 1 ? 1 : 0.05;
      }
    }

    properties.push({
      name: pName,
      type: propType,
      description: pDesc,
      defaultValue: defVal,
      min,
      max,
      step
    });
  }

  // Check nuget packages in code
  const nugetRegex = /#r\s+"nuget:\s*([^,"]+)/g;
  let nuMatch;
  while ((nuMatch = nugetRegex.exec(code)) !== null) {
    nugetPackages.push(nuMatch[1].trim());
  }

  const uniqueNuget = [...new Set(nugetPackages)];
  const miseToml = generateMiseToml(runtimes, { nuget: uniqueNuget });

  const dnaModuleManifest = {
    $schema: 'https://dnaplatform.org/schemas/module-v1.json',
    name: serverName,
    version: serverVersion,
    displayName: componentName,
    description,
    author: 'Local Developer',
    category,
    icon: isMiddleware ? '🛡️' : '⚡',
    runtimes: Object.fromEntries(Object.entries(runtimes).map(([k, v]) => [k, `>=${v}.0`])),
    dependencies: {
      nuget: uniqueNuget.map((pkg) => ({ package: pkg, version: 'latest' })),
      pip: [],
      npm: []
    },
    uiComponent: {
      nodeType: `${componentName}Node`,
      inspectorFields: properties.map((p) => ({
        name: p.name,
        type: p.type === 'number' ? 'float' : p.type,
        label: p.name,
        description: p.description,
        options: p.options,
        min: p.min,
        max: p.max,
        step: p.step,
        default: p.defaultValue
      }))
    },
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      entryPoint: t.entryPoint || `${componentName}.${t.name}`,
      language: 'csharp',
      requiresApproval: t.requiresApproval,
      parameters: t.parameters
    }))
  };

  return {
    componentName,
    className: componentName,
    description,
    serverName,
    serverVersion,
    category,
    language: 'csharp',
    isMiddleware,
    tools,
    properties,
    mise: {
      runtimes,
      dependencies: { nuget: uniqueNuget },
      miseToml
    },
    dnaModuleManifest,
    inputs: [{ name: 'sequence', type: 'DNA_Sequence' }],
    outputs: [{ name: 'result', type: 'JSON' }]
  };
}

function parsePythonCode(code: string): ParseResult {
  const tools: ParsedTool[] = [];
  const properties: ParsedProperty[] = [];
  const pipPackages: string[] = ['csnakes'];
  const runtimes: Record<string, string> = { python: '3.11' };

  let componentName = 'CustomPythonModule';
  const classMatch = code.match(/class\s+([A-Za-z0-9_]+)/);
  if (classMatch) componentName = classMatch[1];

  // Detect pip packages
  if (code.includes('Bio') || code.includes('SeqIO') || code.includes('pairwise2')) pipPackages.push('biopython');
  if (code.includes('numpy') || code.includes('np.')) pipPackages.push('numpy');
  if (code.includes('pandas') || code.includes('pd.')) pipPackages.push('pandas');
  if (code.includes('pgvector') || code.includes('psycopg')) pipPackages.push('pgvector', 'psycopg2-binary');

  // Parse @tool decorator: @tool(name="...", description="...")
  const toolRegex = /@tool(?:\((?:name="([^"]+)")?(?:,\s*description="([^"]+)")?\))?\s*\n\s*def\s+([A-Za-z0-9_]+)\s*\(([^\)]*)\)/g;
  let tMatch;
  while ((tMatch = toolRegex.exec(code)) !== null) {
    const tName = tMatch[1] || tMatch[3];
    const tDesc = tMatch[2] || `Python tool ${tName}`;
    const paramsStr = tMatch[4] || '';
    const params = paramsStr.split(',').filter(Boolean).map(p => {
      const parts = p.trim().split(':');
      return { name: parts[0].trim(), type: parts[1]?.trim() || 'str' };
    }).filter(p => p.name !== 'self');

    tools.push({
      name: tName,
      description: tDesc,
      role: tName.includes('validate') ? 'evaluator' : 'worker',
      parameters: params
    });
  }

  // Parse VectorDB default
  if (code.includes('vector') || code.includes('embedding') || code.includes('pgvector')) {
    properties.push({
      name: 'vectorStore',
      type: 'vectordb',
      description: 'Default pgvector instance for biological embeddings',
      defaultValue: 'pgvector_default',
      vectorDbConfig: {
        provider: 'pgvector',
        collection: 'genomic_embeddings',
        dimension: 1536,
        connectionUri: 'postgresql://postgres:postgres@localhost:5432/dnaplatform'
      }
    });
  }

  // Parse threshold / config variables: threshold: float = 0.85
  const propRegex = /([A-Za-z0-9_]+)\s*:\s*([A-Za-z0-9_]+)\s*=\s*([^#\n]+)/g;
  let pMatch;
  while ((pMatch = propRegex.exec(code)) !== null) {
    const pName = pMatch[1];
    const pType = pMatch[2].toLowerCase();
    const pVal = pMatch[3].trim();

    if (pName === 'self') continue;

    let propType: ParsedProperty['type'] = 'string';
    let defVal: any = pVal;

    if (pType === 'bool') {
      propType = 'boolean';
      defVal = pVal.toLowerCase() === 'true';
    } else if (pType === 'float' || pType === 'int') {
      propType = 'number';
      defVal = parseFloat(pVal);
    }

    properties.push({
      name: pName,
      type: propType,
      defaultValue: defVal
    });
  }

  const uniquePip = [...new Set(pipPackages)];
  const miseToml = generateMiseToml(runtimes, { pip: uniquePip });
  const description = `CSnakes Python bioinformatic module (${componentName})`;

  return {
    componentName,
    className: componentName,
    description,
    serverName: componentName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    serverVersion: '1.0.0',
    category: 'CSnakes & Python Modules',
    language: 'python',
    isMiddleware: code.includes('middleware') || code.includes('intercept'),
    tools,
    properties,
    mise: {
      runtimes,
      dependencies: { pip: uniquePip },
      miseToml
    },
    dnaModuleManifest: {
      $schema: 'https://dnaplatform.org/schemas/module-v1.json',
      name: componentName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      version: '1.0.0',
      displayName: componentName,
      description,
      author: 'Local Developer',
      category: 'Bioinformatics',
      icon: '🐍',
      runtimes: { python: '>=3.11.0' },
      dependencies: {
        nuget: [],
        pip: uniquePip.map((pkg) => ({ package: pkg, version: 'latest' })),
        npm: []
      },
      uiComponent: {
        nodeType: `${componentName}Node`,
        inspectorFields: properties.map((p) => ({
          name: p.name,
          type: p.type === 'number' ? 'float' : p.type,
          label: p.name,
          description: p.description,
          default: p.defaultValue
        }))
      },
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        entryPoint: `${componentName}.${t.name}`,
        language: 'python',
        parameters: t.parameters
      }))
    },
    inputs: [{ name: 'sequence', type: 'DNA_Sequence' }],
    outputs: [{ name: 'result', type: 'JSON' }]
  };
}

function parseJavaScriptCode(code: string): ParseResult {
  const tools: ParsedTool[] = [];
  const properties: ParsedProperty[] = [];
  const npmPackages: string[] = [];
  const runtimes: Record<string, string> = { node: '20.10' };

  let componentName = 'CustomJsLogic';
  const classMatch = code.match(/class\s+([A-Za-z0-9_]+)/);
  if (classMatch) componentName = classMatch[1];

  // Parse JSDoc @tool or decorator
  const jsdocToolRegex = /\/\*\*[\s\S]*?@tool\s+([A-Za-z0-9_-]+)(?:\s*-\s*([^\n*]+))?[\s\S]*?\*\/\s*(?:async\s+)?function\s+([A-Za-z0-9_]+)?/g;
  let jMatch;
  while ((jMatch = jsdocToolRegex.exec(code)) !== null) {
    const tName = jMatch[1];
    const tDesc = jMatch[2]?.trim() || `JS Tool ${tName}`;
    tools.push({
      name: tName,
      description: tDesc,
      role: 'worker',
      parameters: [{ name: 'input', type: 'any' }]
    });
  }

  // Parse pgvector or Vector DB
  if (code.includes('vector') || code.includes('pgvector')) {
    properties.push({
      name: 'vectorDb',
      type: 'vectordb',
      defaultValue: 'pgvector_default',
      vectorDbConfig: {
        provider: 'pgvector',
        collection: 'genomic_embeddings',
        dimension: 1536,
        connectionUri: 'postgresql://postgres:postgres@localhost:5432/dnaplatform'
      }
    });
    npmPackages.push('pg', 'pgvector');
  }

  const isMiddleware = code.includes('middleware') || code.includes('next()');
  const uniqueNpm = [...new Set(npmPackages)];
  const miseToml = generateMiseToml(runtimes, { npm: uniqueNpm });
  const description = `Node.js extension module (${componentName})`;

  return {
    componentName,
    className: componentName,
    description,
    serverName: componentName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    serverVersion: '1.0.0',
    category: 'Node.js Extensions',
    language: 'javascript',
    isMiddleware,
    tools,
    properties,
    mise: {
      runtimes,
      dependencies: { npm: uniqueNpm },
      miseToml
    },
    dnaModuleManifest: {
      $schema: 'https://dnaplatform.org/schemas/module-v1.json',
      name: componentName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      version: '1.0.0',
      displayName: componentName,
      description,
      author: 'Local Developer',
      category: 'Extensions',
      icon: '🟨',
      runtimes: { node: '>=20.0.0' },
      dependencies: {
        nuget: [],
        pip: [],
        npm: uniqueNpm.map((pkg) => ({ package: pkg, version: 'latest' }))
      },
      uiComponent: {
        nodeType: `${componentName}Node`,
        inspectorFields: properties.map((p) => ({
          name: p.name,
          type: p.type === 'number' ? 'float' : p.type,
          label: p.name,
          description: p.description,
          default: p.defaultValue
        }))
      },
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        entryPoint: `${componentName}.${t.name}`,
        language: 'javascript',
        parameters: t.parameters
      }))
    },
    inputs: [{ name: 'input', type: 'JSON' }],
    outputs: [{ name: 'output', type: 'JSON' }]
  };
}

function generateMiseToml(runtimes: Record<string, string>, deps: Record<string, string[]>): string {
  let toml = '# Generated by DNA Platform Extension Studio (.mise.toml)\n[tools]\n';
  for (const [k, v] of Object.entries(runtimes)) {
    toml += `${k} = "${v}"\n`;
  }

  if (deps.pip && deps.pip.length > 0) {
    toml += '\n# Python Dependencies (pip via CSnakes)\n# pip install ' + deps.pip.join(' ') + '\n';
  }
  if (deps.nuget && deps.nuget.length > 0) {
    toml += '\n# .NET Packages (nuget)\n# dotnet add package ' + deps.nuget.join(' ') + '\n';
  }
  if (deps.npm && deps.npm.length > 0) {
    toml += '\n# Node.js Packages (npm)\n# npm install ' + deps.npm.join(' ') + '\n';
  }

  return toml;
}
