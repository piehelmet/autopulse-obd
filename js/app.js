/* AutoPulse OBD2 — application bootstrap and hash router */

import { getState, subscribe, activeVehicle, rememberConnection } from './core/store.js';
import { loadBundledDtcPack } from './data/dtc.js';
import { hydrateIcons } from './core/icons.js';
import { initTripRecorder } from './core/trips.js';
import { record } from './core/history.js';
import { connection } from './obd/connection.js';
import { escapeHtml } from './core/utils.js';
import { toast } from './ui/components.js';
import { applyTheme, openConnectionModal } from './ui/settings.js';
import { toggleHud } from './ui/hud.js';
import { openPalette } from './ui/palette.js';

import * as dashboardScreen from './ui/dashboard.js';
import * as liveScreen from './ui/live.js';
import * as diagnosticsScreen from './ui/diagnostics.js';
import * as tripsScreen from './ui/trips.js';
import * as performanceScreen from './ui/performance.js';
import * as serviceScreen from './ui/service.js';
import * as terminalScreen from './ui/terminal.js';
import * as garageScreen from './ui/garage.js';
import * as settingsScreen from './ui/settings.js';

const routes = {
  dashboard: { title: 'Dashboard', sub: 'Live vehicle telemetry', render: dashboardScreen.render },
  live: { title: 'Live data', sub: 'Every sensor the ECU exposes', render: liveScreen.render },
  diagnostics: { title: 'Diagnostics', sub: 'Trouble codes and emissions readiness', render: diagnosticsScreen.render },
  trips: { title: 'Trips', sub: 'Distance, fuel and cost logging', render: tripsScreen.render },
  performance: { title: 'Performance', sub: 'Timed acceleration and braking runs', render: performanceScreen.render },
  service: { title: 'Service & coding', sub: 'Maintenance routines and adaptations', render: serviceScreen.render },
  terminal: { title: 'Terminal', sub: 'Raw ELM327 commands', render: terminalScreen.render },
  garage: { title: 'Garage', sub: 'Vehicle profiles', render: garageScreen.render },
  settings: { title: 'Settings', sub: 'Connection and app preferences', render: settingsScreen.render },
};

let cleanup = null;
let currentRoute = '';
let lastVehicleId = '';

/* Sidebar order for the classic layout, and the grouped layout used by the
   "Clean" navigation mode. */
const NAV_ORDER = ['dashboard', 'live', 'diagnostics', 'trips', 'performance', 'service', 'terminal', 'garage', 'settings'];
const NAV_GROUPS = [
  { label: 'Drive', routes: ['dashboard', 'live', 'trips'] },
  { label: 'Diagnose', routes: ['diagnostics', 'performance', 'service'] },
  { label: 'Tools', routes: ['terminal', 'garage', 'settings'] },
];

const applyNavigation = (mode) => {
  const nav = document.querySelector('.sidebar .nav');
  if (!nav) return;
  const clean = mode === 'clean';
  document.documentElement.dataset.nav = clean ? 'clean' : 'classic';
  const anchors = new Map([...nav.querySelectorAll('a[data-route]')].map((a) => [a.dataset.route, a]));
  nav.querySelectorAll('.nav-label').forEach((el) => el.remove());

  if (!clean) {
    NAV_ORDER.forEach((name) => {
      const link = anchors.get(name);
      if (link) nav.appendChild(link);
    });
    return;
  }

  const fragment = document.createDocumentFragment();
  NAV_GROUPS.forEach((group) => {
    const label = document.createElement('p');
    label.className = 'nav-label';
    label.textContent = group.label;
    fragment.appendChild(label);
    group.routes.forEach((name) => {
      const link = anchors.get(name);
      if (link) fragment.appendChild(link);
    });
  });
  nav.replaceChildren(fragment);
};

const $ = (id) => document.getElementById(id);

const setStatus = () => {
  const status = connection.status;
  const isDemo = connection.mode === 'demo';
  const connected = status === 'connected';
  const label = connected ? (isDemo ? 'Demo' : 'Live') : status === 'connecting' ? 'Connecting' : status === 'error' ? 'Error' : 'Offline';
  const dotClass = status === 'error' ? 'err' : connected ? (isDemo ? 'demo' : '') : 'off';

  const topText = $('topStatusText');
  const topDot = $('topStatusDot');
  const sideText = $('sideStatusText');
  const sideDot = $('sideStatusDot');
  const sideAdapter = $('sideAdapterText');
  const sideBtn = $('sideConnectBtn');

  if (topText) topText.textContent = label;
  if (topDot) topDot.className = `status-dot ${dotClass}`.trim();
  if (sideDot) sideDot.className = `status-dot ${dotClass}`.trim();
  if (sideText) {
    sideText.textContent = connected
      ? (isDemo ? 'Demo vehicle' : 'Adapter connected')
      : status === 'connecting' ? 'Connecting…' : status === 'error' ? 'Connection error' : 'Disconnected';
  }
  if (sideAdapter) {
    const adapter = connection.info.adapter || '';
    const firmware = connection.info.firmware || '';
    // Adapters that report only a firmware string would otherwise show
    // "ELM327 v1.5 · ELM327 v1.5".
    const detail = adapter && firmware && adapter !== firmware
      ? `${adapter} · ${firmware}`
      : (adapter || firmware);
    sideAdapter.textContent = connected ? detail : (connection.error || 'No adapter connected');
  }
  if (sideBtn) sideBtn.textContent = connected ? 'Manage connection' : 'Connection setup';
};

const setVehiclePill = () => {
  const v = activeVehicle();
  const el = $('vehiclePillText');
  if (el) el.textContent = v?.name || `${v?.make || ''} ${v?.model || ''}`.trim() || 'No vehicle';
};

