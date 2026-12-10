/* AutoPulse OBD2 — persistent application store */

import { uid, debounce } from './utils.js';
import { safeId, sanitizeCustomPids } from './validation.js';

const KEY = 'autopulse.state.v1';
const VERSION = 3;
const MAX_TRIPS = 200;
const MAX_PERF_RESULTS = 100;
const MAX_SERVICE_RECORDS = 100;
const MAX_TRIP_SAMPLES = 900;
const MAX_DATE = 8.64e15;

const starterVehicle = () => ({
  id: 'veh_default',
  name: 'My vehicle',
  make: '',
  model: '',
  year: new Date().getFullYear(),
  vin: '',
  vinSpecs: null,
  vinDecodedAt: null,
  vinRecalls: [],
  vinRecallsAt: null,
  plate: '',
  fuel: 'Gasoline',
  tank: 55,
  odometer: 0,
  color: '#28e0b9',
  notes: 'Add your car details in the Garage for accurate fuel and trip figures.',
  createdAt: Date.now(),
});

export const defaultDashboards = () => [
  {
    id: 'dash_main',
    name: 'Main',
    items: [
      { id: uid('it'), pid: 'rpm', type: 'gauge', w: 3, h: 2 },
      { id: uid('it'), pid: 'speed', type: 'gauge', w: 3, h: 2 },
      { id: uid('it'), pid: 'coolant', type: 'gauge', w: 3, h: 2 },
      { id: uid('it'), pid: 'fuelLevel', type: 'gauge', w: 3, h: 2 },
      { id: uid('it'), pid: 'voltage', type: 'num', w: 3, h: 1 },
      { id: uid('it'), pid: 'intake', type: 'num', w: 3, h: 1 },
      { id: uid('it'), pid: 'throttle', type: 'bar', w: 3, h: 1 },
      { id: uid('it'), pid: 'load', type: 'bar', w: 3, h: 1 },
    ],
  },
  {
    id: 'dash_power',
    name: 'Powertrain',
    items: [
      { id: uid('it'), pid: 'rpm', type: 'gauge', w: 4, h: 2 },
      { id: uid('it'), pid: 'maf', type: 'gauge', w: 4, h: 2 },
      { id: uid('it'), pid: 'map', type: 'gauge', w: 4, h: 2 },
      { id: uid('it'), pid: 'timing', type: 'num', w: 3, h: 1 },
      { id: uid('it'), pid: 'fuelRate', type: 'num', w: 3, h: 1 },
      { id: uid('it'), pid: 'torqueActual', type: 'bar', w: 3, h: 1 },
      { id: uid('it'), pid: 'oilTemp', type: 'num', w: 3, h: 1 },
    ],
  },
];

const defaultSettings = () => ({
  units: 'metric',
  pollRate: 250,
  autoConnectDemo: false,
  autoReconnect: true,
  autoRecordTrips: false,
  fuelPrice: 1.75,
  currency: '€',
  hudPrimary: 'speed',
  hudSecondary: 'rpm',
  shiftLight: 6200,
  confirmClearCodes: true,
  showTips: true,
  navigation: 'classic',
  serialBaud: 38400,
  adapterProtocol: 'auto',
});

const defaults = () => ({
  version: VERSION,
  theme: 'dark',
  settings: defaultSettings(),
  vehicles: [starterVehicle()],
  activeVehicleId: 'veh_default',
  dashboards: defaultDashboards(),
  activeDashboardId: 'dash_main',
  lastConnection: null,
  trips: [],
  perfResults: [],
  serviceHistory: [],
  favorites: ['rpm', 'speed', 'coolant', 'fuelLevel', 'voltage', 'throttle'],
  customPids: [],
  coding: {},
  seenWelcome: false,
  installedAt: Date.now(),
});

/* ------------------------------------------------------------------ */
/* Normalisation                                                        */
/* ------------------------------------------------------------------ */

