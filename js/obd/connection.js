/* AutoPulse OBD2 — connection manager: demo simulator or real ELM327 adapter */

import { DemoVehicle } from './simulator.js';
import { SerialTransport, BleTransport } from './transport.js';
import { PIDS, PIDS_BY_KEY, CORE_KEYS } from '../data/pids.js';
import { parseHex, sleep, clamp } from '../core/utils.js';
import { demoBytesFor } from '../data/custom.js';
import { resolveModulePreset, scanElmModules, reassembleFrames } from './enhanced.js';

const cleanResponse = (raw = '') =>
  String(raw)
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');

/* Adapter chatter lines. Letters in words such as SEARCHING are valid hex
 * digits, so feeding a status line to parseHex() would fabricate payload
 * bytes — and may hide the real answer that follows it. */
const ADAPTER_STATUS_LINE = /^(NO DATA|UNABLE|STOPPED|ERROR|SEARCHING|BUS INIT|CAN ERROR|BUFFER FULL|WAITING|\?)/i;

const isStatusLine = (line) => ADAPTER_STATUS_LINE.test(String(line).trim());

const payloadText = (text) =>
  cleanResponse(text)
    .split('\n')
    .filter((line) => line && !isStatusLine(line))
    .join('\n');

/* ELM327 protocol numbers used by ATSP. The settings screen stores the
 * human-readable label, so map it back to the adapter command. */
const PROTOCOL_CODES = {
  'ISO 15765-4 CAN (11-bit, 500 kbps)': '6',
  'ISO 15765-4 CAN (29-bit, 500 kbps)': '7',
  'ISO 9141-2': '3',
  'ISO 14230-4 KWP (5 baud)': '4',
  'ISO 14230-4 KWP (fast)': '5',
  'SAE J1850 PWM': '1',
  'SAE J1850 VPW': '2',
};
const protocolCommand = (pref) => `ATSP${PROTOCOL_CODES[pref] || '0'}`;

/* SAE J1979 Mode 03/07/0A response decoding.
 *
 * A real adapter can answer with one line per ECU, with several ISO-TP frames
 * for a long list, or with both. Blindly concatenating every hex byte from
 * every line splices the tail of one ECU's reply onto the next and invents DTCs
 * that do not exist. Group the lines into individual responses first, then
 * reassemble each group's ISO-TP frames. This keeps per-ECU replies separate
 * while still decoding a multi-frame code list. */
const DTC_SYSTEMS = ['P', 'C', 'B', 'U'];
const DTC_STATUS = { '03': 'stored', '07': 'pending', '0a': 'permanent' };
const DTC_PREFIX = { '03': 0x43, '07': 0x47, '0a': 0x4a };

const dtcFromPair = (b1, b2) => {
  const system = DTC_SYSTEMS[(b1 >> 6) & 0x03] || 'P';
  const number = ((b1 & 0x3f) << 8) | b2;
  return `${system}${number.toString(16).toUpperCase().padStart(4, '0')}`;
};

const hexToBytes = (hex) => {
  const out = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
};

const lineBytes = (text) => {
  const hex = String(text).replace(/[^0-9A-Fa-f]/g, '');
  if (hex.length < 2 || hex.length % 2 !== 0) return [];
  return hexToBytes(hex);
};

/* Split adapter output into per-response frame groups.
 *   - The 0:/1: prefixes ELM327 uses for long formatted replies restart at 0
 *     for each ECU, so a non-increasing index starts a new response.
 *   - Plain lines are complete replies unless they carry ISO-TP PCI bytes,
 *     in which case consecutive (0x2x) frames continue the previous one. */
const groupDtcFrames = (lines) => {
  const groups = [];
  let current = null;
  let prefixed = false;
  let lastIndex = -1;

  for (const line of lines) {
    const match = line.match(/^([0-9A-F]):(.*)$/i);
    const bytes = lineBytes(match ? match[2] : line);
    if (!bytes.length) continue;

    if (match) {
      const index = parseInt(match[1], 16);
      if (!current || !prefixed || index <= lastIndex) {
        current = [];
        groups.push(current);
        prefixed = true;
      }
      current.push({ bytes });
      lastIndex = index;
      continue;
    }

    const type = bytes[0] >> 4;
    if (!current || prefixed || type !== 0x2) {
      current = [];
      groups.push(current);
      prefixed = false;
    }
    current.push({ bytes });
  }

  return groups;
};

