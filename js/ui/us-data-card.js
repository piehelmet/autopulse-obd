/* AutoPulse OBD2 — US public data card (EPA economy, NCAP, NHTSA complaints) */

import { icon } from '../core/icons.js';
import { escapeHtml, fmtDate } from '../core/utils.js';

const starLine = (value) => (value ? `${'★'.repeat(value)}${'☆'.repeat(5 - value)}` : '—');

export const usDataCard = (vehicle = {}, busy = false) => {
  const epa = vehicle.epa || null;
  const complaints = vehicle.complaints || null;
  const safety = vehicle.safety || null;
  const updated = Math.max(vehicle.epaAt || 0, vehicle.complaintsAt || 0, vehicle.safetyAt || 0);
  const complaintFlags = complaints
    ? [
      complaints.crash ? `${complaints.crash} crash` : '',
      complaints.fire ? `${complaints.fire} fire` : '',
      complaints.injuries ? `${complaints.injuries} injured` : '',
      complaints.deaths ? `${complaints.deaths} death${complaints.deaths === 1 ? '' : 's'}` : '',
    ].filter(Boolean)
    : [];

  const epaRows = epa ? `
    <div class="kv"><span class="k">City / highway</span><span class="v">${epa.city ?? '—'} / ${epa.highway ?? '—'} MPG</span></div>
    ${epa.annualFuelCost ? `<div class="kv"><span class="k">Annual fuel cost</span><span class="v">$${Number(epa.annualFuelCost).toLocaleString('en-US')}</span></div>` : ''}
    ${epa.co2PerMile ? `<div class="kv"><span class="k">CO₂ tailpipe</span><span class="v">${Math.round(epa.co2PerMile)} g/mi</span></div>` : ''}
    ${epa.rangeMiles ? `<div class="kv"><span class="k">EPA range</span><span class="v">${epa.rangeMiles} mi</span></div>` : ''}
    ${(epa.fuelType || epa.vehicleClass) ? `<div class="kv"><span class="k">Fuel / class</span><span class="v">${escapeHtml([epa.fuelType, epa.vehicleClass].filter(Boolean).join(' · '))}</span></div>` : ''}
    ${epa.description ? `<div class="small muted" style="margin-top:6px">${escapeHtml(epa.description)}</div>` : ''}` : '';

  const safetyRows = safety ? `
    <div class="kv"><span class="k">Overall</span><span class="v">${starLine(safety.overall)}</span></div>
    <div class="kv"><span class="k">Frontal</span><span class="v">${starLine(safety.front)}</span></div>
    <div class="kv"><span class="k">Side</span><span class="v">${starLine(safety.side)}</span></div>
    <div class="kv"><span class="k">Rollover</span><span class="v">${starLine(safety.rollover)}${safety.rolloverRisk !== null && safety.rolloverRisk !== undefined ? ` · ${(safety.rolloverRisk * 100).toFixed(1)}% risk` : ''}</span></div>
    ${(safety.esc || safety.forwardCollision || safety.laneDeparture) ? `<div class="kv"><span class="k">Driver aids</span><span class="v">${escapeHtml([
      safety.esc ? `ESC ${safety.esc}` : '',
      safety.forwardCollision ? `FCW ${safety.forwardCollision}` : '',
      safety.laneDeparture ? `LDW ${safety.laneDeparture}` : '',
    ].filter(Boolean).join(' · '))}</span></div>` : ''}
    ${safety.description ? `<div class="small muted" style="margin-top:6px">${escapeHtml(safety.description)}</div>` : ''}` : '';

  const complaintBody = complaints ? `
    ${complaintFlags.length ? `<p class="small" style="margin-top:6px">${escapeHtml(complaintFlags.join(' · '))}</p>` : ''}
    ${complaints.topComponents?.length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${complaints.topComponents.map((item) => `<span class="chip">${escapeHtml(item.name)} ${item.count}</span>`).join('')}</div>` : ''}
    ${complaints.recent?.length ? `<div class="recall-list" style="margin-top:10px">${complaints.recent.map((item) => `<div class="recall-item">
      <div class="row between" style="gap:8px"><b class="small">${escapeHtml(item.component || 'Component')}</b><span class="small muted">${escapeHtml(item.date)}</span></div>
      <p class="small">${escapeHtml(item.summary)}</p>
    </div>`).join('')}</div>` : '<p class="small muted" style="margin-top:6px">No individual complaints returned.</p>'}
    <p class="small muted" style="margin-top:8px">Complaints are owner reports, not verified failures.</p>`
    : '<p class="small muted" style="margin-top:6px">No complaint summary saved.</p>';

  return `
    <div class="card flat us-card">
      <div class="card-head">
        <h3>${icon('activity')} US safety &amp; efficiency</h3>
        <span class="badge info">EPA · NHTSA</span>
      </div>

      <div class="us-block">
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          <b>Fuel economy (EPA)</b>
          ${epa ? `<span class="badge ok">${epa.combined} MPG combined</span>` : ''}
        </div>
        ${epa ? `<div class="stack" style="gap:0;margin-top:6px">${epaRows}</div>`
          : '<p class="small muted" style="margin-top:6px">No EPA rating saved. Decode the VIN or add make, model and year, then refresh.</p>'}
      </div>

      <div class="us-block">
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          <b>Crash test (NHTSA NCAP)</b>
          ${safety?.overall ? `<span class="badge ${safety.overall >= 4 ? 'ok' : 'warn'}">${safety.overall} / 5 overall</span>` : ''}
        </div>
        ${safety ? `<div class="stack" style="gap:0;margin-top:6px">${safetyRows}</div>`
          : '<p class="small muted" style="margin-top:6px">No NCAP rating saved for this vehicle.</p>'}
      </div>

      <div class="us-block">
        <div class="row between" style="gap:8px;flex-wrap:wrap">
          <b>Owner complaints (NHTSA)</b>
          ${complaints ? `<span class="badge ${complaints.count ? 'warn' : 'ok'}">${complaints.count} complaint${complaints.count === 1 ? '' : 's'}</span>` : ''}
        </div>
        ${complaintBody}
      </div>

      <div class="row between" style="margin-top:12px;gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm" data-us type="button" ${busy ? 'disabled' : ''}>
          ${icon('refresh')}<span>${busy ? 'Fetching…' : 'Refresh US data'}</span>
        </button>
        ${updated ? `<span class="small muted">Updated ${escapeHtml(fmtDate(updated))}</span>` : ''}
      </div>
      <p class="small muted" style="margin-top:8px">Sources: FuelEconomy.gov (EPA) and api.nhtsa.gov (complaints, NCAP). Cached on this device for offline viewing.</p>
    </div>`;
};
