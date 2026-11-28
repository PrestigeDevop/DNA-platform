import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { probeHostEnvironment } from '$lib/server/environmentProbe';

export const POST: RequestHandler = async () => {
  const report = await probeHostEnvironment(true);
  return json(report);
};
