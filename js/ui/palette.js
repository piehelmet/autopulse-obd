/* AutoPulse OBD2 — quick-jump command palette
 *
 * A single keyboard-first entry point for every screen and the handful of
 * actions that otherwise need a trip through a menu. Opened with Ctrl/Cmd+K
 * or the top-bar search button. */

import { icon } from '../core/icons.js';
import { escapeHtml } from '../core/utils.js';
import { activeVehicle } from '../core/store.js';
import { modal, toast } from './components.js';
import { connection } from '../obd/connection.js';
import { toggleHud } from './hud.js';

const PAGES = [
  { label: 'Dashboard', hint: 'Live telemetry and widgets', icon: 'gauge', hash: '#/dashboard', keywords: 'home overview' },
  { label: 'Live data', hint: 'Every sensor the ECU exposes', icon: 'pulse', hash: '#/live', keywords: 'sensors pid streaming' },
  { label: 'Diagnostics', hint: 'Trouble codes and readiness', icon: 'alert', hash: '#/diagnostics', keywords: 'dtc codes mil scan emissions' },
  { label: 'Trips', hint: 'Distance, fuel and cost', icon: 'route', hash: '#/trips', keywords: 'journey log fuel economy' },
  { label: 'Performance', hint: 'Timed acceleration and braking', icon: 'flag', hash: '#/performance', keywords: '0-60 quarter mile test' },
  { label: 'Service & coding', hint: 'Routines and adaptations', icon: 'wrench', hash: '#/service', keywords: 'reset maintenance coding' },
  { label: 'Terminal', hint: 'Raw ELM327 commands', icon: 'terminal', hash: '#/terminal', keywords: 'console at command' },
  { label: 'Garage', hint: 'Vehicle profiles and VIN', icon: 'car', hash: '#/garage', keywords: 'vehicles vin specs' },
  { label: 'Settings', hint: 'Connection and preferences', icon: 'cog', hash: '#/settings', keywords: 'theme units backup connection' },
];

const ACTIONS = [
  {
    label: 'Connection setup',
    hint: 'Pair, reconnect or disconnect an adapter',
    icon: 'plug',
    keywords: 'bluetooth usb serial connect adapter',
    run: async () => {
      const { openConnectionModal } = await import('./settings.js');
      openConnectionModal();
    },
  },
  {
    label: 'Try the demo vehicle',
    hint: 'Explore every screen without hardware',
    icon: 'play',
    keywords: 'simulator demo offline',
    run: async () => {
      await connection.connectDemo(activeVehicle());
      toast('Demo vehicle connected', { message: 'Live data is streaming from the simulator.', type: 'ok' });
    },
  },
  {
    label: 'Toggle HUD mode',
    hint: 'Mirror the screen for the windscreen',
    icon: 'hud',
    keywords: 'head up display mirror',
    run: async () => { toggleHud(); },
  },
];

const ITEMS = [
  ...PAGES.map((page) => ({ ...page, group: 'Screens' })),
  ...ACTIONS.map((action) => ({ ...action, group: 'Actions' })),
];

/* Score a result by where the query appears, so typing "connection" surfaces
 * the Connection setup action before a screen that merely mentions it. */
const rank = (item, query) => {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const label = item.label.toLowerCase();
  const hint = item.hint.toLowerCase();
  const keywords = (item.keywords || '').toLowerCase();
  let total = 0;
  for (const token of tokens) {
    let score = -1;
    if (label.startsWith(token)) score = 0;
    else if (label.includes(token)) score = 1;
    else if (hint.includes(token)) score = 2;
    else if (keywords.includes(token)) score = 3;
    if (score < 0) return -1;
    total += score;
  }
  return total;
};

export const filterItems = (query) =>
  ITEMS.map((item, index) => ({ item, index, score: rank(item, query) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.item);

export const openPalette = () => {
  let results = ITEMS.slice();
  let active = 0;

  const row = (item, index) => `
    <button type="button" class="palette-item${index === active ? ' is-active' : ''}"
      role="option" id="paletteOpt${index}" data-index="${index}" aria-selected="${index === active}">
      ${icon(item.icon, 'p-ico')}
      <span class="p-text"><b>${escapeHtml(item.label)}</b><small>${escapeHtml(item.hint)}</small></span>
    </button>`;

  const api = modal({
    title: 'Quick jump',
    subtitle: 'Screens and actions — Ctrl+K from anywhere',
    narrow: true,
    body: `
      <div class="palette">
        <label class="palette-search">
          ${icon('search')}
          <input id="paletteInput" type="text" role="combobox" aria-expanded="true"
            aria-controls="paletteList" aria-autocomplete="list" aria-label="Search screens and actions"
            placeholder="Search screens and actions…" autocomplete="off" spellcheck="false" />
        </label>
        <div class="palette-list" id="paletteList" role="listbox" aria-label="Results"></div>
        <div class="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>Enter</kbd> open</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </div>`,
    onMount: (dialog) => {
      const input = dialog.body.querySelector('#paletteInput');
      const list = dialog.body.querySelector('#paletteList');

      const paint = () => {
        if (results.length) {
          let html = '';
          let group = '';
          results.forEach((item, index) => {
            if (item.group !== group) {
              group = item.group;
              html += `<p class="palette-group">${escapeHtml(group)}</p>`;
            }
            html += row(item, index);
          });
          list.innerHTML = html;
        } else {
          list.innerHTML = '<div class="palette-empty">No matching screen or action.</div>';
        }
        const activeEl = list.querySelector('.is-active');
        if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', results.length ? `paletteOpt${active}` : '');
      };

      const choose = (index) => {
        const item = results[index];
        if (!item) return;
        api.close();
        if (item.hash) {
          location.hash = item.hash;
          return;
        }
        Promise.resolve(item.run?.()).catch((err) => {
          toast('Command failed', { message: err?.message || 'Could not run that action.', type: 'err' });
        });
      };

      input.addEventListener('input', () => {
        results = filterItems(input.value.trim());
        active = 0;
        paint();
      });

      list.addEventListener('click', (event) => {
        const button = event.target.closest('.palette-item');
        if (button) choose(Number(button.dataset.index));
      });

      input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (!results.length) return;
          active = (active + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length;
          paint();
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          choose(active);
        }
      });

      paint();
      input.focus({ preventScroll: true });
      input.select();
    },
  });

  return api;
};
