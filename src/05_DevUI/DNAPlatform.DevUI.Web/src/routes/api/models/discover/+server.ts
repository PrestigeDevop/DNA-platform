import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

// POST /api/models/discover — scan local loopback runtimes (Ollama, Foundry Local, LM Studio, vLLM)
export const POST: RequestHandler = async ({ request }) => {
  let autoImport = false;
  try {
    const body = await request.json();
    autoImport = Boolean(body?.autoImport);
  } catch {
    // Empty body allowed
  }

  const runtimes = await localModelRegistry.discoverLocalRuntimes(autoImport);
  return json({
    runtimes,
    models: localModelRegistry.listModels()
  });
};