const parseDtcPayload = (data, status) => {
  const out = [];
  if (!data?.length) return out;
  // Some protocols prefix the list with a DTC count byte; CAN/ISO-TP length
  // already delimits it, so only strip the byte when it matches the pair count.
  if (data.length % 2 === 1 && data[0] === (data.length - 1) / 2) data = data.slice(1);
  for (let i = 0; i + 1 < data.length; i += 2) {
    const b1 = data[i];
    const b2 = data[i + 1];
    if (b1 === 0 && b2 === 0) break;
    out.push({ code: dtcFromPair(b1, b2), status });
  }
  return out;
};

export const parseDtcText = (text, mode) => {
  const key = String(mode || '03').toLowerCase();
  const prefix = DTC_PREFIX[key] ?? 0x43;
  const status = DTC_STATUS[key] || 'stored';
  const lines = payloadText(text).split('\n').filter(Boolean);
  const responses = [];

  for (const frames of groupDtcFrames(lines)) {
    const data = reassembleFrames(frames);
    const idx = data.indexOf(prefix);
    if (idx < 0) continue;
    responses.push(data.slice(idx + 1));
  }

  // Adapters that answer with a raw NRC or a non-J1979 service byte leave
  // nothing to decode; report no codes instead of manufacturing one.
  if (!responses.length) return [];

  const multi = responses.length > 1;
  return responses.flatMap((data, index) => {
    let payload = data;
    // Trim trailing 00 00 padding, but keep a real DTC such as P0100 (01 00).
    while (payload.length >= 2 && payload[payload.length - 1] === 0 && payload[payload.length - 2] === 0) {
      payload = payload.slice(0, -2);
    }
    return parseDtcPayload(payload, status).map((dtc) => ({
      ...dtc,
      ecu: multi ? `ECU ${index + 1}` : 'ECM',
      freezeFrame: false,
    }));
  });
};

/* Readiness / monitor status for SAE J1979 PID 01.
 *   A7 = MIL, A6-A0 = confirmed DTC count
 *   B2-B0 = common test availability, B3 = engine type, B6-B4 = completeness
 *   C = engine-type-specific availability, D = engine-type-specific completeness
 * Availability bits are 1 = supported; completeness bits are 0 = complete. */
const READINESS_COMMON = [
  { key: 'misfire', name: 'Misfire monitor', type: 'continuous', availByte: 'b', avail: 0x01, completeByte: 'b', complete: 0x10 },
  { key: 'fuelSystem', name: 'Fuel system monitor', type: 'continuous', availByte: 'b', avail: 0x02, completeByte: 'b', complete: 0x20 },
  { key: 'components', name: 'Comprehensive components', type: 'continuous', availByte: 'b', avail: 0x04, completeByte: 'b', complete: 0x40 },
];

/* Bytes C and D are engine-type specific. Availability in C, completeness in D. */
const READINESS_SPARK = [
  { key: 'catalyst', name: 'Catalyst monitor', type: 'non-continuous', availByte: 'c', avail: 0x01, completeByte: 'd', complete: 0x01 },
  { key: 'heatedCatalyst', name: 'Heated catalyst monitor', type: 'non-continuous', availByte: 'c', avail: 0x02, completeByte: 'd', complete: 0x02 },
  { key: 'evap', name: 'EVAP system monitor', type: 'non-continuous', availByte: 'c', avail: 0x04, completeByte: 'd', complete: 0x04 },
  { key: 'secondaryAir', name: 'Secondary air system monitor', type: 'non-continuous', availByte: 'c', avail: 0x08, completeByte: 'd', complete: 0x08 },
  { key: 'gpf', name: 'Gasoline particulate filter monitor', type: 'non-continuous', availByte: 'c', avail: 0x10, completeByte: 'd', complete: 0x10 },
  { key: 'o2Sensor', name: 'O2 sensor monitor', type: 'non-continuous', availByte: 'c', avail: 0x20, completeByte: 'd', complete: 0x20 },
  { key: 'o2Heater', name: 'O2 sensor heater monitor', type: 'non-continuous', availByte: 'c', avail: 0x40, completeByte: 'd', complete: 0x40 },
  { key: 'egr', name: 'EGR / VVT system monitor', type: 'non-continuous', availByte: 'c', avail: 0x80, completeByte: 'd', complete: 0x80 },
];

