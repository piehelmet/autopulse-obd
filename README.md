# AutoPulse OBD2

AutoPulse OBD2 is an original, offline-capable OBD-II diagnostics app built as a Progressive Web App. It talks to real ELM327-compatible adapters over **Web Serial** or **Web Bluetooth**, and it ships with a full physics-based **demo vehicle** so every screen can be explored without hardware.

The project is an independent reimplementation of the feature set of the supplied `com.ovz.carscanner` APK. It uses no APK assets, code, names or artwork.

---

## Quick start

### Use the hosted app

Open **<https://piehelmet.github.io/autopulse-obd/>** in Chrome or Edge. Install it from the browser menu (**Install app** / **Add to Home screen**) to run it as a standalone offline app.

### Install the Android APK

Download **[AutoPulse-OBD2-1.8.0.apk](https://github.com/piehelmet/autopulse-obd/releases/download/v1.8.0/AutoPulse-OBD2-1.8.0.apk)** and open it on an Android 7.0+ phone. Allow installs from your browser or file manager when prompted.

> The 1.8.0 APK is signed with the same key as earlier releases, so it installs as a normal upgrade and keeps your saved vehicles, trips and settings.

The APK is a self-contained native app. Every asset is bundled inside it, so it works with no internet connection at all — even on first launch. It does **not** use the Chrome app, has no URL bar, and does not depend on GitHub Pages being reachable. Bluetooth ELM327 adapters are reached through the Android Bluetooth LE stack directly.

> Technical note: the UI is rendered by the system Android WebView (Chromium-based), which is a standard Android component — the same engine used by many native apps. The Chrome browser itself is never launched or required.

Requires Android 7.0 (API 24) or newer.

### Run locally

```powershell
cd autopulse-obd
python -m http.server 8080
```

Open <http://localhost:8080>. Service workers, Web Bluetooth and Web Serial all work on localhost. Opening `index.html` directly with `file://` works for the demo, but the service worker and Web Bluetooth will not.

### Run tests

The decoding and state tests run under Node 18+ with no dependencies or build step:

```sh
npm test
```

Or run a suite directly:

```sh
node tests/obd.test.mjs
node tests/state.test.mjs
node tests/elm327.test.mjs
node tests/sw.test.mjs
```

They cover readiness/DTC decoding, ISO-TP frame grouping, the ELM327 handshake and polling path, custom-PID formulas, hostile backup imports and service-worker precache completeness. See [`tests/README.md`](tests/README.md).

### Connect a real car

1. Plug an ELM327-compatible adapter into the OBD-II port.
2. Turn the ignition on (engine running is recommended for live data).
3. Open **Connection setup** in the sidebar or top bar.
4. Choose **Connect USB** (desktop browser) or **Connect Bluetooth**.
5. Select the adapter in the picker. AutoPulse runs the ELM327 handshake and starts polling.

The app does **not** start the demo automatically. It opens disconnected, shows a connection panel on the dashboard, and tries the last real adapter once if **Auto-reconnect** is enabled. USB reconnects reuse the port you already approved and fall back through common clone baud rates; Bluetooth reconnects use the saved device. If the link drops while driving, AutoPulse retries briefly and then shows the reconnect panel. The offline demo remains available from **Try demo** or Settings → Connect → Demo.

How the Bluetooth picker appears depends on where you run the app:

| Platform | Bluetooth path |
| --- | --- |
| Android APK | Native Android Bluetooth LE scan dialog. Grant the Bluetooth/location permission the first time. |
| Hosted PWA in Chrome/Edge | Web Bluetooth device chooser (requires HTTPS or localhost). |

> Web Serial is desktop-only. Web Bluetooth requires a BLE adapter and a secure context. Classic Bluetooth ELM327 adapters are not exposed by the Web Bluetooth API.

---

## Feature parity

| Car Scanner / APK capability | AutoPulse status | Notes |
| --- | --- | --- |
| Read stored, pending and permanent DTCs | Implemented | Mode 03 / 07 / 0A, generic code descriptions for ~90 codes plus fallback descriptions. Additional descriptions can be downloaded from the code library. |
| Read TCM, ABS and airbag module codes | Experimental | Direct physical addressing on 11-bit CAN (7E0–7E7 request / 7E8–7EF response) with UDS `19 02` or KWP2000 `18 02`, plus a Mode 03 fallback. Read-only. Depends on the adapter's multi-frame support and the vehicle's module map. |
| Read immobilizer / Sentry Key (SKREEM/WCM) codes | Experimental (read-only) | The 2008 Grand Caravan preset probes a best-effort `7E4 → 7EC` address for SKREEM/WCM codes. Key and fob programming, PIN/SKIM retrieval, security access and module pairing are not implemented. |
| Clear DTCs and reset readiness | Implemented | Mode 04 with confirmation and safety warnings. Module-specific clearing is not implemented. |
| Freeze frame | Implemented | Demo data and Mode 02 reads on real adapters. |
| Readiness monitors / MIL status | Implemented | Mode 01 PID 01 decoding. |
| Mode 06 on-board monitor results | Implemented (demo) | Real Mode 06 values are manufacturer-specific; generic adapters often return nothing. |
| Live sensor data | Implemented | ~30 standard Mode 01 PIDs with correct decoding, unit conversion and rolling history. |
| Custom dashboards / pages / widgets | Implemented | Gauges, large numbers, bars and line charts; multiple pages; editable layout. |
| Favorites and sensor search | Implemented | Filter by category, favorites and text. |
| Custom PIDs | Implemented | Mode 01 or Mode 22 with A/B/C/D formulas. |
| Trip computer | Implemented | Distance, fuel used, cost, average/max speed, idle time, speed and fuel charts. |
| Automatic trip recording | Implemented | Starts on movement, stops after a long idle. |
| Performance tests | Implemented | 0–60/0–100 km/h or 0–60/0–100 mph, rolling runs, 1/4 mile, braking tests with interpolation. |
| Service functions (oil reset, EPB, DPF, ABS bleed, etc.) | Demo-simulated | Full UI and guided routines; no OEM write commands are sent to a real vehicle. |
| Manufacturer coding / long coding | Demo-simulated | VAG, Toyota and Renault catalogues are demonstration data. Real coding needs licensed OEM protocols. |
| Raw ELM327 terminal | Implemented | AT and OBD commands, history, quick commands, copy/save log. |
| Vehicle profiles / garage | Implemented | Presets, VIN, tank, odometer, notes and per-vehicle trip stats. A complete VIN loads manufacturer specs and NHTSA safety recalls automatically, and the profile is reachable from the dashboard. |
| HUD / mirrored display | Implemented | Configurable primary and secondary metric. |
| Dark / light / Nova / classic themes, metric / imperial units | Implemented | Persisted locally. Nova is a modern graphite palette with an electric violet accent; Classic swaps the gauges for analogue dials with a warm instrument-panel palette. |
| Local backup / restore | Implemented | Full JSON export and import. |
| Clean navigation and quick jump | Implemented | Optional grouped sidebar (Drive / Diagnose / Tools) plus a Ctrl+K palette for screens and actions. |
| US efficiency, safety and complaints | Implemented | EPA fuel economy, NHTSA NCAP ratings and owner complaints for the decoded vehicle, cached offline. |
| Offline use | Implemented | Service worker precaches the complete app. |
| Cloud sync / account | Not implemented | Everything is local by design; export JSON for backup. |
| CarPlay / Android Auto | Not implemented | The PWA can be installed on a phone, but not projected to the car head unit. |
| Wi-Fi ELM327 | Not implemented | Web Serial and Web Bluetooth only. A WebSocket bridge could be added. |
| Huge OEM DTC / actuator database | Limited | Generic SAE descriptions and a demo catalogue; no licensed OEM data. |
| GPS logging, video, acceleration graphs | Not implemented | Speed comes from the ECU. |
| iOS support for hardware | Limited | Safari does not implement Web Serial/Web Bluetooth. The demo and all local features still work. |

---

## What is included

- **Dashboard** — KPI cards, range/fuel/battery estimates, editable widget grid, demo drive controls.
- **Live data** — searchable sensor table, sparklines, favorites, custom PID editor.
- **Diagnostics** — generic scan, clear, code details, freeze frame, Mode 06, readiness monitors, and an experimental read-only TCM/ABS/SRS/SKREEM module scan.
- **Trips** — background recorder, live stats, saved trip history and charts.
- **Performance** — staged tests, automatic timing, personal bests and result history.
- **Service & coding** — 12 guided service routines and manufacturer coding catalogues (clearly marked simulated).
- **Terminal** — raw ELM327 command console with logging.
- **Garage** — vehicle profiles, presets, active vehicle selection, VIN decoding, manufacturer specs, NHTSA safety recalls, EPA economy, NCAP ratings, owner complaints and per-vehicle history.
- **Settings** — connection setup, polling, units, theme (dark, light, nova, classic analogue), navigation layout, HUD metrics, fuel price, code-library updates, backup/restore and data erase.

### Themes

The theme picker in **Settings → Units & display** offers four looks:

- **Dark** — the default high-contrast night palette.
- **Light** — bright daylight palette.
- **Nova** — a modern neutral-graphite palette with an electric violet accent, cyan secondary, softer borders and larger corner radii. Gauges keep the modern sweep design and follow the violet accent.
- **Classic** — warm walnut and brass instrument-panel palette with analogue gauges: cream dial faces, chrome bezels, serif numerals, a red needle and an odometer-style digital readout. The choice is saved with the rest of the app state.

### Navigation

**Settings → Units & display → Navigation** switches between two layouts:

- **Classic** — the flat sidebar list used since 1.0, in its original order.
- **Clean** — the same screens grouped under **Drive** (Dashboard, Live data, Trips), **Diagnose** (Diagnostics, Performance, Service & coding) and **Tools** (Terminal, Garage, Settings). The mobile bottom bar is unchanged.

Press **Ctrl+K** (⌘K on macOS) or tap the search icon in the top bar to open **Quick jump**. Type to filter screens and actions, use ↑/↓ to move and Enter to open. Besides every screen, it can open connection setup, start the demo vehicle or toggle HUD mode.

### Garage, VIN specs and history

The Garage is one tap from the dashboard header, the dashboard vehicle card and the mobile bottom bar. Each profile stores a VIN, plate, tank capacity, odometer and notes, and keeps its own trip and service totals.

Enter a complete 17-character VIN in the Garage and AutoPulse fills the make, model, year and fuel type, then loads manufacturer specifications from the official **NHTSA vPIC** service: body class, engine code and displacement, power, transmission, drive type, plant and airbag locations. The same profile also checks **NHTSA safety recalls** for the decoded make, model and year. Both results are cached on the vehicle profile, so specs and recalls stay visible offline until you refresh them.

The **Specs & history** view combines those official results with records this device actually captured — trips, service routines and performance runs. Records are matched to a vehicle by profile ID first, then by VIN, so a car keeps its history if a profile is recreated. Older records that were never tagged with a vehicle are deliberately not attributed, because guessing would invent history.

> NHTSA publishes safety recalls, not accident, owner or paid service-history reports. Specs and recalls are a guide, not a substitute for the manufacturer's build sheet or a dealer recall check by VIN.

### US economy, crash ratings and complaints

The **Specs & history** view also loads official US public data for the decoded vehicle:

- **FuelEconomy.gov (EPA)** — city, highway and combined MPG, annual fuel cost, CO₂ per mile, vehicle class, and EPA range for EVs. The dashboard range estimate uses the EPA combined figure whenever there is no live fuel-rate reading, in place of the generic 7.5 L/100 km assumption.
- **NHTSA NCAP** — overall, frontal, side and rollover star ratings, rollover risk and standard driver aids, matched to the decoded drive type where possible.
- **NHTSA owner complaints** — complaint count, the most-reported components, crash/fire/injury/death flags, and the four most recent reports.

The three lookups run in parallel, fail independently, and are cached on the vehicle profile, so they stay visible offline. Only make, model and model year are sent to these services — never the VIN, your location or your driving data. Use **Refresh US data** in the vehicle view to update them.

### Diagnostic code library

Descriptions ship inside the app, so scanning works with no network. The bundled `data/dtc-pack.json` is applied automatically on first launch, and again when a release ships a newer numeric pack version. **Settings → Diagnostic code library → Check for updates** re-downloads the pack on demand, so descriptions can be refreshed without reinstalling the app. The installed pack is stored locally, takes precedence over the built-in text, and survives restarts; a custom pack with a non-numeric version is never overwritten automatically. If the download fails or the device is offline, the bundled or stored library keeps working.

Pack entries can carry optional `make`, `model` and `module` fields. Lookups score those fields against the active vehicle and the module that reported the code, so a Toyota-specific P2714 description is never shown for a Dodge, and a generic P0730 still resolves everywhere. The shipped pack includes U760E entries for the 2011 Camry and 62TE entries for the 2008 Grand Caravan.

### Experimental module scan

**Diagnostics → Scan all modules** asks the TCM, ABS and airbag controllers for their codes directly. It pauses live polling, switches the adapter to 11-bit 500 kbps CAN, sets the physical request/receive headers, tries UDS `19 02 FF`, then KWP2000 `18 02 FF`, then a generic Mode 03 fallback. After the scan it resets the adapter and re-applies the normal polling settings.

The 2008 Grand Caravan preset also includes the wireless control module / Sentry Key Remote Entry Module (SKREEM/WCM) on a **best-effort** `7E4 → 7EC` address. Chrysler CAN layouts vary and `7E4` carries other modules on some makes, so this entry is opt-in for the Caravan preset and the UI labels the address as best-effort. A module that does not answer may still be healthy.

This is read-only and clearly marked experimental. Generic OBD-II still reads only the **engine control module (ECM/PCM)**. Module addresses vary between models, and clone ELM327 v1.5 firmware often cannot reassemble multi-frame CAN replies. Use a manufacturer scan tool for module-specific clearing, adaptations and service functions.

### Key fobs and immobilizer

AutoPulse reads immobilizer trouble codes only. It does **not** create, clone or program keys or fobs, read PIN/SKIM secrets, perform security access, or pair a replacement module. Those operations are security-sensitive and require a dealer, an automotive locksmith or an owner-authorized programmer (for example a dedicated key programmer you control).

If a key is rejected or a fob stops working:

1. **Confirm which system is involved.** The transponder chip in the key authorises starting through the immobilizer. Remote lock/unlock buttons use the separate remote keyless entry (RKE) system. Some fobs combine both, so a working remote does not prove the immobilizer key is valid.
2. **Try every key you own.** Note which keys start the engine, which only turn the ignition, and which remote buttons work. This tells a locksmith or dealer whether the fault is the key, the SKREEM/WCM or the PCM.
3. **Read codes before programming.** `P0513` (invalid SKIM key), `P0633` (SKIM secret key not stored in PCM) and `U0168` (lost communication with the vehicle security module) point to different faults. A communication code may be wiring or module power, not a bad key.
4. **Use a legitimate route.** A dealer or automotive locksmith can verify ownership and program a key that you own. If you use an owner-authorized programmer, follow its instructions exactly and keep the vehicle battery supported during the procedure.
5. **Keep security data private.** Do not share PIN/SKIM codes, seed/key values or module dumps with strangers or online “unlock” services. AutoPulse has no field for them and never asks for them.
6. **Check the result.** After programming, verify that every fob starts the vehicle, that the remote buttons work, that the security indicator behaves normally, and that `P0513`, `P0633` and `U0168` do not return after a drive cycle.

If the SKREEM/WCM is electronically locked up, a scan tool may report it as “off bus”. A battery disconnect or a manufacturer scan-tool reset may be required; AutoPulse cannot perform that reset.

---

## Architecture

```
autopulse-obd/
├─ index.html                 App shell
├─ manifest.webmanifest       PWA manifest
├─ sw.js                      Offline precache service worker
├─ css/styles.css             Design system and responsive layout
├─ assets/                    Original SVG + generated PNG icons
└─ js/
   ├─ app.js                  Bootstrap, router, status chrome
   ├─ core/                   utils, icons, store, display, history, trip recorder, vehicle history
   ├─ data/                   PIDs, DTCs, VIN decoding, vehicle presets, service/coding catalogues
   ├─ obd/                    simulator, serial/BLE transports, ELM327 connection, module scan
   └─ ui/                     one module per screen + shared components/charts/HUD
```

- No runtime dependencies, no build step, no tracking.
- Vanilla ES modules and canvas.
- State is persisted in `localStorage` under `autopulse.state.v1`.
- Every screen exports `render(view)` and returns a cleanup function used by the router.
- `js/obd/native-ble.js` is inert on the web and loads `native-ble.bundle.js` only inside the Android shell.

### Android packaging

The APK is built from a separate Capacitor project that copies this folder into its
`www/` directory and bundles the native BLE plugin. The web app remains the single
source of truth: rebuild the APK after changing anything here.

---

## Limitations and disclosures

- **Not affiliated** with Car Scanner, ELM Electronics, any vehicle manufacturer or the authors of the original APK.
- **Coding and several service routines are simulations.** They show the workflow but do not write to a real vehicle. Applying coding is blocked outside demo mode.
- **Generic OBD-II is the baseline.** Mode 22 custom PIDs work if the ECU supports them. The experimental module scan can read TCM, ABS and airbag codes on some 11-bit CAN vehicles, but it is not a replacement for OEM diagnostics. Manufacturer adaptations, security access and module-specific clearing are not implemented.
- **Module scan is best-effort.** Address maps are presets, not guarantees. A module may use a different address, a different diagnostic service, or a 29-bit CAN layout. ELM327 v1.5 clones may truncate multi-frame responses. The scan is read-only and never writes coding or adaptations.
- **Immobilizer support is read-only and limited.** The SKREEM/WCM address is a best-effort candidate, and immobilizer codes are only as complete as the module's reply. AutoPulse never programs or clones keys or fobs, retrieves PIN/SKIM secrets, performs security access or pairs modules. Use a dealer, automotive locksmith or owner-authorized programmer for key work.
- **VIN specs and recalls come from NHTSA public data.** Decoding and recall checks need a network connection the first time; cached results then work offline. NHTSA does not publish accident, owner or paid service-history reports, and its recall list is not proof a car has no recalls — a dealer VIN check is authoritative.
- **DTC descriptions are updatable, not live.** The built-in library and the downloadable code pack are maintained with app releases; the app never silently fetches code data in the background.
- **Web Bluetooth cannot see classic Bluetooth adapters.** Use a BLE ELM327 or a USB serial cable.
- **Fuel economy** is derived from the ECU fuel-rate PID when available; otherwise estimates are less accurate.
- **Readiness and Mode 06** depend on the vehicle and adapter. Some ECUs return nothing for generic requests.
- **Performance timing** uses ECU speed samples and interpolation. It is indicative, not a calibrated timing device.
- **Safety:** never operate the app while driving. Performance tests only on closed roads. Service functions can affect safety systems. Clearing codes does not repair faults.

---

## Privacy

All data — vehicles, trips, dashboards, results and settings — stays in the browser's local storage. Backups are files you create and control. The app has no analytics and no account system. It loads its own static files, and the only external requests are the optional VIN decode and safety-recall lookups you trigger: the VIN or make/model/year is sent to the official NHTSA public services, and nothing else leaves the device.

---

## License

MIT. See [LICENSE](LICENSE).