const objectOrEmpty = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const safeText = (value, fallback = '', max = 200) => {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim();
  return clean ? clean.slice(0, max) : fallback;
};

const safeNumber = (value, fallback, min = -Infinity, max = Infinity) => {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const safeInt = (value, fallback, min, max) => Math.round(safeNumber(value, fallback, min, max));

const normalizeSettings = (raw) => {
  const s = objectOrEmpty(raw);
  const d = defaultSettings();
  const pollRate = safeInt(s.pollRate, d.pollRate, 80, 5000);

  return {
    units: s.units === 'imperial' ? 'imperial' : 'metric',
    pollRate: Math.round(pollRate / 50) * 50,
    autoConnectDemo: typeof s.autoConnectDemo === 'boolean' ? s.autoConnectDemo : d.autoConnectDemo,
    autoReconnect: typeof s.autoReconnect === 'boolean' ? s.autoReconnect : d.autoReconnect,
    autoRecordTrips: typeof s.autoRecordTrips === 'boolean' ? s.autoRecordTrips : d.autoRecordTrips,
    fuelPrice: safeNumber(s.fuelPrice, d.fuelPrice, 0, 100),
    currency: safeText(s.currency, d.currency, 4),
    hudPrimary: safeText(s.hudPrimary, d.hudPrimary, 64),
    hudSecondary: safeText(s.hudSecondary, d.hudSecondary, 64),
    shiftLight: safeInt(s.shiftLight, d.shiftLight, 1000, 12000),
    confirmClearCodes: typeof s.confirmClearCodes === 'boolean' ? s.confirmClearCodes : d.confirmClearCodes,
    showTips: typeof s.showTips === 'boolean' ? s.showTips : d.showTips,
    navigation: s.navigation === 'clean' ? 'clean' : 'classic',
    serialBaud: safeInt(s.serialBaud, d.serialBaud, 1200, 1000000),
    adapterProtocol: safeText(s.adapterProtocol, d.adapterProtocol, 80),
  };
};

const nullableNumber = (value, min, max) => safeNumber(value, null, min, max);

const epaRating = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const combined = nullableNumber(raw.combined, 0, 200);
  if (!combined) return null;
  return {
    id: nullableNumber(raw.id, 0, 1e9),
    year: nullableNumber(raw.year, 1900, 2100),
    make: safeText(raw.make, '', 40),
    model: safeText(raw.model, '', 60),
    description: safeText(raw.description, '', 90),
    fuelType: safeText(raw.fuelType, '', 40),
    city: nullableNumber(raw.city, 0, 200),
    highway: nullableNumber(raw.highway, 0, 200),
    combined,
    annualFuelCost: nullableNumber(raw.annualFuelCost, 0, 1e6),
    co2PerMile: nullableNumber(raw.co2PerMile, 0, 1e6),
    rangeMiles: nullableNumber(raw.rangeMiles, 0, 5000),
    drive: safeText(raw.drive, '', 40),
    transmission: safeText(raw.transmission, '', 60),
    engine: safeText(raw.engine, '', 60),
    vehicleClass: safeText(raw.vehicleClass, '', 60),
    source: 'FuelEconomy.gov',
    fetchedAt: nullableNumber(raw.fetchedAt, 0, MAX_DATE),
  };
};

const complaintSummary = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const integer = (value) => Math.max(0, Math.round(Number(value) || 0));
  return {
    count: integer(raw.count),
    crash: integer(raw.crash),
    fire: integer(raw.fire),
    injuries: integer(raw.injuries),
    deaths: integer(raw.deaths),
    topComponents: Array.isArray(raw.topComponents)
      ? raw.topComponents
        .filter((item) => item && typeof item === 'object')
        .slice(0, 8)
        .map((item) => ({ name: safeText(item.name, '', 60), count: integer(item.count) }))
      : [],
    recent: Array.isArray(raw.recent)
      ? raw.recent
        .filter((item) => item && typeof item === 'object')
        .slice(0, 6)
        .map((item) => ({
          date: safeText(item.date, '', 20),
          component: safeText(item.component, '', 60),
          summary: safeText(item.summary, '', 220),
        }))
      : [],
    source: 'NHTSA complaints',
    fetchedAt: nullableNumber(raw.fetchedAt, 0, MAX_DATE),
  };
};

