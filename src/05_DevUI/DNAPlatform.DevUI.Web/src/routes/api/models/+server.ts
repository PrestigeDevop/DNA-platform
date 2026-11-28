import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

// GET /api/models — list registered local & self-hosted models (never exposes secrets)
export const GET: RequestHandler = async () => {
  const models = localModelRegistry.listModels();
  return json({ models });
};

// POST /api/models — create, update, or set default model
export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await request.json();

    if (body.action === 'set-default' && body.id) {
      const updated = localModelRegistry.setDefault(String(body.id));
      if (!updated) {
        return json({ error: 'Model not found' }, { status: 404 });
      }
      return json({ model: updated, models: localModelRegistry.listModels() });
    }

    if (!body.name || !body.modelId || !body.endpoint) {
      return json(
        { error: 'Model name, modelId, and endpoint URL are required.' },
        { status: 400 }
      );
    }

    const saved = localModelRegistry.upsertModel({
      id: body.id,
      name: String(body.name),
      modelId: String(body.modelId),
      provider: body.provider,
      endpoint: String(body.endpoint),
      apiKeyEnvVar: body.apiKeyEnvVar ? String(body.apiKeyEnvVar) : undefined,
      contextWindow: Number(body.contextWindow) || 32768,
      maxTokens: Number(body.maxTokens) || 4096,
      supportsStreaming: body.supportsStreaming !== false,
      supportsTools: body.supportsTools !== false,
      supportsVision: Boolean(body.supportsVision),
      isDefault: Boolean(body.isDefault),
      description: body.description ? String(body.description) : ''
    });

    return json({ model: saved, models: localModelRegistry.listModels() });
  } catch (err: any) {
    return json({ error: err?.message || 'Failed to save model configuration' }, { status: 400 });
  }
};

// DELETE /api/models?id=... — remove a model configuration
export const DELETE: RequestHandler = async ({ url }) => {
  try {
    const id = url.searchParams.get('id');
    if (!id) {
      return json({ error: 'Model id query parameter is required.' }, { status: 400 });
    }
    const deleted = localModelRegistry.deleteModel(id);
    if (!deleted) {
      return json({ error: 'Model not found.' }, { status: 404 });
    }
    return json({ success: true, models: localModelRegistry.listModels() });
  } catch (err: any) {
    return json({ error: err?.message || 'Failed to delete model' }, { status: 400 });
  }
};
