import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const listed = [...sw.matchAll(/'\.\/([^']+)'/g)].map((match) => match[1]);

assert.ok(listed.length > 20, 'service worker asset list looks empty');

// Every precached path must exist in the repository.
for (const asset of listed) {
  assert.ok(existsSync(join(root, asset)), `precache asset is missing: ${asset}`);
}

// Every runtime module must be precached so the app works offline. The native
// BLE bundle is injected only into the Android build, so it is exempt.
const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
  const rel = `${dir}/${entry.name}`;
  return entry.isDirectory() ? walk(rel) : [rel];
});
const modules = walk('js').filter((file) => file.endsWith('.js') && !file.endsWith('native-ble.bundle.js'));
for (const module of modules) {
  assert.ok(listed.includes(module), `module is not precached by sw.js: ${module}`);
}

assert.match(sw, /const CACHE = '[^']*v\d+\.\d+\.\d+/);

console.log(`Service worker precache assertions passed (${modules.length} modules).`);