const safetyRating = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stars = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n) : null;
  };
  const rating = {
    vehicleId: nullableNumber(raw.vehicleId, 0, 1e9),
    description: safeText(raw.description, '', 90),
    overall: stars(raw.overall),
    front: stars(raw.front),
    side: stars(raw.side),
    rollover: stars(raw.rollover),
    rolloverRisk: nullableNumber(raw.rolloverRisk, 0, 1),
    esc: safeText(raw.esc, '', 20),
    forwardCollision: safeText(raw.forwardCollision, '', 20),
    laneDeparture: safeText(raw.laneDeparture, '', 20),
    source: 'NHTSA NCAP',
    fetchedAt: nullableNumber(raw.fetchedAt, 0, MAX_DATE),
  };
  return rating.overall || rating.front || rating.side || rating.rollover ? rating : null;
};

const normalizeVehicle = (raw, index) => {
  const v = objectOrEmpty(raw);
  return {
    ...v,
    id: safeId(v.id, 'veh'),
    name: safeText(v.name, `Vehicle ${index + 1}`, 60),
    make: safeText(v.make, '', 40),
    model: safeText(v.model, '', 60),
    year: safeInt(v.year, new Date().getFullYear(), 1900, 2100),
    vin: safeText(v.vin, '', 17).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    vinSpecs: v.vinSpecs && typeof v.vinSpecs === 'object' && !Array.isArray(v.vinSpecs) ? v.vinSpecs : null,
    vinDecodedAt: safeNumber(v.vinDecodedAt, null, 0, MAX_DATE),
    vinRecalls: Array.isArray(v.vinRecalls)
      ? v.vinRecalls.filter((item) => item && typeof item === 'object').slice(0, 50)
      : [],
    vinRecallsAt: safeNumber(v.vinRecallsAt, null, 0, MAX_DATE),
    epa: epaRating(v.epa),
    epaAt: nullableNumber(v.epaAt, 0, MAX_DATE),
    complaints: complaintSummary(v.complaints),
    complaintsAt: nullableNumber(v.complaintsAt, 0, MAX_DATE),
    safety: safetyRating(v.safety),
    safetyAt: nullableNumber(v.safetyAt, 0, MAX_DATE),
    plate: safeText(v.plate, '', 12),
    fuel: safeText(v.fuel, 'Gasoline', 30),
    tank: safeNumber(v.tank, 55, 0, 300),
    odometer: safeNumber(v.odometer, 0, 0, 1e9),
    color: safeText(v.color, '#28e0b9', 20),
    notes: safeText(v.notes, '', 300),
    createdAt: safeNumber(v.createdAt, Date.now(), 0, MAX_DATE),
  };
};

const normalizeVehicles = (list) => {
  const source = Array.isArray(list) ? list : [];
  const seen = new Set();
  const vehicles = source
    .map((item, index) => normalizeVehicle(item, index))
    .filter((vehicle) => {
      if (seen.has(vehicle.id)) vehicle.id = uid('veh');
      seen.add(vehicle.id);
      return true;
    });
  return vehicles.length ? vehicles : [starterVehicle()];
};

const DASH_TYPES = new Set(['gauge', 'num', 'bar', 'chart']);

const normalizeDashboardItem = (raw) => {
  const item = objectOrEmpty(raw);
  const pid = safeText(item.pid, '', 64);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(pid)) return null;
  return {
    ...item,
    id: safeId(item.id, 'it'),
    pid,
    type: DASH_TYPES.has(item.type) ? item.type : 'gauge',
    w: safeInt(item.w, 3, 1, 12),
    h: safeInt(item.h, 2, 1, 4),
  };
};