const READINESS_COMPRESSION = [
  { key: 'nmhcCatalyst', name: 'NMHC catalyst monitor', type: 'non-continuous', availByte: 'c', avail: 0x01, completeByte: 'd', complete: 0x01 },
  { key: 'noxScr', name: 'NOx / SCR monitor', type: 'non-continuous', availByte: 'c', avail: 0x02, completeByte: 'd', complete: 0x02 },
  { key: 'boostPressure', name: 'Boost pressure monitor', type: 'non-continuous', availByte: 'c', avail: 0x08, completeByte: 'd', complete: 0x08 },
  { key: 'exhaustGasSensor', name: 'Exhaust gas sensor monitor', type: 'non-continuous', availByte: 'c', avail: 0x20, completeByte: 'd', complete: 0x20 },
  { key: 'pmFilter', name: 'Particulate matter filter monitor', type: 'non-continuous', availByte: 'c', avail: 0x40, completeByte: 'd', complete: 0x40 },
  { key: 'egr', name: 'EGR / VVT system monitor', type: 'non-continuous', availByte: 'c', avail: 0x80, completeByte: 'd', complete: 0x80 },
];

export const decodeReadiness = (data) => {
  if (!Array.isArray(data) || data.length < 4) return null;
  const [a, b, c, d] = data;
  const compression = Boolean(b & 0x08); // B3: 0 = spark, 1 = compression
  const specific = compression ? READINESS_COMPRESSION : READINESS_SPARK;
  const monitors = [...READINESS_COMMON, ...specific];
  const byteValue = { b, c, d };

  return {
    mil: Boolean(a & 0x80),
    dtcCount: a & 0x7f,
    ignition: compression ? 'compression' : 'spark',
    monitors: monitors
      .filter((m) => byteValue[m.availByte] & m.avail)
      .map((m) => ({
        key: m.key,
        name: m.name,
        type: m.type,
        supports: true,
        // J1979 completeness bits are inverted: 0 means the test completed.
        complete: !(byteValue[m.completeByte] & m.complete),
      })),
  };
};

export class Elm327 {
  constructor(transport, log) {
    this.transport = transport;
    this.log = log || (() => {});
    this.adapter = 'ELM327';
    this.protocol = 'Auto';
    this.firmware = 'Unknown';
    this.protocolPref = 'auto';
    /* Every request is serialized so polling, DTC scans and terminal commands
     * cannot interleave bytes on a half-duplex serial/BLE link. */
    this.lock = Promise.resolve();
  }

  command(cmd, timeout = 5000) {
    const run = () => this.send(cmd, timeout);
    const result = this.lock.then(run, run);
    this.lock = result.then(() => {}, () => {});
    return result;
  }

  async send(cmd, timeout = 5000) {
    this.log('tx', cmd);
    this.transport.clearPending?.();
    await this.transport.write(`${cmd}\r`);
    const raw = await this.transport.readResponse(timeout);
    const text = cleanResponse(raw);
    this.log('rx', text || '(no data)');
    return text;
  }

  async tryCommand(cmd, timeout = 5000) {
    try {
      return await this.command(cmd, timeout);
    } catch {
      return '';
    }
  }

  async applyDefaults(timeout = 2500) {
    for (const cmd of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', protocolCommand(this.protocolPref)]) {
      await this.tryCommand(cmd, timeout);
    }
  }

  async handshake(quick = false) {
    let test = '';
    const attempts = quick ? 1 : 3;
    for (let i = 0; i < attempts; i += 1) {
      test = await this.tryCommand('0100', quick ? 1500 : 4000);
      if (/[0-9A-F]{2}/i.test(test) || /NO DATA|UNABLE/i.test(test)) return test;
      if (i + 1 < attempts) await sleep(450);
    }
    return test;
  }

  async init(protocol = 'auto', { probeTimeout = 7000 } = {}) {
    this.protocolPref = protocol || 'auto';
    const quick = probeTimeout <= 2500;
    let z = await this.tryCommand('ATZ', probeTimeout);
    if (!z) {
      if (quick) throw new Error('Adapter did not respond at this baud rate');
      await sleep(400);
      z = await this.tryCommand('ATZ', probeTimeout);
      if (!z) throw new Error('Adapter did not respond. Check the cable and ignition.');
    }
    this.firmware = (z.match(/ELM\s?327[^\n]*/i) || ['ELM327'])[0].trim();
    await sleep(120);
    await this.applyDefaults(quick ? 900 : 2500);
    const id = await this.tryCommand('ATI', quick ? 900 : 2500);
    if (id && !/ELM|OBD/i.test(id)) this.adapter = id.split('\n')[0].slice(0, 40);
    else this.adapter = this.firmware || 'ELM327';
    const dp = await this.tryCommand('ATDP', quick ? 900 : 2500);
    if (dp && !/^OK$/i.test(dp)) this.protocol = dp.split('\n')[0];
    else this.protocol = protocol === 'auto' ? 'Auto' : protocol;
    const test = await this.handshake(quick);
    if (!/[0-9A-F]{2}/i.test(test) && !/NO DATA|UNABLE/i.test(test)) {
      throw new Error('Adapter did not answer the OBD-II handshake. Check ignition and connection.');
    }
  }

