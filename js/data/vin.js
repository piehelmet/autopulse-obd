/* AutoPulse OBD2 — VIN decoding and NHTSA safety recall lookup
 *
 * Specs come from the free, official NHTSA vPIC service:
 *   https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/{VIN}
 * Safety campaigns come from:
 *   https://api.nhtsa.gov/recalls/recallsByVehicle?make=&model=&modelYear=
 *
 * Both services are public and CORS-enabled, so the hosted PWA can call them
 * directly. Results are cached on the vehicle profile by the UI layer, which
 * keeps specs and recalls visible when the car is offline.
 *
 * This module only normalises data the services actually return. It never
 * invents missing specs or vehicle history.
 */

const VPIC_BASE = 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended';
const RECALL_BASE = 'https://api.nhtsa.gov/recalls/recallsByVehicle';
const COMPLAINTS_BASE = 'https://api.nhtsa.gov/complaints/complaintsByVehicle';
const SAFETY_BASE = 'https://api.nhtsa.gov/SafetyRatings';
const EPA_BASE = 'https://www.fueleconomy.gov/ws/rest';

/* VINs exclude I, O and Q so they cannot be confused with 1 and 0. */
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

const TRANSLITERATION = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

const KEEP_UPPER = new Set(['BMW', 'GMC', 'RAM', 'MG', 'DS', 'BYD', 'KTM', 'MINI', 'VW']);

const titleCaseWord = (word = '') => {
  const clean = String(word);
  if (KEEP_UPPER.has(clean.toUpperCase())) return clean.toUpperCase();
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
};

const titleCase = (value = '') => String(value)
  .split(' ')
  .map((word) => word.split('-').map(titleCaseWord).join('-'))
  .join(' ');

export const normalizeVin = (value = '') => String(value || '')
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '');

export const isValidVin = (value = '') => VIN_RE.test(normalizeVin(value));

/* North American VIN check digit (position 9). This is advisory: valid VINs
 * from some markets and a few edge-case vehicles do not satisfy it. */
export const vinCheckDigit = (value = '') => {
  const vin = normalizeVin(value);
  if (vin.length !== 17) return null;
  let sum = 0;
  for (let i = 0; i < vin.length; i += 1) {
    const char = vin[i];
    const digit = /[0-9]/.test(char) ? Number(char) : TRANSLITERATION[char];
    if (digit === undefined) return null;
    sum += digit * WEIGHTS[i];
  }
  const remainder = sum % 11;
  const computed = remainder === 10 ? 'X' : String(remainder);
  return { actual: vin[8], computed, valid: vin[8] === computed };
};

const clean = (value) => {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (!text || text === '0' || /^not applicable$/i.test(text) || /^unknown$/i.test(text)) return '';
  return text;
};

const numberOrNull = (value) => {
  const text = clean(value);
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? num : null;
};

const jsonFetch = async (url, fetchImpl) => {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) throw new Error('Network lookup is not available in this environment.');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
  try {
    const response = await doFetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });
    if (!response.ok) throw new Error(`NHTSA returned HTTP ${response.status}.`);
    return await response.json();
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('NHTSA took too long to respond.');
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const collectAirbags = (raw) => {
  const entries = [
    ['Front', raw.AirBagLocFront],
    ['Side', raw.AirBagLocSide],
    ['Curtain', raw.AirBagLocCurtain],
    ['Knee', raw.AirBagLocKnee],
    ['Seat', raw.AirBagLocSeatCushion],
  ];
  return entries
    .map(([label, value]) => {
      const text = clean(value);
      return text ? `${label}: ${text}` : '';
    })
    .filter(Boolean);
};

/* Fetch a non-JSON document (the EPA API speaks XML) with the same timeout and
 * friendly error handling as jsonFetch. */
