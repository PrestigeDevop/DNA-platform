import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { probeHostEnvironment } from '$lib/server/environmentProbe';

export const GET: RequestHandler = async () => {
  const report = await probeHostEnvironment(false);
  return json(report);
};
