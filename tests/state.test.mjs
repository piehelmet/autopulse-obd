import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const { escapeHtml, evalFormula, isValidFormula } = await import('../js/core/utils.js');
const { sanitizeCustomPid, sanitizeCustomPids } = await import('../js/core/validation.js');
const { normalizeState, importState } = await import('../js/core/store.js');
const { filterItems } = await import('../js/ui/palette.js');

// Formula parser.
assert.equal(evalFormula('((A*256)+B)/10', [1, 2]), 25.8);
assert.equal(evalFormula('A+B*2', [1, 3]), 7);
assert.equal(evalFormula('(A+B)*2', [1, 3]), 8);
assert.equal(evalFormula('-A+10', [4]), 6);
assert.equal(evalFormula('A%3', [7]), 1);
assert.equal(isValidFormula('A**B'), false);
assert.equal(isValidFormula('A == B'), false);
assert.equal(isValidFormula(''), false);
assert.equal(isValidFormula('A'.repeat(200)), false);
assert.throws(() => evalFormula('A/0', [1]), /did not produce a number/);

// HTML escaping used by every untrusted text/attribute sink.
assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');

// Custom PID sanitizing.
const clean = sanitizeCustomPid({ id: 'ok_1', name: ' Boost ', mode: '01', pid: '0c', formula: 'A-40', min: -40, max: 215, decimals: 9 });
assert.equal(clean.mode, '01');
assert.equal(clean.pid, '0C');
assert.equal(clean.name, 'Boost');
assert.equal(clean.decimals, 3);
assert.equal(clean.bytes, 2);

const mode22 = sanitizeCustomPid({ id: 'cp1', name: 'x', mode: '22', pid: 'ab cd', formula: 'A' });
assert.equal(mode22.pid, 'ABCD');

assert.equal(sanitizeCustomPid({ mode: '22', pid: '12', formula: 'A' }), null);
assert.equal(sanitizeCustomPid({ mode: '22', pid: '1234', formula: 'alert(1)' }), null);
assert.equal(sanitizeCustomPid(null), null);

// Bad ids are replaced, not used as raw HTML attributes.
const rekeyed = sanitizeCustomPid({ id: '"><img onerror=1>', mode: '22', pid: '1234', formula: 'A' });
assert.equal(/^[A-Za-z0-9_-]{1,48}$/.test(rekeyed.id), true);

// Duplicate ids are re-keyed rather than dropped.
const list = sanitizeCustomPids([
  { id: 'same', mode: '22', pid: '1234', formula: 'A' },
  { id: 'same', mode: '22', pid: '5678', formula: 'B' },
]);
assert.equal(list.length, 2);
assert.notEqual(list[0].id, list[1].id);

// Malicious / corrupt backup.
const hostile = {
  version: 3,
  theme: 'neon',
  settings: { pollRate: -5, units: 'smoots', currency: '<b>', shiftLight: 999999 },
  vehicles: [{ id: '"><svg onload=1>', name: '<script>x</script>', year: 'abc', tank: 1e9, vin: 'abc<script>' }],
  activeVehicleId: 'nope',
  dashboards: [{ id: 'd1', name: 'P', items: [{ id: 'i1', pid: '<img>', type: 'bogus', w: 999, h: -4 }] }],
  favorites: ['rpm', 5, '', 'x'.repeat(500)],
  customPids: [
    { id: 'bad', mode: '22', pid: 'zz', formula: 'A' },
    { id: 'good', name: 'Good', mode: '22', pid: '1234', formula: '(A*256+B)/10', min: 0, max: 100 },
  ],
  lastConnection: { mode: 'eval', deviceId: '<x>' },
  coding: { '__proto__': {} },
};

const state = normalizeState(hostile);
assert.equal(state.theme, 'dark');

// Known themes survive normalisation; unknown values fall back to dark.
assert.equal(normalizeState({ ...hostile, theme: 'nova' }).theme, 'nova');
assert.equal(normalizeState({ ...hostile, theme: 'classic' }).theme, 'classic');
assert.equal(normalizeState({ ...hostile, theme: 'light' }).theme, 'light');
assert.equal(normalizeState({ ...hostile, theme: 'neon' }).theme, 'dark');

// Navigation mode is whitelisted; unknown values fall back to the classic list.
assert.equal(normalizeState({ ...hostile, settings: { navigation: 'clean' } }).settings.navigation, 'clean');
assert.equal(normalizeState({ ...hostile, settings: { navigation: 'classic' } }).settings.navigation, 'classic');
assert.equal(normalizeState({ ...hostile, settings: { navigation: 'sidebar' } }).settings.navigation, 'classic');

assert.equal(state.settings.pollRate >= 80, true);
assert.equal(state.settings.units, 'metric');
assert.equal(state.settings.shiftLight <= 12000, true);
assert.equal(state.vehicles.length, 1);
assert.equal(/^[A-Za-z0-9_-]+$/.test(state.vehicles[0].id), true);
assert.equal(state.vehicles[0].year >= 1900, true);
assert.equal(state.vehicles[0].tank <= 300, true);
assert.equal(state.vehicles[0].vin.includes('<'), false);
assert.equal(state.activeVehicleId, state.vehicles[0].id);
assert.deepEqual(state.dashboards[0].items, []);
assert.deepEqual(state.favorites, ['rpm']);
assert.equal(state.customPids.length, 1);
assert.equal(state.customPids[0].id, 'good');
assert.equal(state.lastConnection, null);
assert.equal(Object.prototype.hasOwnProperty.call(state.coding, '__proto__'), false);

// importState rejects non-objects and normalizes objects.
assert.throws(() => importState('[]'), /not a valid object/);
assert.throws(() => importState('"nope"'), /not a valid object/);
const imported = importState(JSON.stringify(hostile));
assert.equal(imported.customPids.length, 1);

// Quick-jump ranking: a label match beats a screen that merely lists the word.
assert.equal(filterItems('connection')[0].label, 'Connection setup');
assert.equal(filterItems('diag')[0].label, 'Diagnostics');
assert.equal(filterItems('zzzz').length, 0);
assert.deepEqual(filterItems('').slice(0, 2).map((item) => item.label), ['Dashboard', 'Live data']);

console.log('All state and formula assertions passed.');