  /* Module probing changes the header, receive filter, protocol and timeout.
   * ATD restores the adapter defaults; the normal init commands are then
   * re-applied so live polling keeps working. */
  async restoreDefaults() {
    await this.tryCommand('ATD', 3000);
    await sleep(150);
    await this.applyDefaults(2000);
  }

  async readPid(pid) {
    const res = await this.command(`${pid.mode}${pid.pid}`, 2500);
    if (/NO DATA|UNABLE|ERROR|STOPPED|\?/i.test(res)) throw new Error('PID not supported');
    const payload = payloadText(res);
    if (!payload) throw new Error('PID not supported');
    const bytes = parseHex(payload);
    const isMode22 = pid.mode === '22';
    const header = pid.mode === '01' ? 0x41 : isMode22 ? 0x62 : 0x61;
    const idx = bytes.indexOf(header);
    if (idx < 0) throw new Error('No OBD response');
    let dataStart;
    if (isMode22) {
      const id1 = parseInt(pid.pid.slice(0, 2), 16);
      const id2 = parseInt(pid.pid.slice(2, 4), 16);
      if (bytes[idx + 1] !== id1 || bytes[idx + 2] !== id2) throw new Error('Unexpected PID in response');
      dataStart = idx + 3;
    } else {
      if (bytes[idx + 1] !== parseInt(pid.pid, 16)) throw new Error('Unexpected PID in response');
      dataStart = idx + 2;
    }
    const data = bytes.slice(dataStart, dataStart + (pid.bytes || 1));
    if (data.length < (pid.bytes || 1)) throw new Error('Short OBD response');
    return pid.decode(data);
  }

  async readMode01Pid(pidByte) {
    const wanted = parseInt(pidByte, 16);
    const bytes = parseHex(payloadText(await this.command(`01${pidByte}`, 4000)));
    // Match the response service byte and the echoed PID. Searching only for
    // 0x41 could accept a coincidental header byte or the wrong ECU answer.
    for (let i = 0; i + 1 < bytes.length; i += 1) {
      if (bytes[i] === 0x41 && bytes[i + 1] === wanted) return bytes.slice(i + 2);
    }
    return null;
  }

  async readDtcs(mode = '03') {
    const res = await this.command(mode, 5000);
    if (/NO DATA|UNABLE|ERROR|\?/i.test(res)) return [];
    return parseDtcText(res, mode);
  }

  async readReadiness() {
    return decodeReadiness(await this.readMode01Pid('01'));
  }

  async readFreezeFrame() {
    const keys = ['0C', '0D', '05', '0F', '04', '11', '10', '2F', '42', '5E'];
    const out = {};
    for (const id of keys) {
      const pid = Object.values(PIDS_BY_KEY).find((p) => p.pid === id);
      if (!pid) continue;
      try {
        const res = await this.command(`02${id}00`, 3500);
        const bytes = parseHex(payloadText(res));
        const idx = bytes.indexOf(0x42);
        if (idx < 0 || bytes[idx + 1] !== parseInt(id, 16)) continue;
        const data = bytes.slice(idx + 3, idx + 3 + pid.bytes);
        if (data.length === pid.bytes) out[pid.key] = pid.decode(data);
      } catch { /* skip unsupported frame PID */ }
    }
    out.capturedAt = Date.now();
    return out;
  }
}

