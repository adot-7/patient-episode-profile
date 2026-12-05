import React, { useMemo, useState } from 'react';
import { shortDate, shortTimestamp } from './profileData.js';
import { prepareLabSeries, envelopeSample, nearestPointIndex } from './chartData.js';
import { formatUnitExponent } from './displayData.js';

export default function LabTrendChart({ readings, testName, episodeNumbers = new Map() }) {
  const all = useMemo(() => prepareLabSeries(readings, testName), [readings, testName]);
  const units = useMemo(() => [...new Set(all.map((point) => point.unit || ''))], [all]);
  const [selectedUnit, setUnit] = useState(null);
  const unit = units.includes(selectedUnit) ? selectedUnit : all.at(-1)?.unit || '';
  const [range, setRange] = useState('all');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [hoveredIndex, setHoveredIndex] = useState(null);
  const [showTable, setShowTable] = useState(false); const [page, setPage] = useState(0);
  const series = useMemo(() => all.filter((point) => (point.unit || '') === unit), [all, unit]);
  const points = useMemo(() => {
    const latest = series.at(-1)?.time || 0;
    const lower = range === 'custom' ? from ? new Date(`${from}T00:00:00`).getTime() : -Infinity : range === 'all' ? -Infinity : latest - Number(range) * 86400000;
    const upper = range === 'custom' && to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
    return series.filter((point) => point.time >= lower && point.time <= upper);
  }, [series, range, from, to]);
  const sampled = useMemo(() => envelopeSample(points, 200), [points]);
  const bounds = useMemo(() => {
    let low = Infinity; let high = -Infinity;
    for (const point of points) { low = Math.min(low, point.value); high = Math.max(high, point.value); }
    const spread = high - low || Math.max(Math.abs(high) * .1, 1);
    return { low, high, min: low >= 0 ? Math.max(0, low - spread * .12) : low - spread * .12, max: high + spread * .12 };
  }, [points]);
  if (!all.length) return null;
  const width = 600; const height = 230; const left = 50; const right = 20; const top = 20; const bottom = 45;
  const start = points[0]?.time || 0; const end = points.at(-1)?.time || start;
  const x = (time) => end === start ? (width + left - right) / 2 : left + (time - start) / (end - start) * (width - left - right);
  const y = (value) => top + (bounds.max - value) / (bounds.max - bounds.min) * (height - top - bottom);
  const activeIndex = hoveredIndex === null ? -1 : Math.min(hoveredIndex, points.length - 1);
  const active = points[activeIndex];
  const path = sampled.map((point, index) => `${index === 0 || point.time - sampled[index - 1].time > 7 * 86400000 ? 'M' : 'L'}${x(point.time)},${y(point.value)}`).join(' ');
  const reset = () => { setHoveredIndex(null); setPage(0); };
  const rows = showTable ? points.slice().reverse().slice(page * 50, (page + 1) * 50) : [];
  const unitLabel = formatUnitExponent(unit);
  const readingLabel = (point) => `${point.displayValue}${unit ? ` ${unitLabel}` : ''}`;
  const context = (point) => [point.referenceRange && `Reference ${formatUnitExponent(point.referenceRange)}`, point.flag && `Source flag: ${point.flag}`].filter(Boolean).join(' · ');
  return <figure className="lab-trend-chart vital-chart">
    <figcaption><strong>{testName}</strong><span>{points.length.toLocaleString()} results in view{unit ? ` · ${unitLabel}` : ' · unit not supplied'}</span></figcaption>
    <div className="chart-controls"><label>Range <select aria-label={`${testName} time range`} value={range} onChange={(event) => { setRange(event.target.value); reset(); }}><option value="all">All recorded dates</option><option value="1">Last 24 recorded hours</option><option value="7">Last 7 recorded days</option><option value="30">Last 30 recorded days</option><option value="custom">Custom dates</option></select></label>{units.length > 1 && <label>Unit <select aria-label={`${testName} unit`} value={unit} onChange={(event) => { setUnit(event.target.value); reset(); }}>{units.map((value) => <option key={value} value={value}>{formatUnitExponent(value) || 'Not supplied'}</option>)}</select></label>}</div>
    {range === 'custom' && <div className="chart-controls"><label>From <input aria-label={`${testName} from date`} type="date" value={from} onChange={(event) => { setFrom(event.target.value); reset(); }} /></label><label>To <input aria-label={`${testName} to date`} type="date" value={to} onChange={(event) => { setTo(event.target.value); reset(); }} /></label></div>}
    {points.length ? <>
      <p className="chart-latest">Latest in view: <b>{readingLabel(points.at(-1))}</b> · {shortTimestamp(points.at(-1).dateTime)}{context(points.at(-1)) ? ` · ${context(points.at(-1))}` : ''}</p>
      <p className="chart-density-note">Recorded range {bounds.low}–{bounds.high}{unit ? ` ${unitLabel}` : ''}. {sampled.length < points.length ? `${sampled.length} original points shown, preserving time-bucket minima/maxima; inspect the full table for every result. ` : ''}Hover or use arrow keys to inspect results. Gaps over 7 days are not connected. Source flags and reference ranges are shown as recorded, not recalculated.</p>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${testName}: ${points.length} results, ${sampled.length} displayed points`}>
        {[0, 1, 2].map((step) => { const value = bounds.max - (bounds.max - bounds.min) * step / 2; return <g key={step}><line x1={left} x2={width - right} y1={y(value)} y2={y(value)} className="chart-grid" /><text x={left - 8} y={y(value) + 4} textAnchor="end" className="chart-axis-label">{Number(value.toFixed(1))}</text></g>; })}
        <path d={path} className="lab-chart-line" />
        {sampled.map((point, index) => <circle key={`${point.time}-${point.episodeId}-${index}`} cx={x(point.time)} cy={y(point.value)} r={points.length > 200 ? 1.5 : 2.5} className="lab-chart-point"><title>{`${readingLabel(point)} · ${shortTimestamp(point.dateTime)} · Episode ${episodeNumbers.get(point.episodeId) || '?'}${context(point) ? ` · ${context(point)}` : ''}`}</title></circle>)}
        {[...new Set([start, Math.round((start + end) / 2), end])].map((time, index, times) => <text key={time} x={x(time)} y={height - 16} textAnchor={times.length === 1 ? 'middle' : index === 0 ? 'start' : index === times.length - 1 ? 'end' : 'middle'} className="chart-date-label">{shortDate(new Date(time).toString())}</text>)}
        <rect className="chart-interaction" x={left} y={top} width={width - left - right} height={height - top - bottom} fill="transparent" tabIndex="0" role="slider" aria-label={`${testName} result selector`} aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={activeIndex >= 0 ? activeIndex + 1 : points.length} aria-valuetext={active ? `${readingLabel(active)} ${shortTimestamp(active.dateTime)} ${context(active)}` : 'Use arrow keys to inspect results'} onMouseMove={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)); setHoveredIndex(nearestPointIndex(points, start + fraction * (end - start))); }} onMouseLeave={() => setHoveredIndex(null)} onFocus={() => setHoveredIndex(points.length - 1)} onBlur={() => setHoveredIndex(null)} onKeyDown={(event) => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const index = event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : Math.max(0, Math.min(points.length - 1, (activeIndex < 0 ? points.length - 1 : activeIndex) + (event.key === 'ArrowLeft' ? -1 : 1))); setHoveredIndex(index); }} />
        {active && <g className="chart-tooltip" pointerEvents="none"><line x1={x(active.time)} x2={x(active.time)} y1={top} y2={height - bottom} className="chart-crosshair" /><circle cx={x(active.time)} cy={y(active.value)} r="4" className="lab-chart-point" /><g transform={`translate(${Math.max(left, Math.min(width - right - 270, x(active.time) - 135))}, ${Math.max(2, y(active.value) - 66)})`}><rect width="270" height="58" className="chart-tooltip-box" /><text x="7" y="15" className="chart-tooltip-value">{readingLabel(active)}</text><text x="7" y="31" className="chart-tooltip-meta">{shortTimestamp(active.dateTime)} · Episode {episodeNumbers.get(active.episodeId) || '?'}</text><text x="7" y="46" className="chart-tooltip-meta">{context(active).slice(0, 48)}</text></g></g>}
      </svg>
      <button className="text-link" type="button" aria-expanded={showTable} onClick={() => { setShowTable(!showTable); setPage(0); }}>{showTable ? 'Hide results' : `Inspect all ${points.length.toLocaleString()} results`}</button>
      {showTable && <div className="chart-readings"><div className="table-wrap"><table className="clinical-table"><thead><tr><th>Timestamp</th><th>Value</th><th>Reference / flag</th><th>Episode</th></tr></thead><tbody>{rows.map((point, index) => <tr key={index}><td>{shortTimestamp(point.dateTime)}</td><td>{readingLabel(point)}</td><td>{context(point) || 'Not supplied'}</td><td>Episode {episodeNumbers.get(point.episodeId) || '?'}</td></tr>)}</tbody></table></div><div className="chart-controls"><button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.ceil(points.length / 50)}</span><button type="button" disabled={(page + 1) * 50 >= points.length} onClick={() => setPage(page + 1)}>Next</button></div></div>}
    </> : <p className="empty-state">No results in this date range.</p>}
  </figure>;
}
