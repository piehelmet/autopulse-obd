import assert from 'node:assert/strict';

// The app expects browser storage; give the store a minimal in-memory stub so
// importing connection.js does not log an environment warning.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const { parseDtcText, decodeReadiness } = await import('../js/obd/connection.js');

const codes = (list) => list.map((d) => d.code);

// One stored code with trailing CAN padding.
assert.deepEqual(codes(parseDtcText('43 01 33 00 00 00 00', '03')), ['P0133']);

// Two ECUs on separate lines: both are parsed, neither splices into the other.
const multi = parseDtcText('43 01 33 00 00 00 00\n43 03 02 00 00 00 00', '03');
assert.deepEqual(codes(multi), ['P0133', 'P0302']);
assert.deepEqual(multi.map((d) => d.ecu), ['ECU 1', 'ECU 2']);

// DTC count byte used by the older non-CAN protocols.
assert.deepEqual(codes(parseDtcText('43 02 01 33 03 02', '03')), ['P0133', 'P0302']);

// A real code ending in 00 (P0100) must survive padding removal.
assert.deepEqual(codes(parseDtcText('43 01 00 00 00', '03')), ['P0100']);

// Pending and permanent services.
const pending = parseDtcText('47 01 71', '07');
assert.equal(pending.length, 1);
assert.equal(pending[0].code, 'P0171');
assert.equal(pending[0].status, 'pending');
const permanent = parseDtcText('4A 01 42', '0a');
assert.equal(permanent.length, 1);
assert.equal(permanent[0].code, 'P0142');
assert.equal(permanent[0].status, 'permanent');

// No data / adapter errors.
assert.deepEqual(parseDtcText('NO DATA', '03'), []);
assert.deepEqual(parseDtcText('43 00 00 00 00 00 00', '03'), []);

// Adapter chatter must not be parsed as hex payload.
assert.deepEqual(codes(parseDtcText('SEARCHING...\n43 01 33 00 00 00 00', '03')), ['P0133']);
assert.deepEqual(codes(parseDtcText('CAN ERROR\n43 03 02', '03')), ['P0302']);

// Long CAF1 reply split over 0:/1: lines is one response, not two.
const long = parseDtcText('0: 43 05 01 33 03 02\n1: 01 71 02 00 04 20', '03');
assert.deepEqual(codes(long), ['P0133', 'P0302', 'P0171', 'P0200', 'P0420']);

// The 0: index restarting means a different ECU answered.
const twoEcus = parseDtcText('0: 43 01 33 00 00 00 00\n0: 43 03 02 00 00 00 00', '03');
assert.deepEqual(codes(twoEcus), ['P0133', 'P0302']);
assert.deepEqual(twoEcus.map((d) => d.ecu), ['ECU 1', 'ECU 2']);

// CAF0-style ISO-TP first + consecutive frames (no 0:/1: prefixes).
const iso = parseDtcText('10 08 43 03 01 33 03 02\n21 01 71 00 00 00 00', '03');
assert.deepEqual(codes(iso), ['P0133', 'P0302', 'P0171']);

// Service mode is case-insensitive.
const permanentUpper = parseDtcText('4A 01 42', '0A');
assert.equal(permanentUpper[0].code, 'P0142');
assert.equal(permanentUpper[0].status, 'permanent');

// Spark ignition PID 01.
const spark = decodeReadiness([0x82, 0x77, 0xa5, 0x00]);
assert.equal(spark.mil, true);
assert.equal(spark.dtcCount, 2);
assert.equal(spark.ignition, 'spark');
assert.deepEqual(spark.monitors.map((m) => m.key), [
  'misfire', 'fuelSystem', 'components', 'catalyst', 'evap', 'o2Sensor', 'egr',
]);
assert.equal(spark.monitors.find((m) => m.key === 'misfire').complete, false);
assert.equal(spark.monitors.find((m) => m.key === 'catalyst').complete, true);
assert.equal(spark.monitors.find((m) => m.key === 'evap').complete, true);

// Compression ignition PID 01 (B3 = 1).
const diesel = decodeReadiness([0x00, 0x7f, 0x03, 0x01]);
assert.equal(diesel.ignition, 'compression');
assert.deepEqual(diesel.monitors.map((m) => m.key), [
  'misfire', 'fuelSystem', 'components', 'nmhcCatalyst', 'noxScr',
]);
assert.equal(diesel.monitors.find((m) => m.key === 'nmhcCatalyst').complete, false);
assert.equal(diesel.monitors.find((m) => m.key === 'noxScr').complete, true);

// B3 alone flips the engine type.
assert.equal(decodeReadiness([0, 0x07, 0, 0]).ignition, 'spark');
assert.equal(decodeReadiness([0, 0x0f, 0, 0]).ignition, 'compression');

// Bad input is handled.
assert.equal(decodeReadiness([0x00, 0x07, 0x00]), null);
assert.equal(decodeReadiness(null), null);

console.log('All OBD decoding assertions passed.');