export class ObdConnection {
  constructor() {
    this.mode = null;
    this.status = 'disconnected';
    this.values = {};
    this.lastUpdate = 0;
    this.error = '';
    this.sim = null;
    this.elm = null;
    this.transport = null;
    this.pollTimer = null;
    this.pollRate = 250;
    this.pollKeys = [...CORE_KEYS];
    this.extraPids = new Map();
    this.cursor = 0;
    this.busy = false;
    this.paused = false;
    this.info = { adapter: 'No adapter', firmware: '—', protocol: 'Auto' };
    this.vehicle = null;
    this.handlers = new Map();
    this.lastDtcs = [];
    this.protocolPref = 'auto';
    this.autoReconnect = true;
    this.lastLink = null;
    this.reconnecting = false;
    this.reconnectTimer = null;
    this.userDisconnect = false;
    /* One-off exchanges (DTC scan, module scan, terminal) are queued so they
     * never run at the same time as each other or as live polling. */
    this.sessionLock = Promise.resolve();
    /* Connection attempts are queued too: boot-time auto-reconnect and a user
     * tap would otherwise open the same serial port twice, and the second
     * attempt closes the first one's read stream. */
    this.connectLock = Promise.resolve();
    /* PIDs the ECU rejected. Retrying them every tick makes a slow clone
     * adapter look frozen, so skip them for a cooldown instead. */
    this.unsupported = new Map();
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return () => this.handlers.get(event)?.delete(fn);
  }

  emit(event, payload) {
    this.handlers.get(event)?.forEach((fn) => {
      try { fn(payload); } catch (err) { console.warn('AutoPulse handler error', err); }
    });
  }

  log(dir, text) {
    this.emit('log', { dir, text, at: Date.now() });
  }

  setStatus(status, error = '') {
    this.status = status;
    this.error = error;
    this.emit('status', { status, error, mode: this.mode, info: this.info });
  }

  setVehicle(vehicle) {
    this.vehicle = vehicle;
    if (this.sim) this.sim.setVehicle(vehicle);
  }

