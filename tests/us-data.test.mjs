import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const {
  parseEpaOptions, pickEpaOption, mapEpaVehicle,
  summarizeComplaints, pickSafetyVehicle, mapSafetyRating,
} = await import('../js/data/vin.js');
const { normalizeState } = await import('../js/core/store.js');

// --- EPA menu and detail parsing ----------------------------------------
const menuXml = `<?xml version="1.0" encoding="UTF-8"?><menuItems>
  <menuItem><text>Auto (S8), 6 cyl, 3.5 L</text><value>42011</value></menuItem>
  <menuItem><text>Auto (S8), 4 cyl, 2.5 L</text><value>42015</value></menuItem>
</menuItems>`;

const options = parseEpaOptions(menuXml);
assert.deepEqual(options.map((o) => o.value), ['42011', '42015']);
assert.equal(pickEpaOption(options, { displacementL: 2.5 }).value, '42015');
assert.equal(pickEpaOption(options, { displacementL: 9 }).value, '42011');
assert.equal(pickEpaOption([], {}), null);

const vehicleXml = `<?xml version="1.0" encoding="UTF-8"?><vehicle>
  <id>42015</id><year>2020</year><make>Toyota</make><model>Camry</model>
  <city08>29</city08><highway08>41</highway08><comb08>34</comb08>
  <fuelCost08>1550</fuelCost08><co2TailpipeGpm>264.0</co2TailpipeGpm>
  <fuelType1>Regular Gasoline</fuelType1><displ>2.5</displ><cylinders>4</cylinders>
  <drive>Front-Wheel Drive</drive><trany>Automatic (S8)</trany><VClass>Midsize Cars</VClass>
</vehicle>`;

const epa = mapEpaVehicle(vehicleXml, { description: 'Auto, 4 cyl, 2.5 L' });
assert.equal(epa.id, 42015);
assert.equal(epa.combined, 34);
assert.equal(epa.city, 29);
assert.equal(epa.highway, 41);
assert.equal(epa.annualFuelCost, 1550);
assert.equal(epa.co2PerMile, 264);
assert.equal(epa.fuelType, 'Regular Gasoline');
assert.equal(epa.drive, 'Front-Wheel Drive');
assert.equal(epa.description, 'Auto, 4 cyl, 2.5 L');
assert.equal(mapEpaVehicle('<vehicle><comb08>0</comb08></vehicle>'), null);

// --- NHTSA complaints ----------------------------------------------------
const payload = {
  count: 3,
  results: [
    { components: 'AIR BAGS', crash: false, fire: false, numberOfInjuries: 0, numberOfDeaths: 0, dateComplaintFiled: '03/04/2024', summary: 'Old report' },
    { components: 'AIR BAGS', crash: true, fire: false, numberOfInjuries: 2, numberOfDeaths: 0, dateComplaintFiled: '12/07/2026', summary: 'Newest report' },
    { components: 'FUEL SYSTEM', crash: false, fire: true, numberOfInjuries: 0, numberOfDeaths: 1, dateComplaintFiled: '11/01/2025', summary: 'Middle report' },
  ],
};

const complaints = summarizeComplaints(payload);
assert.equal(complaints.count, 3);
assert.equal(complaints.crash, 1);
assert.equal(complaints.fire, 1);
assert.equal(complaints.injuries, 2);
assert.equal(complaints.deaths, 1);
assert.deepEqual(complaints.topComponents[0], { name: 'AIR BAGS', count: 2 });
assert.equal(complaints.recent[0].date, '12/07/2026');
assert.equal(complaints.recent[2].date, '03/04/2024');

const empty = summarizeComplaints({ count: 0, results: [] });
assert.equal(empty.count, 0);
assert.deepEqual(empty.topComponents, []);

// --- NCAP selection and mapping -----------------------------------------
const ncapList = [
  { VehicleDescription: '2020 Toyota CAMRY 4 DR AWD', VehicleId: 14855 },
  { VehicleDescription: '2020 Toyota CAMRY 4 DR FWD', VehicleId: 14720 },
];
assert.equal(pickSafetyVehicle(ncapList, { driveType: 'Front-Wheel Drive' }).VehicleId, 14720);
assert.equal(pickSafetyVehicle(ncapList, { driveType: 'All-Wheel Drive' }).VehicleId, 14855);
assert.equal(pickSafetyVehicle(ncapList, { driveType: '' }).VehicleId, 14855);
assert.equal(pickSafetyVehicle([], {}), null);

const safety = mapSafetyRating({
  VehicleId: '14720',
  VehicleDescription: '2020 Toyota CAMRY 4 DR FWD',
  OverallRating: '5',
  OverallFrontCrashRating: '5',
  OverallSideCrashRating: '4',
  RolloverRating: '5',
  RolloverPossibility: 0.099,
  NHTSAElectronicStabilityControl: 'Standard',
  NHTSAForwardCollisionWarning: 'Standard',
  NHTSALaneDepartureWarning: 'Standard',
});
assert.equal(safety.overall, 5);
assert.equal(safety.side, 4);
assert.equal(safety.rolloverRisk, 0.099);
assert.equal(safety.esc, 'Standard');
assert.equal(mapSafetyRating({ OverallRating: 'Not Rated' }), null);
assert.equal(mapSafetyRating({ OverallRating: '9' }), null);

// --- Imported vehicle data is normalised --------------------------------
const state = normalizeState({
  vehicles: [{
    id: 'v1', make: 'Toyota', model: 'Camry', year: 2020,
    epa: { combined: '34', city: '<b>', annualFuelCost: 1e12, description: '<script>alert(1)</script>', combined2: 1 },
    complaints: {
      count: -5,
      crash: 'nope',
      topComponents: [{ name: '<img>', count: 2 }, null, { name: 'FUEL', count: -3 }],
      recent: [{ summary: 'x'.repeat(400) }],
    },
    safety: { overall: 9, front: '5', description: '<svg>', vehicleId: '14720' },
  }],
});

const vehicle = state.vehicles[0];
assert.equal(vehicle.epa.combined, 34);
assert.equal(vehicle.epa.city, null);
assert.equal(vehicle.epa.annualFuelCost, 1e6);
assert.equal(vehicle.epa.description.startsWith('<script>'), true);
assert.equal(vehicle.epa.description.length <= 90, true);
assert.equal(vehicle.complaints.count, 0);
assert.equal(vehicle.complaints.crash, 0);
assert.equal(vehicle.complaints.topComponents.length, 2);
assert.equal(vehicle.complaints.topComponents[1].count, 0);
assert.equal(vehicle.complaints.recent[0].summary.length <= 220, true);
assert.equal(vehicle.safety.overall, null);
assert.equal(vehicle.safety.front, 5);
assert.equal(vehicle.safety.vehicleId, 14720);

// A record with no usable EPA combined figure is dropped entirely.
assert.equal(normalizeState({ vehicles: [{ epa: { city: 10 } }] }).vehicles[0].epa, null);

console.log('All US data assertions passed.');
