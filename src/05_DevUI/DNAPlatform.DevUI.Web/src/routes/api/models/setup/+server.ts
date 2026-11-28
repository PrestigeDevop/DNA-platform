import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { localModelRegistry } from '$lib/server/ai/modelRegistry';

// GET /api/models/setup — automatically runs zero-click local runtime discovery & returns status
export const GET: RequestHandler = async () => {
  await localModelRegistry.runAutomaticSetup(false);
  return json({
    setup: localModelRegistry.getAutoSetupSnapshot(),
    models: localModelRegistry.listModels()
  });
};

// POST /api/models/setup — force rescan of local loopback daemons
export const POST: RequestHandler = async ({ request }) => {
  let rescan = true;
  try {
    const body = await request.json();
    if (typeof body?.rescan === 'boolean') rescan = body.rescan;
  } catch {
    // Allow empty body
  }

  await localModelRegistry.runAutomaticSetup(rescan);
  return json({
    setup: localModelRegistry.getAutoSetupSnapshot(),
    models: localModelRegistry.listModels()
  });
};
