import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

// POST /api/models/test — probe connectivity and latency for a registered local model
export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await request.json();
    const model = localModelRegistry.getModel(body.id || body.modelId);
    if (!model) {
      return json({ error: 'Model not found in registry.' }, { status: 404 });
    }
    const result = await localModelRegistry.testConnection(model);
    return json({ id: model.id, ...result });
  } catch (err: any) {
    return json({ error: err?.message || 'Connection test failed' }, { status: 400 });
  }
};
