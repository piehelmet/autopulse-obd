/* AutoPulse OBD2 — validation helpers for untrusted state and custom PIDs */

import { isValidFormula, uid } from './utils.js';

const ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const HEX_01_RE = /^[0-9A-F]{2}$/;
const HEX_22_RE = /^[0-9A-F]{4}$/;

const objectOrEmpty = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const text = (value, fallback = '', max = 200) => {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim();
  return clean ? clean.slice(0, max) : fallback;
};

const number = (value, fallback, min = -Infinity, max = Infinity) => {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const integer = (value, fallback, min, max) =>
  Math.round(number(value, fallback, min, max));

/* Custom PIDs come from localStorage, backups and the editor. Treat all three
 * as untrusted: a bad mode/PID is sent to the adapter, and a bad id is used in
 * DOM attributes. Invalid records are dropped instead of crashing the UI. */
export const sanitizeCustomPid = (raw) => {
  const src = objectOrEmpty(raw);
  const mode = String(src.mode ?? '22').trim().padStart(2, '0') === '01' ? '01' : '22';
  const pid = String(src.pid ?? '')
    .toUpperCase()
    .replace(/[^0-9A-F]/g, '')
    .slice(0, mode === '01' ? 2 : 4);

  if (!(mode === '01' ? HEX_01_RE.test(pid) : HEX_22_RE.test(pid))) return null;

  const formula = text(src.formula, 'A', 120);
  if (!isValidFormula(formula)) return null;

  const min = number(src.min, 0, -1e9, 1e9);
  let max = number(src.max, 100, -1e9, 1e9);
  if (!(max > min)) max = min + 100;

  const id = ID_RE.test(String(src.id || '')) ? String(src.id) : uid('cp');

  return {
    id,
    name: text(src.name, 'Custom PID', 40),
    unit: text(src.unit, '', 10),
    mode,
    pid,
    formula,
    bytes: integer(src.bytes, 2, 1, 4),
    min,
    max,
    decimals: integer(src.decimals, 1, 0, 3),
  };
};

export const sanitizeCustomPids = (list) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const pid = sanitizeCustomPid(raw);
    if (!pid) continue;
    // Duplicate ids collapse to the same data-key and poll key. Re-key instead
    // of silently dropping an otherwise valid user definition.
    while (seen.has(pid.id)) pid.id = uid('cp');
    seen.add(pid.id);
    out.push(pid);
  }
  return out;
};

export const safeId = (value, prefix) =>
  ID_RE.test(String(value || '')) ? String(value) : uid(prefix);