const normalizeDashboard = (raw, index) => {
  const dash = objectOrEmpty(raw);
  return {
    ...dash,
    id: safeId(dash.id, 'dash'),
    name: safeText(dash.name, `Page ${index + 1}`, 40),
    items: (Array.isArray(dash.items) ? dash.items : [])
      .map(normalizeDashboardItem)
      .filter(Boolean),
  };
};

const normalizeDashboards = (list) => {
  const source = Array.isArray(list) ? list : [];
  const seen = new Set();
  const dashboards = source
    .map((item, index) => normalizeDashboard(item, index))
    .filter((dash) => {
      if (seen.has(dash.id)) dash.id = uid('dash');
      seen.add(dash.id);
      return true;
    });
  return dashboards.length ? dashboards : defaultDashboards();
};

const normalizeRecord = (raw, prefix) => {
  const record = objectOrEmpty(raw);
  if (!Object.keys(record).length) return null;
  return {
    ...record,
    id: safeId(record.id, prefix),
    createdAt: safeNumber(record.createdAt, Date.now(), 0, MAX_DATE),
  };
};

const compactSamples = (raw, max = MAX_TRIP_SAMPLES) => {
  const samples = objectOrEmpty(raw);
  const length = Math.min(
    Array.isArray(samples.t) ? samples.t.length : 0,
    Array.isArray(samples.speed) ? samples.speed.length : 0,
    Array.isArray(samples.fuel) ? samples.fuel.length : 0,
  );
  if (!length) return { t: [], speed: [], fuel: [] };

  const step = Math.max(1, Math.ceil(length / max));
  const t = [];
  const speed = [];
  const fuel = [];
  for (let i = 0; i < length; i += step) {
    t.push(safeNumber(samples.t[i], 0, 0, 1e9));
    speed.push(safeNumber(samples.speed[i], 0, 0, 1000));
    fuel.push(safeNumber(samples.fuel[i], 0, 0, 1000));
  }
  const last = length - 1;
  if ((last % step) !== 0) {
    t.push(safeNumber(samples.t[last], 0, 0, 1e9));
    speed.push(safeNumber(samples.speed[last], 0, 0, 1000));
    fuel.push(safeNumber(samples.fuel[last], 0, 0, 1000));
  }
  return { t, speed, fuel };
};

const normalizeTrips = (list) => {
  if (!Array.isArray(list)) return [];
  return list
    .map((raw) => {
      const trip = normalizeRecord(raw, 'trip');
      if (!trip) return null;
      if (trip.samples) trip.samples = compactSamples(trip.samples);
      return trip;
    })
    .filter(Boolean)
    .slice(0, MAX_TRIPS);
};

const normalizeStrings = (list, max = 200) => {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (!value || value.length > 80 || out.includes(value)) continue;
    out.push(value);
    if (out.length >= max) break;
  }
  return out;
};

const isUnsafeKey = (key) =>
  key === '__proto__' || key === 'constructor' || key === 'prototype';

const normalizeCoding = (raw) => {
  const source = objectOrEmpty(raw);
  const out = {};
  Object.entries(source).slice(0, 50).forEach(([brandId, modules]) => {
    if (isUnsafeKey(brandId) || !/^[A-Za-z0-9_-]{1,40}$/.test(brandId)) return;
    const moduleSource = objectOrEmpty(modules);
    const moduleOut = {};
    Object.entries(moduleSource).slice(0, 100).forEach(([moduleId, functions]) => {
      if (isUnsafeKey(moduleId) || !/^[A-Za-z0-9_-]{1,40}$/.test(moduleId)) return;
      const functionSource = objectOrEmpty(functions);
      const functionOut = {};
      Object.entries(functionSource).slice(0, 100).forEach(([functionId, value]) => {
        if (isUnsafeKey(functionId)) return;
        if (/^[A-Za-z0-9_-]{1,40}$/.test(functionId) && typeof value === 'boolean') {
          functionOut[functionId] = value;
        }
      });
      moduleOut[moduleId] = functionOut;
    });
    out[brandId] = moduleOut;
  });
  return out;
};

