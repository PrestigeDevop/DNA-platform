import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { marketPlaceService } from '$lib/server/mcp/marketplace';
import {
  FLAGSHIP_CRISPR_MODULE,
  installDnaModulePipeline,
  listPackagedModules,
  packageDnaModule
} from '$lib/server/mcp/modulePackager';

// GET /api/mcp/marketplace — List catalog plugins + packaged dna-module.json archives
export const GET: RequestHandler = async () => {
  const plugins = marketPlaceService.getPlugins();
  const packagedModules = listPackagedModules();

  return json({
    count: plugins.length,
    plugins,
    packagedModules,
    flagshipModule: FLAGSHIP_CRISPR_MODULE
  });
};

// POST /api/mcp/marketplace — Install/Uninstall plugin OR run 4-stage dna-module.json Packaging/Installation Pipeline
export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await request.json().catch(() => ({}));
    const { id, action, manifest, runMiseInstall } = body;

    if (action === 'package-module') {
      const targetManifest = manifest || FLAGSHIP_CRISPR_MODULE;
      const packaged = await packageDnaModule(targetManifest);
      return json({
        success: true,
        action: 'package-module',
        packaged
      });
    }

    if (action === 'install-module') {
      const baseTarget = manifest || id || FLAGSHIP_CRISPR_MODULE;
      const target =
        typeof baseTarget === 'object' && baseTarget !== null && body.sourceCode && !baseTarget.sourceCode
          ? { ...baseTarget, sourceCode: body.sourceCode }
          : baseTarget;
      const result = await installDnaModulePipeline(target, { runMiseInstall: Boolean(runMiseInstall) });
      return json(result, { status: result.success ? 200 : 400 });
    }

    if (!id) {
      return json({ error: 'Plugin id is required' }, { status: 400 });
    }

    if (action === 'uninstall') {
      marketPlaceService.uninstall(id);
    } else {
      marketPlaceService.install(id);
    }

    return json({ success: true, id, installed: action !== 'uninstall' });
  } catch (err: any) {
    return json({ success: false, error: err.message || 'Marketplace action failed' }, { status: 500 });
  }
};
