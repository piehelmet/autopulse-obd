import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const { Elm327, ObdConnection } = await import('../js/obd/connection.js');
const { PIDS_BY_KEY } = await import('../js/data/pids.js');
const { MockElm327Transport } = await import('./mock-elm327.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Handshake -----------------------------------------------------------
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init('auto', { probeTimeout: 7000 });

  assert.equal(elm.firmware, 'ELM327 v1.5');
  assert.equal(elm.adapter, 'ELM327 v1.5');
  assert.match(elm.protocol, /ISO 15765-4/);
  for (const command of ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0', 'ATI', 'ATDP', '0100']) {
    assert.ok(transport.commands.includes(command), `init did not send ${command}`);
  }
}

// --- PID decoding --------------------------------------------------------
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();

  assert.equal(await elm.readPid(PIDS_BY_KEY.rpm), 1726);
  assert.equal(await elm.readPid(PIDS_BY_KEY.speed), 50);
  assert.equal(await elm.readPid(PIDS_BY_KEY.coolant), 83);

  const readiness = await elm.readReadiness();
  assert.equal(readiness.mil, true);
  assert.equal(readiness.dtcCount, 2);
  assert.equal(readiness.ignition, 'spark');
  assert.equal(readiness.monitors.find((m) => m.key === 'evap').complete, true);
}

// --- Request serialization ----------------------------------------------
// Two requests are sent at once, but the adapter is slow for the first one.
// With the Elm327 command lock the second write cannot overtake it, so each
// caller receives its own reply rather than the other PID's data.
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();
  transport.setDelay('010C', 30);

  const [rpm, speed] = await Promise.all([
    elm.readPid(PIDS_BY_KEY.rpm),
    elm.readPid(PIDS_BY_KEY.speed),
  ]);
  assert.equal(rpm, 1726);
  assert.equal(speed, 50);

  const pidCommands = transport.commands.filter((c) => c === '010C' || c === '010D');
  assert.deepEqual(pidCommands, ['010C', '010D']);
}

// --- Stale reply handling ------------------------------------------------
// A timed-out command can leave a reply queued. The next request must discard
// it instead of returning the previous answer.
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();
  transport.pending.push('41 0D FF');

  assert.equal(await elm.command('010C'), '41 0C 1A F8');
  assert.ok(transport.cleared >= 1);

  await assert.rejects(() => elm.command('0199', 20), /timeout|timed out/i);
  assert.equal(await elm.command('010D'), '41 0D 32');
}

// --- DTC and freeze-frame paths -----------------------------------------
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();

  const stored = await elm.readDtcs('03');
  assert.deepEqual(stored.map((d) => d.code), ['P0133', 'P0302', 'P0171', 'P0200', 'P0420']);

  const pending = await elm.readDtcs('07');
  assert.deepEqual(pending.map((d) => [d.code, d.status]), [['P0171', 'pending']]);

  const permanent = await elm.readDtcs('0a');
  assert.deepEqual(permanent.map((d) => [d.code, d.status]), [['P0142', 'permanent']]);

  const freeze = await elm.readFreezeFrame();
  assert.equal(freeze.rpm, 1726);
  assert.equal(freeze.speed, 50);
  assert.equal(freeze.coolant, 83);
}

// --- Polling and scan through ObdConnection ------------------------------
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();

  const conn = new ObdConnection();
  conn.mode = 'serial';
  conn.status = 'connected';
  conn.elm = elm;
  conn.transport = transport;
  conn.pollKeys = ['rpm', 'speed', 'coolant'];
  conn.cursor = 0;

  await conn.tick();
  assert.equal(conn.values.rpm, 1726);
  assert.equal(conn.values.speed, 50);
  assert.equal(conn.values.coolant, 83);
  assert.ok(conn.lastUpdate > 0);

  const scan = await conn.scanDtcs();
  assert.equal(scan.dtcs.length, 7);
  assert.equal(scan.readiness.ignition, 'spark');
  assert.equal(scan.freezeFrame.rpm, 1726);

  await conn.clearDtcs();
  assert.deepEqual(conn.lastDtcs, []);
  assert.ok(transport.commands.includes('04'));

  clearTimeout(conn.pollTimer);
  conn.status = 'disconnected';
}

// --- Wrong PID in a reply is rejected ------------------------------------
{
  const transport = new MockElm327Transport({ '010D': '41 0C 1A F8' });
  const elm = new Elm327(transport);
  await elm.init();
  await assert.rejects(() => elm.readPid(PIDS_BY_KEY.speed), /Unexpected PID/);
}

// --- A silent adapter is an error, not a hang ----------------------------
{
  const transport = new MockElm327Transport({ ATZ: null });
  const elm = new Elm327(transport);
  await assert.rejects(() => elm.init('auto', { probeTimeout: 2500 }), /did not respond/);
}

// --- A scan never interleaves with live polling --------------------------
// A slow polling request is in flight when a DTC scan starts. The scan must
// wait for it, then run its own commands contiguously. Otherwise a poll reply
// could be read as the answer to "03" (or vice versa) on a half-duplex link.
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();

  const conn = new ObdConnection();
  conn.mode = 'serial';
  conn.status = 'connected';
  conn.elm = elm;
  conn.transport = transport;
  conn.pollKeys = ['rpm'];
  conn.pollRate = 10000;

  const afterInit = transport.commands.length;
  transport.setDelay('010C', 40);

  const tick = conn.tick();
  const scan = conn.scanDtcs();
  await Promise.all([tick, scan]);

  const commands = transport.commands.slice(afterInit);
  assert.equal(commands[0], '010C');
  const scanStart = commands.indexOf('03');
  assert.ok(scanStart > 0, 'scan did not run');
  assert.deepEqual(commands.slice(scanStart).filter((c) => /^01/.test(c) && c !== '0101'), []);
  assert.deepEqual(commands.slice(scanStart, scanStart + 3).map((c) => c.toUpperCase()), ['03', '07', '0A']);

  assert.equal(conn.paused, false);
  assert.equal(conn.busy, false);
  clearTimeout(conn.pollTimer);
  conn.status = 'disconnected';
}

// --- Disconnect stops polling and clears adapter state -------------------
{
  const transport = new MockElm327Transport();
  const elm = new Elm327(transport);
  await elm.init();

  const conn = new ObdConnection();
  conn.mode = 'serial';
  conn.status = 'connected';
  conn.elm = elm;
  conn.transport = transport;
  conn.pollKeys = ['rpm'];
  conn.scheduleTick();

  await conn.disconnect({ user: true });
  assert.equal(conn.status, 'disconnected');
  assert.equal(conn.elm, null);
  assert.equal(conn.transport, null);
  assert.equal(transport.connected, false);
}

// --- Concurrent connect attempts are serialized --------------------------
// Boot-time auto-reconnect can overlap a user tap on Connect. The second
// attempt must wait, tear down cleanly, and leave one working connection.
{
  const conn = new ObdConnection();
  await Promise.all([conn.connectDemo({}), conn.connectDemo({})]);
  assert.equal(conn.status, 'connected');
  assert.equal(conn.mode, 'demo');
  assert.ok(conn.sim, 'demo simulator should be running');
  clearTimeout(conn.pollTimer);
  await conn.disconnect({ user: true });
  assert.equal(conn.status, 'disconnected');
}

await sleep(1);
console.log('All ELM327 integration assertions passed.');
