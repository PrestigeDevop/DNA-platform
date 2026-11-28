import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const webDir = path.resolve(rootDir, 'src/05_DevUI/DNAPlatform.DevUI.Web');

const candidates = [
  path.join(webDir, 'node_modules/vite/bin/vite.js'),
  path.join(rootDir, 'node_modules/vite/bin/vite.js')
];
const vitePath = candidates.find((p) => fs.existsSync(p));
if (!vitePath) {
  console.error('[dev-web] Could not locate vite/bin/vite.js in workspace or root node_modules.');
  process.exit(1);
}

process.chdir(webDir);

const port = process.env.DEV_PORT || '3000';
process.argv = [
  process.argv[0],
  vitePath,
  'dev',
  '--host',
  '0.0.0.0',
  '--port',
  port,
  ...process.argv.slice(2)
];

await import(pathToFileURL(vitePath).href);
