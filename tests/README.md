# AutoPulse tests

These tests import the browser modules directly under Node 18+ and stub the few
browser globals that the store reads. They do not need a build step, a browser,
or any installed dependencies.

Run everything:

```sh
npm test
```

Run one suite:

```sh
node tests/obd.test.mjs
node tests/state.test.mjs
node tests/us-data.test.mjs
node tests/elm327.test.mjs
node tests/sw.test.mjs
```

- `obd.test.mjs` covers SAE J1979 readiness decoding and Mode 03/07/0A DTC
  parsing: single and multiple ECUs, ISO-TP framing, ELM327 `0:`/`1:` formatting,
  count bytes, padding, adapter chatter, and spark/compression monitor layouts.
- `state.test.mjs` covers the custom-PID formula parser, custom-PID sanitising,
  HTML escaping, navigation normalisation and hostile imported backups.
- `us-data.test.mjs` covers EPA menu/detail parsing, NHTSA complaint summaries,
  NCAP rating selection and sanitising of cached US vehicle data.
- `elm327.test.mjs` drives the real `Elm327` handshake, PID decoding, request
  serialization, stale-reply clearing, DTC/freeze-frame reads, polling, scan
  exclusivity and disconnect behaviour against fixtures in `mock-elm327.mjs`.
- `e2e-harness.html` is a browser harness with a fake Web Serial port that
  speaks the ELM327 line protocol. Open it through a local HTTP server (for
  example `python -m http.server`) and click **Connection setup → Connect USB**
  to exercise the real transport, polling, diagnostics and terminal with no
  hardware.
- `sw.test.mjs` checks that every precached file exists and that every runtime
  JS module is listed in the service-worker cache.