const normalizeConnection = (raw) => {
  const link = objectOrEmpty(raw);
  if (link.mode !== 'serial' && link.mode !== 'bluetooth') return null;
  return {
    mode: link.mode,
    deviceId: safeText(link.deviceId, '', 200),
    name: safeText(link.name, '', 120),
    baudRate: safeInt(link.baudRate, 38400, 1200, 1000000),
    protocol: safeText(link.protocol, 'auto', 80),
    at: safeNumber(link.at, Date.now(), 0, MAX_DATE),
  };
};

export const normalizeState = (saved = {}) => {
  const src = objectOrEmpty(saved);
  const base = defaults();
  const version = Number(src.version) || 1;

  const vehicles = normalizeVehicles(src.vehicles);
  const dashboards = normalizeDashboards(src.dashboards);
  const state = {
    version: VERSION,
    theme: ['dark', 'light', 'classic', 'nova'].includes(src.theme) ? src.theme : 'dark',
    settings: normalizeSettings(src.settings),
    vehicles,
    activeVehicleId: vehicles.some((v) => v.id === src.activeVehicleId)
      ? src.activeVehicleId
      : vehicles[0].id,
    dashboards,
    activeDashboardId: dashboards.some((d) => d.id === src.activeDashboardId)
      ? src.activeDashboardId
      : dashboards[0].id,
    lastConnection: normalizeConnection(src.lastConnection),
    trips: normalizeTrips(src.trips),
    perfResults: (Array.isArray(src.perfResults) ? src.perfResults : [])
      .map((item) => normalizeRecord(item, 'perf'))
      .filter(Boolean)
      .slice(0, MAX_PERF_RESULTS),
    serviceHistory: (Array.isArray(src.serviceHistory) ? src.serviceHistory : [])
      .map((item) => normalizeRecord(item, 'svc'))
      .filter(Boolean)
      .slice(0, MAX_SERVICE_RECORDS),
    favorites: normalizeStrings(src.favorites),
    customPids: sanitizeCustomPids(src.customPids),
    coding: normalizeCoding(src.coding),
    seenWelcome: typeof src.seenWelcome === 'boolean' ? src.seenWelcome : false,
    installedAt: safeNumber(src.installedAt, base.installedAt, 0, MAX_DATE),
  };

  // v2: the demo is opt-in. Older installs auto-started the simulator, which
  // made the demo look like the default vehicle.
  if (version < 2) {
    state.settings.autoConnectDemo = false;
    state.settings.autoReconnect = true;
    if (state.vehicles.length === 1 && state.vehicles[0].id === 'veh_demo') {
      state.vehicles = [starterVehicle()];
      state.activeVehicleId = state.vehicles[0].id;
    }
  }

  return state;
};

/* ------------------------------------------------------------------ */
/* Persistence                                                          */
/* ------------------------------------------------------------------ */

const reportStorageError = (err) => {
  console.warn('AutoPulse: failed to save state', err);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('autopulse:storage-error', {
        detail: { message: err?.message || 'Browser storage is full' },
      }));
    }
  } catch { /* CustomEvent may not exist in a test environment */ }
};

const writeState = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    reportStorageError(err);
    return false;
  }
};

const load = () => {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const saved = JSON.parse(raw);
    const merged = normalizeState(saved);
    if ((Number(saved?.version) || 1) < VERSION) writeState();
    return merged;
  } catch (err) {
    console.warn('AutoPulse: failed to load saved state', err);
    return defaults();
  }
};

let state = load();
const listeners = new Set();

const persist = debounce(writeState, 180);

