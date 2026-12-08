/* AutoPulse OBD2 — user-defined PIDs */

import { evalFormula } from '../core/utils.js';
import { getState } from '../core/store.js';
import { sanitizeCustomPid } from '../core/validation.js';

export const customToPid = (raw) => {
  const c = sanitizeCustomPid(raw);
  if (!c) return null;
  return {
    key: `custom_${c.id}`,
    pid: c.pid,
    mode: c.mode,
    name: c.name,
    short: c.name,
    unit: c.unit,
    category: 'Custom',
    min: c.min,
    max: c.max,
    decimals: c.decimals,
    bytes: c.bytes,
    custom: true,
    formula: c.formula,
    decode: (bytes) => {
      try {
        return evalFormula(c.formula, bytes);
      } catch {
        return NaN;
      }
    },
  };
};

export const allCustomPids = () => (getState().customPids || [])
  .map(customToPid)
  .filter(Boolean);

export const demoBytesFor = (values = {}) => [
  Math.max(0, Math.round(values.speed || 0)),
  Math.floor((values.rpm || 0) / 256),
  Math.round(values.rpm || 0) % 256,
  Math.max(0, Math.round((values.coolant || 0) + 40)),
];
