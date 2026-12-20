import React, { useMemo, useState } from 'react';
import { envelopeSample, groupVitals } from './vitalSampling.js';
import { clinicalName, episodeText, formatDate, formatDateTime } from './format.js';
import Pagination from './Pagination.jsx';

function numericValues(value, name) {
  const text = String(value ?? '').trim();
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) return [Number(text)];
  if (/blood pressure|\bbp\b/i.test(name || '') && /^\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?$/.test(text)) return text.split('/').map(Number);
  return [];
}

function VitalChart({ rows, episodes, onSource }) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const ordered = useMemo(() => [...rows].sort((a, b) => String(a.dateTime || '').localeCompare(String(b.dateTime || ''))), [rows]);
  const allPoints = useMemo(() => ordered.map((row) => ({ ...row, time: Date.parse(row.dateTime), values: numericValues(row.value, row.name) })).filter((row) => Number.isFinite(row.time) && row.values.length), [ordered]);
  const series = useMemo(() => [0, 1].map((index) => envelopeSample(allPoints.filter((row) => row.values.length > index).map((row) => ({ ...row, value: row.values[index] })), 180)), [allPoints]);
  const latest = ordered.at(-1);
  const plotted = series.flat();
  const start = allPoints[0]?.time || 0;
  const end = allPoints.at(-1)?.time || start;
  const low = plotted.length ? Math.min(...plotted.map((point) => point.value)) : 0;
  const high = plotted.length ? Math.max(...plotted.map((point) => point.value)) : 1;
  const padding = (high - low || Math.max(Math.abs(high) * 0.1, 1)) * 0.15;
  const x = (time) => end === start ? 320 : 58 + (time - start) / (end - start) * 534;
  const y = (value) => 150 - (value - low + padding) / (high - low + padding * 2) * 126;
  const current = Math.min(page, Math.max(0, Math.ceil(ordered.length / 25) - 1));
  const name = clinicalName(latest?.name);
  return <figure className="vital-chart"><figcaption><strong>{name}</strong><span>{rows.length} {rows.length === 1 ? "reading" : "readings"}{latest?.unit ? ` · ${latest.unit}` : ''}</span></figcaption>
    <p className="vital-latest">Latest: <strong>{latest?.value} {latest?.unit}</strong> <span className="muted">· {formatDateTime(latest?.dateTime)}</span></p>
    {allPoints.length ? <><svg viewBox="0 0 620 195" role="img" aria-label={`${name} trend, range ${low} to ${high} ${latest?.unit || ''}. Inspect readings for exact values and sources.`}>
      {[low, (low + high) / 2, high].filter((value, index, list) => list.indexOf(value) === index).map((value) => <g key={value}><line x1="58" x2="592" y1={y(value)} y2={y(value)} className="chart-grid" /><text x="48" y={y(value) + 4} textAnchor="end">{Number(value.toFixed(1))}</text></g>)}
      {series.map((points, index) => <g key={index} className={index ? 'secondary-series' : 'primary-series'}><path d={points.map((point, i) => `${!i || point.time - points[i - 1].time > 7 * 86400000 ? 'M' : 'L'}${x(point.time)},${y(point.value)}`).join(' ')} className="chart-line" />{points.map((point, i) => <circle key={i} cx={x(point.time)} cy={y(point.value)} r="2.5" />)}</g>)}
      <text x="58" y="181">{formatDate(allPoints[0]?.dateTime)}</text>{end !== start && <text x="592" y="181" textAnchor="end">{formatDate(allPoints.at(-1)?.dateTime)}</text>}
    </svg>{!!series[1].length && <p className="chart-legend"><span>Systolic</span><span>Diastolic (dashed)</span></p>}
    <p className="chart-footnote">Original readings; gaps over 7 days are not connected. {rows.length - allPoints.length > 0 && `${rows.length - allPoints.length} readings could not be plotted; see the readings list.`}</p></> : <p className="muted">These readings are not numeric. Inspect the recorded values below.</p>}
    <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide readings' : `Inspect ${rows.length} readings and sources`}</button>
    {expanded && <><div className="table-wrap"><table className="clinical-table"><caption className="sr-only">{name} readings</caption><thead><tr><th scope="col">Date / time</th><th scope="col">Value</th><th scope="col">Episode</th><th scope="col">Source</th></tr></thead><tbody>{[...ordered].reverse().slice(current * 25, current * 25 + 25).map((row) => <tr key={row.id}><td>{formatDateTime(row.dateTime)}</td><td>{row.value} {row.unit}</td><td>{episodeText(row.episodeIds, episodes)}</td><td><button type="button" className="source-badge" onClick={() => onSource(row.id)} aria-label={`View ${name} source at ${formatDateTime(row.dateTime)}`}>Record</button></td></tr>)}</tbody></table></div><Pagination page={current} count={ordered.length} size={25} onChange={setPage} label="readings" /></>}
  </figure>;
}

export default function Vitals({ readings = [], episodes, onSource }) {
  const { charts, other } = useMemo(() => groupVitals(readings), [readings]);
  if (!charts.length && !other.length) return <div className="vitals-section"><p className="empty-state">No vital readings returned for this view.</p></div>;
  return <div className="vitals-section">
    {!!charts.length && <div className="vitals-grid">{charts.map((group) => <VitalChart key={group.key} rows={group.rows} episodes={episodes} onSource={onSource} />)}</div>}
    {!!other.length && <div className="table-wrap vitals-other"><table className="clinical-table"><caption className="sr-only">Other measurements</caption>
      <thead><tr><th scope="col">Other measurements</th><th scope="col">Latest</th><th scope="col">Recorded</th><th scope="col">Readings</th></tr></thead>
      <tbody>{other.map((group) => { const latest = [...group.rows].sort((a, b) => String(b.dateTime || '').localeCompare(String(a.dateTime || '')))[0];
        return <tr key={group.key}><td><strong>{clinicalName(latest.name)}</strong></td><td>{latest.value} {latest.unit}</td><td>{formatDateTime(latest.dateTime)}</td><td>{group.rows.length}</td></tr>; })}</tbody></table></div>}
  </div>;
}