export const getState = () => state;

export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const setState = (mutator, { silent = false } = {}) => {
  mutator(state);
  persist();
  if (!silent) listeners.forEach((fn) => fn(state));
  return state;
};

export const save = () => writeState();

export const resetState = () => {
  state = defaults();
  save();
  listeners.forEach((fn) => fn(state));
  return state;
};

export const exportState = () => JSON.stringify(state, null, 2);

export const importState = (text) => {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Backup is not a valid object');
  }
  if (!Array.isArray(parsed.vehicles) && !parsed.settings) {
    throw new Error('Backup does not look like an AutoPulse backup');
  }
  state = normalizeState(parsed);
  save();
  listeners.forEach((fn) => fn(state));
  return state;
};

export const activeVehicle = () => state.vehicles.find((v) => v.id === state.activeVehicleId) || state.vehicles[0];

export const updateVehicle = (vehicle) => {
  setState((s) => {
    const idx = s.vehicles.findIndex((v) => v.id === vehicle.id);
    if (idx >= 0) s.vehicles[idx] = { ...s.vehicles[idx], ...vehicle };
    else s.vehicles.push({ ...vehicle, id: vehicle.id || uid('veh') });
    if (!s.activeVehicleId) s.activeVehicleId = vehicle.id;
  });
};

export const addVehicle = (vehicle) => {
  const v = {
    id: uid('veh'),
    createdAt: Date.now(),
    ...vehicle,
  };
  setState((s) => {
    s.vehicles.push(v);
    s.activeVehicleId = v.id;
  });
  return v;
};

export const removeVehicle = (id) => {
  setState((s) => {
    s.vehicles = s.vehicles.filter((v) => v.id !== id);
    if (!s.vehicles.length) s.vehicles = [starterVehicle()];
    if (s.activeVehicleId === id) s.activeVehicleId = s.vehicles[0].id;
  });
};

export const setActiveVehicle = (id) => {
  setState((s) => {
    if (s.vehicles.some((v) => v.id === id)) s.activeVehicleId = id;
  });
};

/* Remember the last real adapter so the app can offer a one-tap reconnect.
 * Stored silently: this is infrastructure, not a user-visible state change. */
export const rememberConnection = (link) => {
  const clean = normalizeConnection(link);
  if (!clean) return;
  setState((s) => {
    s.lastConnection = { ...clean, at: Date.now() };
  }, { silent: true });
};

export const forgetConnection = () => {
  setState((s) => { s.lastConnection = null; }, { silent: true });
};

export const toggleFavorite = (key) => {
  if (typeof key !== 'string' || !key.trim()) return;
  setState((s) => {
    const i = s.favorites.indexOf(key);
    if (i >= 0) s.favorites.splice(i, 1);
    else s.favorites.push(key);
  });
};

export const addTrip = (trip) => {
  setState((s) => {
    const record = { id: uid('trip'), createdAt: Date.now(), ...trip };
    if (record.samples) record.samples = compactSamples(record.samples);
    s.trips.unshift(record);
    if (s.trips.length > MAX_TRIPS) s.trips.length = MAX_TRIPS;
  });
};

export const removeTrip = (id) => {
  setState((s) => {
    s.trips = s.trips.filter((t) => t.id !== id);
  });
};

export const addPerfResult = (result) => {
  setState((s) => {
    s.perfResults.unshift({ id: uid('perf'), createdAt: Date.now(), ...result });
    if (s.perfResults.length > MAX_PERF_RESULTS) s.perfResults.length = MAX_PERF_RESULTS;
  });
};

export const addServiceRecord = (record) => {
  setState((s) => {
    s.serviceHistory.unshift({ id: uid('svc'), createdAt: Date.now(), ...record });
    if (s.serviceHistory.length > MAX_SERVICE_RECORDS) s.serviceHistory.length = MAX_SERVICE_RECORDS;
  });
};

export const stateKey = KEY;