const textFetch = async (url, { accept = 'application/xml', fetchImpl = null, label = 'The service' } = {}) => {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) throw new Error('Network lookup is not available in this environment.');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
  try {
    const response = await doFetch(url, {
      headers: { Accept: accept },
      signal: controller?.signal,
    });
    if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}.`);
    return await response.text();
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`${label} took too long to respond.`);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const XML_ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decodeXml = (text = '') => String(text).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code) => {
  const key = String(code).toLowerCase();
  if (XML_ENTITY[key]) return XML_ENTITY[key];
  const num = key.startsWith('#x') ? parseInt(key.slice(2), 16) : key.startsWith('#') ? parseInt(key.slice(1), 10) : NaN;
  return Number.isFinite(num) ? String.fromCodePoint(num) : match;
});

const xmlTag = (xml = '', tag = '') => {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(String(xml));
  return match ? decodeXml(match[1].trim()) : '';
};

const positive = (value) => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
};

/* Turn a vPIC result into a compact, display-ready spec object. */
export const mapVpicResult = (raw, vin = '') => {
  if (!raw || typeof raw !== 'object') return null;
  const specs = {
    vin: clean(raw.VIN) || normalizeVin(vin),
    make: titleCase(clean(raw.Make)),
    model: clean(raw.Model),
    year: numberOrNull(raw.ModelYear),
    trim: clean(raw.Trim),
    series: clean(raw.Series),
    bodyClass: clean(raw.BodyClass),
    vehicleType: clean(raw.VehicleType),
    engineModel: clean(raw.EngineModel),
    engineCylinders: numberOrNull(raw.EngineCylinders),
    displacementL: numberOrNull(raw.DisplacementL),
    displacementCc: numberOrNull(raw.DisplacementCC),
    engineHp: numberOrNull(raw.EngineHP),
    engineKw: numberOrNull(raw.EngineKW),
    fuelType: clean(raw.FuelTypePrimary),
    fuelTypeSecondary: clean(raw.FuelTypeSecondary),
    transmissionStyle: clean(raw.TransmissionStyle),
    transmissionSpeeds: numberOrNull(raw.TransmissionSpeeds),
    driveType: clean(raw.DriveType),
    doors: numberOrNull(raw.Doors),
    plantCity: clean(raw.PlantCity),
    plantState: clean(raw.PlantState),
    plantCountry: clean(raw.PlantCountry),
    gvwr: clean(raw.GVWR),
    airbags: collectAirbags(raw),
    abs: clean(raw.ABS),
    esc: clean(raw.ESC),
    errorCode: clean(raw.ErrorCode),
    errorText: clean(raw.ErrorText),
    source: 'NHTSA vPIC',
    decodedAt: Date.now(),
  };
  if (!specs.make && !specs.model && !specs.year) return null;
  return specs;
};

/* Decode a VIN with NHTSA vPIC. Throws with a friendly message when the VIN is
 * incomplete, the network is unavailable, or NHTSA cannot identify the car. */
export const decodeVin = async (vin, { fetchImpl = null } = {}) => {
  const normalized = normalizeVin(vin);
  if (!isValidVin(normalized)) {
    throw new Error('Enter a complete 17-character VIN (letters I, O and Q are not used).');
  }
  const data = await jsonFetch(
    `${VPIC_BASE}/${encodeURIComponent(normalized)}?format=json`,
    fetchImpl,
  );
  const raw = data?.Results?.[0];
  const specs = mapVpicResult(raw, normalized);
  if (!specs) {
    throw new Error('NHTSA could not decode this VIN. Check the number and try again.');
  }
  return specs;
};

export const mapRecall = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const campaign = clean(raw.NHTSACampaignNumber);
  const summary = clean(raw.Summary);
  if (!campaign && !summary) return null;
  return {
    campaign,
    component: clean(raw.Component),
    summary,
    consequence: clean(raw.Consequence),
    remedy: clean(raw.Remedy),
    date: clean(raw.ReportReceivedDate),
    manufacturer: clean(raw.Manufacturer),
    parkIt: raw.parkIt === true || raw.parkIt === 'true',
    parkOutside: raw.parkOutSide === true || raw.parkOutSide === 'true',
  };
};

/* ------------------------------------------------------------------ */
/* US public data: EPA fuel economy, NHTSA complaints and NCAP ratings */
/* ------------------------------------------------------------------ */

/* EPA's menu returns one entry per engine/trim. Prefer the entry whose label
 * matches the decoded displacement; otherwise take the first listed. */
export const parseEpaOptions = (xml = '') => [...String(xml).matchAll(
  /<menuItem>\s*<text>([\s\S]*?)<\/text>\s*<value>(\d+)<\/value>\s*<\/menuItem>/gi,
)].map((match) => ({ text: decodeXml(match[1].trim()), value: match[2] }));

export const pickEpaOption = (options = [], { displacementL = null } = {}) => {
  if (!Array.isArray(options) || !options.length) return null;
  const litres = Number(displacementL);
  if (Number.isFinite(litres) && litres > 0) {
    const wanted = `${litres.toFixed(1)} l`;
    const match = options.find((option) => String(option.text || '').toLowerCase().includes(wanted));
    if (match) return match;
  }
  return options[0];
};

export const mapEpaVehicle = (xml = '', { description = '' } = {}) => {
  const value = (tag) => xmlTag(xml, tag);
  const entry = {
    id: positive(value('id')),
    year: positive(value('year')),
    make: clean(value('make')),
    model: clean(value('model')),
    description: clean(description) || [value('year'), value('make'), value('model')].filter(Boolean).join(' '),
    fuelType: clean(value('fuelType1')) || clean(value('fuelType')),
    city: positive(value('city08')),
    highway: positive(value('highway08')),
    combined: positive(value('comb08')),
    annualFuelCost: positive(value('fuelCost08')),
    co2PerMile: positive(value('co2TailpipeGpm')),
    rangeMiles: positive(value('range')),
    drive: clean(value('drive')),
    transmission: clean(value('trany')),
    engine: [value('displ') ? `${value('displ')} L` : '', value('cylinders') ? `${value('cylinders')}-cyl` : ''].filter(Boolean).join(' · '),
    vehicleClass: clean(value('VClass')),
    source: 'FuelEconomy.gov',
    fetchedAt: Date.now(),
  };
  return entry.combined ? entry : null;
};

/* Official EPA fuel-economy rating for a US-market make/model/year. */
export const fetchFuelEconomy = async ({ make, model, year, displacementL = null, fetchImpl = null } = {}) => {
  const makeText = String(make || '').trim();
  const modelText = String(model || '').trim();
  const yearText = String(year || '').trim();
  if (!makeText || !modelText || !yearText) {
    throw new Error('Make, model and year are needed for the EPA lookup.');
  }

  const params = new URLSearchParams({ year: yearText, make: makeText, model: modelText });
  const menuXml = await textFetch(`${EPA_BASE}/vehicle/menu/options?${params.toString()}`, {
    fetchImpl,
    label: 'FuelEconomy.gov',
  });
  const option = pickEpaOption(parseEpaOptions(menuXml), { displacementL });
  if (!option) throw new Error('FuelEconomy.gov has no rating for this vehicle.');

  const vehicleXml = await textFetch(`${EPA_BASE}/vehicle/${encodeURIComponent(option.value)}`, {
    fetchImpl,
    label: 'FuelEconomy.gov',
  });
  const epa = mapEpaVehicle(vehicleXml, { description: option.text });
  if (!epa) throw new Error('FuelEconomy.gov returned an incomplete record.');
  return epa;
};

const complaintDateKey = (value) => {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value || '').trim());
  if (!match) return 0;
  return Number(match[3]) * 10000 + Number(match[1]) * 100 + Number(match[2]);
};

/* Condense the NHTSA complaint list into counts plus a few recent reports. */
export const summarizeComplaints = (payload = {}) => {
  const results = Array.isArray(payload?.results) ? payload.results.filter((item) => item && typeof item === 'object') : [];
  const count = Number(payload?.count);
  const components = new Map();
  let crash = 0;
  let fire = 0;
  let injuries = 0;
  let deaths = 0;

  results.forEach((item) => {
    const component = clean(item.components).toUpperCase() || 'UNKNOWN';
    components.set(component, (components.get(component) || 0) + 1);
    if (item.crash === true || item.crash === 'true') crash += 1;
    if (item.fire === true || item.fire === 'true') fire += 1;
    injuries += Number(item.numberOfInjuries) || 0;
    deaths += Number(item.numberOfDeaths) || 0;
  });

  const topComponents = [...components.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, total]) => ({ name, count: total }));

  const recent = results
    .slice()
    .sort((a, b) => complaintDateKey(b.dateComplaintFiled) - complaintDateKey(a.dateComplaintFiled))
    .slice(0, 4)
    .map((item) => ({
      date: clean(item.dateComplaintFiled),
      component: clean(item.components),
      summary: clean(item.summary).slice(0, 220),
    }));

  return {
    count: Number.isFinite(count) && count >= 0 ? count : results.length,
    crash,
    fire,
    injuries,
    deaths,
    topComponents,
    recent,
    source: 'NHTSA complaints',
    fetchedAt: Date.now(),
  };
};

/* Owner complaints filed with NHTSA for a make/model/year. */
export const fetchComplaints = async ({ make, model, year, fetchImpl = null } = {}) => {
  const makeText = String(make || '').trim();
  const modelText = String(model || '').trim();
  const yearText = String(year || '').trim();
  if (!makeText || !modelText || !yearText) {
    throw new Error('Make, model and year are needed for the complaint lookup.');
  }
  const params = new URLSearchParams({ make: makeText, model: modelText, modelYear: yearText });
  const data = await jsonFetch(`${COMPLAINTS_BASE}?${params.toString()}`, fetchImpl);
  return summarizeComplaints(data);
};

/* NCAP lists one entry per body/drive combination; match the decoded drive
 * type when possible so the rating describes the same car. */
export const pickSafetyVehicle = (results = [], { driveType = '' } = {}) => {
  if (!Array.isArray(results) || !results.length) return null;
  const drive = String(driveType || '').toLowerCase();
  const wanted = /awd|4wd|all[- ]wheel/.test(drive) ? /awd|4wd|all[- ]wheel/
    : /rwd|rear/.test(drive) ? /\brwd\b|rear/
      : /fwd|front/.test(drive) ? /\bfwd\b|front/ : null;
  if (wanted) {
    const match = results.find((item) => wanted.test(String(item?.VehicleDescription || '').toLowerCase()));
    if (match) return match;
  }
  return results[0];
};

const starRating = (value) => {
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 && num <= 5 ? Math.round(num) : null;
};

export const mapSafetyRating = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const rating = {
    vehicleId: positive(raw.VehicleId),
    description: clean(raw.VehicleDescription),
    overall: starRating(raw.OverallRating),
    front: starRating(raw.OverallFrontCrashRating),
    side: starRating(raw.OverallSideCrashRating),
    rollover: starRating(raw.RolloverRating),
    rolloverRisk: Number.isFinite(Number(raw.RolloverPossibility)) ? Number(raw.RolloverPossibility) : null,
    esc: clean(raw.NHTSAElectronicStabilityControl),
    forwardCollision: clean(raw.NHTSAForwardCollisionWarning),
    laneDeparture: clean(raw.NHTSALaneDepartureWarning),
    source: 'NHTSA NCAP',
    fetchedAt: Date.now(),
  };
  return rating.overall || rating.front || rating.side || rating.rollover ? rating : null;
};

/* Official NHTSA crash-test (NCAP) rating for a make/model/year. */
export const fetchSafetyRating = async ({ make, model, year, driveType = '', fetchImpl = null } = {}) => {
  const makeText = String(make || '').trim();
  const modelText = String(model || '').trim();
  const yearText = String(year || '').trim();
  if (!makeText || !modelText || !yearText) {
    throw new Error('Make, model and year are needed for the safety rating lookup.');
  }

  const list = await jsonFetch(
    `${SAFETY_BASE}/modelyear/${encodeURIComponent(yearText)}/make/${encodeURIComponent(makeText)}/model/${encodeURIComponent(modelText)}`,
    fetchImpl,
  );
  const results = Array.isArray(list?.Results) ? list.Results : [];
  const picked = pickSafetyVehicle(results, { driveType });
  if (!picked?.VehicleId) throw new Error('NHTSA has no crash-test rating for this vehicle.');

  const detail = await jsonFetch(`${SAFETY_BASE}/VehicleId/${encodeURIComponent(picked.VehicleId)}`, fetchImpl);
  const raw = Array.isArray(detail?.Results) ? detail.Results[0] : null;
  const rating = mapSafetyRating(raw);
  if (!rating) throw new Error('NHTSA returned an incomplete crash-test record.');
  return rating;
};

/* Fetch all three US datasets for a vehicle profile. Each lookup is
 * independent so one missing record does not hide the others. */
export const fetchUsVehicleData = async (vehicle = {}, { fetchImpl = null } = {}) => {
  const specs = vehicle?.vinSpecs && typeof vehicle.vinSpecs === 'object' ? vehicle.vinSpecs : {};
  const make = specs.make || vehicle.make;
  const model = specs.model || vehicle.model;
  const year = specs.year || vehicle.year;
  const displacementL = positive(specs.displacementL);
  const driveType = specs.driveType || '';

  const outcome = {
    epa: null,
    complaints: null,
    safety: null,
    errors: {},
  };

  const settle = async (key, task) => {
    try {
      outcome[key] = await task();
    } catch (err) {
      outcome.errors[key] = String(err?.message || err);
    }
  };

  await Promise.all([
    settle('epa', () => fetchFuelEconomy({ make, model, year, displacementL, fetchImpl })),
    settle('complaints', () => fetchComplaints({ make, model, year, fetchImpl })),
    settle('safety', () => fetchSafetyRating({ make, model, year, driveType, fetchImpl })),
  ]);

  return outcome;
};

export const recallModelCandidates = (model = '') => {
  const original = String(model || '').replace(/\s+/g, ' ').trim();
  if (!original) return [];
  const candidates = [original];
  let current = original.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (current !== original) candidates.push(current);
  for (let i = 0; i < 4; i += 1) {
    const next = current
      .replace(/\s+\d+(?:\.\d+)?\s*(?:L|T|TSI|TDI|V6|V8|I4|I6|EcoBoost|Hybrid)?$/i, '')
      .replace(/\s+(?:TSI|TDI|EcoBoost|Hybrid)$/i, '')
      .trim();
    if (!next || next === current) break;
    candidates.push(next);
    current = next;
  }
  return [...new Set(candidates.filter(Boolean))];
};

/* Fetch safety recalls for a make/model/year. Returns an empty array when
 * NHTSA has no campaigns for the vehicle. */
export const fetchRecalls = async ({ make, model, year, fetchImpl = null } = {}) => {
  const makeText = String(make || '').trim();
  const yearText = String(year || '').trim();
  const models = recallModelCandidates(model);
  if (!makeText || !models.length || !yearText) {
    throw new Error('Make, model and year are needed for a recall check.');
  }

  for (const candidate of models) {
    const params = new URLSearchParams({
      make: makeText,
      model: candidate,
      modelYear: yearText,
    });
    const data = await jsonFetch(`${RECALL_BASE}?${params.toString()}`, fetchImpl);
    const results = Array.isArray(data?.results) ? data.results : Array.isArray(data?.Results) ? data.Results : [];
    if (results.length) {
      return results.map(mapRecall).filter(Boolean);
    }
  }
  return [];
};