const routeName = () => {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  return routes[raw] ? raw : 'dashboard';
};

const renderRoute = () => {
  const name = routeName();
  const route = routes[name];
  if (!route) return;

  if (cleanup) {
    try { cleanup(); } catch (err) { console.warn('AutoPulse: screen cleanup failed', err); }
    cleanup = null;
  }

  document.body.classList.remove('nav-open');
  currentRoute = name;

  document.querySelectorAll('[data-route]').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === name);
  });

  const title = $('pageTitle');
  const sub = $('pageSub');
  if (title) title.textContent = route.title;
  if (sub) sub.textContent = route.sub;
  document.title = `${route.title} · AutoPulse OBD2`;

  const view = $('view');
  if (!view) return;
  view.innerHTML = '';
  try {
    cleanup = route.render(view) || null;
  } catch (err) {
    console.error('AutoPulse: failed to render screen', name, err);
    view.innerHTML = `<div class="empty"><b>This screen failed to load</b><p>${escapeHtml(String(err?.message || err))}</p><button class="btn btn-primary btn-sm" data-reload>Reload app</button></div>`;
    view.querySelector('[data-reload]')?.addEventListener('click', () => location.reload());
  }
  hydrateIcons(document);
  setStatus();
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
};

const bindChrome = () => {
  $('menuBtn')?.addEventListener('click', () => {
    document.body.classList.toggle('nav-open');
  });

  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('nav-open')) return;
    if (e.target.closest('#sidebar') || e.target.closest('#menuBtn')) return;
    document.body.classList.remove('nav-open');
  });

  $('sideConnectBtn')?.addEventListener('click', () => openConnectionModal());
  $('connPill')?.addEventListener('click', () => openConnectionModal());
  $('vehiclePill')?.addEventListener('click', () => { location.hash = '#/garage'; });
  $('hudBtn')?.addEventListener('click', () => toggleHud());
  $('searchBtn')?.addEventListener('click', () => openPalette());

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openPalette();
    }
  });

  document.querySelectorAll('.sidebar .nav a, .mobile-nav a').forEach((a) => {
    a.addEventListener('click', () => document.body.classList.remove('nav-open'));
  });

  window.addEventListener('hashchange', renderRoute);
};

const bindInstall = () => {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__apInstallPrompt = e;
    window.dispatchEvent(new CustomEvent('autopulse:installable'));
  });
  window.addEventListener('appinstalled', () => {
    window.__apInstallPrompt = null;
    toast('AutoPulse installed', { message: 'It now runs as a standalone offline app.', type: 'ok' });
  });
};

const registerServiceWorker = () => {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol === 'file:') return;
  // The Android build ships its own copy of the assets, so a service worker
  // would only add a second cache layer (and Capacitor's local server can
  // serve stale files). Offline support there comes from the APK itself.
  if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => {
      console.warn('AutoPulse: service worker registration failed', err);
    });
  });
};

const bindStore = () => {
  lastVehicleId = getState().activeVehicleId;
  applyTheme(getState().theme);

  subscribe((state) => {
    applyTheme(state.theme);
    applyNavigation(state.settings.navigation);
    setVehiclePill();
    connection.setAutoReconnect(state.settings.autoReconnect);
    connection.setPreferredProtocol(state.settings.adapterProtocol);
    if (state.activeVehicleId !== lastVehicleId) {
      lastVehicleId = state.activeVehicleId;
      connection.setVehicle(activeVehicle());
    }
  });
};

const boot = () => {
  hydrateIcons(document);
  bindChrome();
  bindInstall();
  bindStore();
  registerServiceWorker();
  initTripRecorder();
  applyNavigation(getState().settings.navigation);

  connection.setPollRate(getState().settings.pollRate);
  connection.setAutoReconnect(getState().settings.autoReconnect);
  connection.setPreferredProtocol(getState().settings.adapterProtocol);
  connection.setVehicle(activeVehicle());
  setVehiclePill();
  setStatus();
  connection.on('status', (payload) => {
    setStatus();
    // Persist the adapter that actually worked so the next launch can offer
    // a one-tap reconnect instead of another device-picker round trip.
    if (payload.status === 'connected' && connection.mode !== 'demo') {
      const link = connection.getLink();
      if (link) rememberConnection(link);
    }
  });
  connection.on('reconnected', () => {
    toast('Adapter reconnected', { message: connection.info.adapter, type: 'ok' });
  });
  // Keep a short rolling history for the live sparklines and chart widgets.
  connection.on('data', (values) => record(values));

  window.addEventListener('autopulse:storage-error', (event) => {
    toast('Could not save data', {
      message: event.detail?.message || 'Browser storage is full. Export a backup and remove old trips.',
      type: 'err',
      timeout: 7000,
    });
  });

  if (!location.hash) {
    history.replaceState(null, '', '#/dashboard');
  }
  renderRoute();

  const settings = getState().settings;
  const last = getState().lastConnection;
  if (settings.autoConnectDemo) {
    connection.connectDemo(activeVehicle()).catch((err) => {
      console.warn('AutoPulse: demo auto-connect failed', err);
      toast('Demo unavailable', { message: err.message, type: 'err' });
    });
  } else if (settings.autoReconnect && last) {
    // Silent best-effort reconnect. If the adapter is off or out of range the
    // dashboard shows the connect panel rather than an error popup.
    connection.connectSaved(last).catch((err) => {
      console.warn('AutoPulse: adapter auto-reconnect failed', err);
    });
  }

  // Apply the code pack bundled with this release (or a newer one than the
  // user already stored) so manufacturer/module descriptions work offline
  // without a manual library update.
  loadBundledDtcPack().then(() => {
    if (currentRoute === 'diagnostics') renderRoute();
  });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
