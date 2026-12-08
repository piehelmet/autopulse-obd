/* Fixture-driven ELM327 transport for Node tests.
 *
 * It implements the small transport surface that Elm327 uses: write(),
 * readResponse(), clearPending() and disconnect(). Replies are selected by the
 * exact command string, so the real handshake, PID decoding and polling paths
 * run against realistic adapter output instead of a stubbed parser. */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const ELM_FIXTURES = {
  ATZ: 'ELM327 v1.5',
  ATI: 'ELM327 v1.5',
  ATDP: 'AUTO, ISO 15765-4 (CAN 11/500)',
  ATSP0: 'OK',
  ATSP6: 'OK',
  ATE0: 'OK',
  ATL0: 'OK',
  ATS0: 'OK',
  ATH0: 'OK',
  ATAT1: 'OK',
  ATD: 'OK',
  '0100': '41 00 BE 3F A8 13',
  '0101': '41 01 82 77 A5 00',
  '0105': '41 05 7B',
  '010C': '41 0C 1A F8',
  '010D': '41 0D 32',
  '020500': '42 05 00 7B',
  '020C00': '42 0C 00 1A F8',
  '020D00': '42 0D 00 32',
  // Three codes split over the 0:/1: lines ELM327 uses for long replies.
  '03': '0: 43 05 01 33 03 02\n1: 01 71 02 00 04 20',
  '07': '47 01 71',
  '0A': '4A 01 42',
  '04': '44',
};

export class MockElm327Transport {
  constructor(handlers = {}) {
    this.name = 'Mock ELM327';
    this.connected = false;
    this.handlers = { ...ELM_FIXTURES, ...handlers };
    this.commands = [];
    this.pending = [];
    this.delays = new Map();
    this.cleared = 0;
    this.onClose = null;
  }

  /* Pretend a command takes this long. Used to prove requests are serialized:
   * without the Elm327 lock the next write would race this reply. */
  setDelay(command, ms) {
    this.delays.set(String(command).toUpperCase(), ms);
  }

  clearPending() {
    this.cleared += 1;
    this.pending = [];
  }

  async write(chunk) {
    const text = String(chunk);
    for (const command of text.split('\r').filter(Boolean)) {
      this.commands.push(command);
      // ELM327 commands are case-insensitive; fixtures are stored uppercase.
      const key = command.toUpperCase();
      const delay = this.delays.get(key) || 0;
      if (delay) await sleep(delay);
      const handler = this.handlers[key];
      const reply = typeof handler === 'function' ? await handler(command) : handler;
      if (reply === undefined || reply === null || reply === '') continue;
      if (Array.isArray(reply)) this.pending.push(...reply);
      else this.pending.push(reply);
    }
  }

  async readResponse(timeout = 5000) {
    if (this.pending.length) return this.pending.shift();
    await sleep(Math.min(timeout, 10));
    throw new Error('Adapter timeout');
  }

  async disconnect() {
    this.connected = false;
  }
}