  setAutoReconnect(on) {
    this.autoReconnect = Boolean(on);
    if (!this.autoReconnect) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.reconnecting = false;
    }
  }

  setPreferredProtocol(pref) {
    this.protocolPref = pref || 'auto';
  }

  getLink() {
    return this.lastLink ? { ...this.lastLink } : null;
  }

  attachTransport(transport) {
    if (!transport) return;
    transport.onClose = () => this.handleLinkLost();
  }

  setPollRate(ms) {
    this.pollRate = Math.max(80, Number(ms) || 250);
  }

  pausePolling() {
    this.paused = true;
  }

  resumePolling() {
    this.paused = false;
  }

  async waitIdle(timeout = 4000) {
    const start = Date.now();
    while (this.busy && Date.now() - start < timeout) {
      await sleep(60);
    }
  }

  /* Run a one-off adapter exchange without the live poller interleaving
   * requests. Sessions are chained so a terminal command cannot slip into the
   * middle of a module scan that has changed the adapter's headers. */
  exclusive(task) {
    const run = async () => {
      this.pausePolling();
      try {
        await this.waitIdle();
        return await task();
      } finally {
        this.resumePolling();
        if (this.status === 'connected') this.scheduleTick();
      }
    };
    const result = this.sessionLock.then(run, run);
    this.sessionLock = result.then(() => {}, () => {});
    return result;
  }

  setExtraPids(list = []) {
    this.extraPids = new Map(list.map((p) => [p.key, p]));
  }

  setPollKeys(keys) {
    const valid = keys.filter((k) => PIDS_BY_KEY[k] || this.extraPids.has(k));
    this.pollKeys = valid.length ? valid : [...CORE_KEYS];
    this.cursor = 0;
    this.unsupported.clear();
  }

  /* Serially run one connection attempt after any in-flight one. Each attempt
   * starts from a clean teardown so a half-open port or stale transport from
   * the previous attempt cannot answer the new handshake. */
  runConnect(task) {
    const run = async () => {
      this.userDisconnect = false;
      await this.disconnect({ user: false });
      return task();
    };
    const result = this.connectLock.then(run, run);
    this.connectLock = result.then(() => {}, () => {});
    return result;
  }

  connectDemo(vehicle) {
    return this.runConnect(() => this.openDemo(vehicle));
  }

  async openDemo(vehicle) {
    this.mode = 'demo';
    this.vehicle = vehicle;
    this.setStatus('connecting');
    this.info = {
      adapter: 'Simulated ELM327',
      firmware: 'v1.5 (demo)',
      protocol: 'ISO 15765-4 CAN 11/500 (demo)',
    };
    this.sim = new DemoVehicle(vehicle || {});
    this.sim.start();
    this.values = this.sim.readAll();
    this.lastUpdate = Date.now();
    this.setStatus('connected');
    this.emit('data', { ...this.values });
    this.scheduleTick();
  }

  connectSerial({ baudRate = 38400, auto = false, protocol = this.protocolPref } = {}) {
    return this.runConnect(() => this.openSerial({ baudRate, auto, protocol }));
  }

  async openSerial({ baudRate = 38400, auto = false, protocol = this.protocolPref } = {}) {
    this.mode = 'serial';
    this.protocolPref = protocol || 'auto';
    this.setStatus('connecting');
    this.info = {
      adapter: 'USB / serial ELM327',
      firmware: 'Connecting…',
      protocol: this.protocolPref === 'auto' ? 'Auto' : this.protocolPref,
    };

    // A wrong baud rate produces silence rather than an error, so try the
    // common clone rates as a fallback. The port is requested once from the
    // user gesture and then reused for each probe.
    const rates = [...new Set([baudRate, 9600, 115200, 38400])];
    let port = auto ? await new SerialTransport().grantedPort() : null;
    if (auto && !port) {
      this.setStatus('error', 'No previously approved USB adapter was found. Connect it once from Connection setup.');
      throw new Error('No previously approved USB adapter was found. Connect it once from Connection setup.');
    }
    let lastErr = null;

    for (let i = 0; i < rates.length; i += 1) {
      const rate = rates[i];
      const transport = new SerialTransport();
      try {
        if (!port) port = await navigator.serial.requestPort();
        await transport.connect({ baudRate: rate, port });
        const elm = new Elm327(transport, (dir, text) => this.log(dir, text));
        await elm.init(this.protocolPref, { probeTimeout: i === 0 ? 7000 : 2200 });
        this.transport = transport;
        this.elm = elm;
        this.info = {
          adapter: elm.adapter || 'USB / serial ELM327',
          firmware: elm.firmware,
          protocol: elm.protocol,
        };
        this.lastLink = {
          mode: 'serial',
          baudRate: rate,
          name: transport.name,
          protocol: this.protocolPref,
        };
        this.attachTransport(transport);
        this.setStatus('connected');
        this.scheduleTick();
        return;
      } catch (err) {
        lastErr = err;
        try { await transport.disconnect(); } catch { /* already closed */ }
      }
    }

    this.setStatus('error', lastErr?.message || 'Serial connection failed');
    throw lastErr || new Error('Serial connection failed');
  }

  connectBluetooth({ deviceId = '', auto = false, protocol = this.protocolPref } = {}) {
    return this.runConnect(() => this.openBluetooth({ deviceId, auto, protocol }));
  }

  async openBluetooth({ deviceId = '', auto = false, protocol = this.protocolPref } = {}) {
    this.mode = 'bluetooth';
    this.protocolPref = protocol || 'auto';
    this.setStatus('connecting');
    this.info = {
      adapter: auto ? 'Saved Bluetooth adapter' : 'Bluetooth ELM327',
      firmware: 'Connecting…',
      protocol: this.protocolPref === 'auto' ? 'Auto' : this.protocolPref,
    };
    this.transport = new BleTransport();
    try {
      await this.transport.connect({ deviceId, auto });
      this.elm = new Elm327(this.transport, (dir, text) => this.log(dir, text));
      await this.elm.init(this.protocolPref);
      this.info = {
        adapter: this.transport.name || this.elm.adapter || 'Bluetooth ELM327',
        firmware: this.elm.firmware,
        protocol: this.elm.protocol,
      };
      this.lastLink = {
        mode: 'bluetooth',
        deviceId: this.transport.deviceId || deviceId || '',
        name: this.transport.name || 'Bluetooth ELM327',
        protocol: this.protocolPref,
      };
      this.attachTransport(this.transport);
      this.setStatus('connected');
      this.scheduleTick();
    } catch (err) {
      this.setStatus('error', err.message || 'Bluetooth connection failed');
      try { await this.transport?.disconnect(); } catch { /* already closed */ }
      this.transport = null;
      throw err;
    }
  }

  /* Reconnect using the adapter recorded by the last successful connection. */
  async connectSaved(link) {
    if (!link || !link.mode) throw new Error('No saved adapter to reconnect to');
    if (link.mode === 'bluetooth') {
      return this.connectBluetooth({
        deviceId: link.deviceId || '',
        auto: true,
        protocol: link.protocol || this.protocolPref,
      });
    }
    if (link.mode === 'serial') {
      return this.connectSerial({
        baudRate: link.baudRate || 38400,
        auto: true,
        protocol: link.protocol || this.protocolPref,
      });
    }
    throw new Error('The saved connection type is not supported');
  }

  async disconnect({ user = true } = {}) {
    this.userDisconnect = user;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnecting = false;
    this.busy = false;
    this.unsupported.clear();
    this.sim?.stop();
    this.sim = null;
    const transport = this.transport;
    this.transport = null;
    if (transport) {
      try { await transport.disconnect(); } catch { /* ignore */ }
    }
    this.elm = null;
    if (this.status !== 'disconnected') this.setStatus('disconnected');
  }

  /* The transport dropped without the user asking (range, cable, ignition). */
  handleLinkLost() {
    if (this.userDisconnect || this.status !== 'connected') return;
    const link = this.lastLink;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.busy = false;
    this.sim?.stop();
    this.sim = null;
    const transport = this.transport;
    this.transport = null;
    this.elm = null;
    try { transport?.disconnect(); } catch { /* ignore */ }
    this.setStatus('error', 'Adapter disconnected');
    if (this.autoReconnect && link) this.scheduleReconnect(link, 1);
  }

  scheduleReconnect(link, attempt = 1) {
    if (!this.autoReconnect || this.userDisconnect) return;
    this.reconnecting = true;
    clearTimeout(this.reconnectTimer);
    const delay = Math.min(1200 * attempt, 5000);
    this.emit('reconnect', { attempt, delay });
    this.reconnectTimer = setTimeout(async () => {
      if (!this.autoReconnect || this.userDisconnect) {
        this.reconnecting = false;
        return;
      }
      try {
        await this.connectSaved(link);
        this.reconnecting = false;
        this.emit('reconnected', { link });
      } catch {
        if (attempt < 3 && this.autoReconnect && !this.userDisconnect) {
          this.scheduleReconnect(link, attempt + 1);
        } else {
          this.reconnecting = false;
          this.setStatus('error', 'Could not reconnect automatically. Tap Connect to try again.');
        }
      }
    }, delay);
  }

  scheduleTick() {
    clearTimeout(this.pollTimer);
    if (this.status !== 'connected') return;
    this.pollTimer = setTimeout(async () => {
      await this.tick();
      if (this.status === 'connected') this.scheduleTick();
    }, this.pollRate);
  }

  async tick() {
    if (this.paused || this.busy || this.status !== 'connected') return;
    this.busy = true;
    try {
      if (this.mode === 'demo' && this.sim) {
        this.values = this.sim.readAll();
        const demoBytes = demoBytesFor(this.values);
        this.extraPids.forEach((pid, key) => {
          try {
            const raw = pid.decode(demoBytes);
            if (Number.isFinite(raw)) {
              const decimals = pid.decimals ?? 1;
              const factor = 10 ** decimals;
              this.values[key] = Math.round(clamp(raw, pid.min, pid.max) * factor) / factor;
            }
          } catch { /* invalid custom formula */ }
        });
        this.lastUpdate = Date.now();
        this.emit('data', { ...this.values });
      } else if (this.elm) {
        const keys = this.pollKeys;
        const batch = Math.min(3, keys.length);
        const now = Date.now();
        for (let i = 0; i < batch; i += 1) {
          const key = keys[this.cursor % keys.length];
          this.cursor += 1;
          const pid = PIDS_BY_KEY[key] || this.extraPids.get(key);
          if (!pid) continue;
          const retryAt = this.unsupported.get(key);
          if (retryAt && retryAt > now) continue;
          try {
            this.values[key] = await this.elm.readPid(pid);
            this.unsupported.delete(key);
          } catch (err) {
            // Rejections are cached so a clone adapter is not asked for the
            // same unsupported PID every few hundred milliseconds.
            const msg = String(err?.message || err).toLowerCase();
            let cooldown = 8000;
            if (/not supported|no data|unable|stopped|\?/.test(msg)) cooldown = 60000;
            else if (/timeout|timed out/.test(msg)) cooldown = 15000;
            this.unsupported.set(key, Date.now() + cooldown);
          }
        }
        this.lastUpdate = Date.now();
        this.emit('data', { ...this.values });
      }
    } finally {
      this.busy = false;
    }
  }

  async query(cmd) {
    if (this.mode === 'demo' && this.sim) {
      this.log('tx', cmd);
      await sleep(90);
      const res = this.sim.query(cmd);
      this.log('rx', res || '(no data)');
      return res;
    }
    if (!this.elm) throw new Error('Not connected to an adapter');
    const elm = this.elm;
    return this.exclusive(() => elm.command(cmd, 6000));
  }

  async scanDtcs() {
    if (this.mode === 'demo' && this.sim) {
      await sleep(1100);
      const dtcs = this.sim.getDtcs();
      const readiness = this.sim.getReadiness();
      const storedCount = dtcs.filter((d) => d.status === 'stored').length;
      this.lastDtcs = dtcs;
      return {
        dtcs,
        freezeFrame: this.sim.getFreezeFrame(),
        readiness: {
          mil: storedCount > 0,
          dtcCount: storedCount,
          ignition: 'spark',
          monitors: readiness,
        },
        mode06: this.sim.getMode06(),
        scannedAt: Date.now(),
      };
    }
    if (!this.elm) throw new Error('Not connected');
    const elm = this.elm;
    return this.exclusive(async () => {
      const stored = await elm.readDtcs('03');
      const pending = await elm.readDtcs('07');
      const permanent = await elm.readDtcs('0a');
      const readiness = await elm.readReadiness();
      const freezeFrame = stored.length ? await elm.readFreezeFrame() : {};
      if (stored.length) stored[0].freezeFrame = true;
      const dtcs = [
        ...stored,
        ...pending.map((d) => ({ ...d, status: 'pending' })),
        ...permanent.map((d) => ({ ...d, status: 'permanent' })),
      ];
      this.lastDtcs = dtcs;
      return {
        dtcs,
        freezeFrame,
        readiness: readiness || { mil: false, dtcCount: 0, monitors: [] },
        mode06: [],
        scannedAt: Date.now(),
      };
    });
  }

  /* Experimental direct module scan. Generic OBD-II only reaches the ECM;
   * this probes the standard 11-bit CAN request/response pairs and asks each
   * module for DTCs over UDS or KWP2000. Read-only. */
  async scanModules() {
    const preset = resolveModulePreset(this.vehicle || {});
    if (this.mode === 'demo' && this.sim) {
      await sleep(1400);
      return {
        modules: this.sim.getModuleScan(preset),
        scannedAt: Date.now(),
        preset: { id: preset.id, label: preset.label },
        experimental: false,
        demo: true,
        adapter: this.info.adapter,
        protocol: this.info.protocol,
      };
    }
    if (!this.elm) throw new Error('Not connected to an adapter');
    const elm = this.elm;

    return this.exclusive(async () => {
      try {
        const modules = await scanElmModules(elm, preset, {
          log: (dir, text) => this.log(dir, text),
        });
        return {
          modules,
          scannedAt: Date.now(),
          preset: { id: preset.id, label: preset.label },
          experimental: true,
          demo: false,
          adapter: this.info.adapter,
          protocol: this.info.protocol,
        };
      } finally {
        try { await elm.restoreDefaults(); } catch { /* adapter may be gone */ }
      }
    });
  }

  async clearDtcs() {
    if (this.mode === 'demo' && this.sim) {
      const n = this.sim.clearDtcs();
      this.lastDtcs = [];
      await sleep(500);
      return n;
    }
    if (!this.elm) throw new Error('Not connected');
    const elm = this.elm;
    await this.exclusive(() => elm.command('04', 6000));
    this.lastDtcs = [];
    return 0;
  }

  async readFreezeFrame() {
    if (this.mode === 'demo' && this.sim) return this.sim.getFreezeFrame();
    if (!this.elm) return {};
    return this.elm.readFreezeFrame();
  }

  async readReadiness() {
    if (this.mode === 'demo' && this.sim) {
      return { mil: this.sim.dtcs.some((d) => d.status === 'stored'), monitors: this.sim.getReadiness() };
    }
    return (await this.elm?.readReadiness()) || { mil: false, monitors: [] };
  }

  async readMode06() {
    if (this.mode === 'demo' && this.sim) return this.sim.getMode06();
    return [];
  }

  setDemoAuto(on) {
    this.sim?.setAuto(on);
  }

  setDemoThrottle(v) {
    this.sim?.setThrottle(v);
  }

  setDemoBrake(v) {
    this.sim?.setBrake(v);
  }

  demoLaunch() {
    this.sim?.launch();
  }

  demoReset() {
    this.sim?.resetSpeed();
  }

  demoCoast() {
    this.sim?.coast();
  }

  getInfo() {
    return { ...this.info, mode: this.mode, status: this.status, error: this.error };
  }
}

export const connection = new ObdConnection();
