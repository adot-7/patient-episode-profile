import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { clinicalName, formatDate, formatDateTime, truncateLabel, withoutCodes } from './format.js';
import { envelopeSample, groupVitals } from './vitalSampling.js';
import { activeMedicationsAt, defaultSelection, episodeSpan, recentRange, latestStatus, numericVital, nearestReadings, outsideTypical, selectMedicationLanes, timelineDiagnoses, timelineItems, timelineRange, timelineTime, timeScale, typicalRange, vitalPlotPoints } from './timeline.js';
import { InspectReadings, OtherMeasurements } from './Vitals.jsx';

const iso = (time) => new Date(time).toISOString();
const dateLabel = (time) => Number.isFinite(time) ? formatDate(iso(time)) : 'Date not recorded';
const inRange = (time, range) => Number.isFinite(time) && time >= range.start && time <= range.end;
const activate = (action) => ({ role: 'button', tabIndex: 0, onClick: action, onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); action(); } } });

function LaneTable({ title, headers = ['Name', 'Date', 'Detail'], rows }) {
  return <table className="sr-only"><caption>{title} — timeline text alternative</caption><thead><tr>{headers.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, column) => column === 0 ? <th scope="row" key={column}>{value}</th> : <td key={column}>{value}</td>)}</tr>)}</tbody></table>;
}

const VitalLane = React.memo(function VitalLane({ group, top, width, x, range, onSource }) {
  const { points, unit } = useMemo(() => vitalPlotPoints(group), [group]);
  const visible = points.filter((point) => inRange(point.time, range));
  const series = [0, 1].map((component) => envelopeSample(visible.filter((point) => point.values.length > component).map((point) => ({ ...point, value: point.values[component] })), 160));
  const latest = [...group.rows].sort((a, b) => timelineTime(a.dateTime || a.date) - timelineTime(b.dateTime || b.date)).at(-1);
  const latestValues = numericVital(latest?.value, group.key);
  const latestText = latestValues.length ? (latestValues.some((value, component) => latestStatus(group.key, latest?.unit || unit, value, component) === 'outside') ? 'outside' : latestStatus(group.key, latest?.unit || unit, latestValues[0], 0)) : null;
  const bands = [0, 1].slice(0, group.key === 'blood pressure' ? 2 : 1).map((component) => typicalRange(group.key, unit, points.at(-1)?.values[0], component));
  const values = [...visible.flatMap((point) => point.values), ...bands.filter(Boolean).flat()];
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 1;
  const pad = (high - low || 1) * .15;
  const y = (value) => top + 72 - (value - low + pad) / (high - low + 2 * pad) * 60;
  return <g className="timeline-vital-lane">
    <text x="8" y={top + 19} className="lane-label">{clinicalName(group.key)}</text><text x="8" y={top + 39} className="lane-latest">{latest?.value} {latest?.unit || unit}</text>{latestText && <text x="8" y={top + 56} className={`lane-meta ${latestText === 'outside' ? 'latest-outside' : ''}`}>{latestText === 'outside' ? 'Latest outside typical range' : 'Latest within typical range'}</text>}
    <line x1="150" x2={width - 12} y1={top + 82} y2={top + 82} className="timeline-grid" />
    {bands.map((band, component) => band && <g key={component}><rect x="150" y={y(band[1])} width={width - 162} height={Math.max(1, y(band[0]) - y(band[1]))} className={`typical-band band-${component}`} /><text x={width - 16} y={y(band[1]) + 10} textAnchor="end" className="band-label">{band.join('–')}{component === 1 ? ' diastolic' : ''} {unit}</text></g>)}
    {!visible.length && <text x="160" y={top + 45} className="lane-meta">No numeric readings in this range</text>}
    {series.map((sample, component) => <g key={component} className={component ? 'timeline-secondary' : 'timeline-primary'}>
      <path d={sample.map((point, index) => `${!index || point.time - sample[index - 1].time > 7 * 86400000 ? 'M' : 'L'}${x(point.time)},${y(point.value)}`).join(' ')} className="timeline-vital-line" />
      {sample.map((point) => <circle key={point.id} cx={x(point.time)} cy={y(point.value)} r="3" className={outsideTypical(group.key, unit, point.value, component) ? 'out-of-range' : ''} {...activate(() => onSource(point.id))} aria-label={`${clinicalName(group.key)} ${point.value} ${unit}, ${formatDateTime(point.dateTime || point.date)}. View source.`}><title>{`${component === 1 ? 'Diastolic: ' : group.key === 'blood pressure' ? 'Systolic: ' : ''}${point.value} ${unit} · ${formatDateTime(point.dateTime || point.date)}`}</title></circle>)}
    </g>)}
  </g>;
});

export default function Timeline({ record, profile, view, episodeId, factsById = new Map(), onSource }) {
  const container = useRef(null);
  const [width, setWidth] = useState(800);
  const [selection, setSelection] = useState(null);
  const [showMeds, setShowMeds] = useState(false);
  const [hover, setHover] = useState(null);
  const svgId = useId().replaceAll(':', '');
  const episodes = record?.episodes || [];
  const items = useMemo(() => timelineItems(record || {}, profile || {}), [record, profile]);
  const allRange = useMemo(() => timelineRange(items), [items]);
  const recent = useMemo(() => recentRange(allRange, episodes, items), [allRange, episodes, items]);
  const chosen = selection ?? defaultSelection(allRange, episodeId, recent);
  const selectedEpisode = episodes.find((episode) => episode.id === chosen);
  const range = useMemo(() => chosen === 'recent' && recent ? { start: recent.start, end: recent.end } : timelineRange(items, selectedEpisode, chosen === 'last14' ? 14 : 0), [items, selectedEpisode, chosen, recent]);
  useEffect(() => { setSelection(null); setHover(null); }, [episodeId]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(360, element.getBoundingClientRect().width || 800));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Range buttons operate locally; the episode rail still controls the clinical record view.
  const scopeId = selectedEpisode?.id || (['all', 'last14', 'recent'].includes(chosen) ? null : episodeId);
  const medications = useMemo(() => selectMedicationLanes(profile?.sections?.medications || view.medications, profile?.clinicalMap, factsById, scopeId, allRange?.end), [profile, view.medications, factsById, scopeId, allRange]);
  const diagnoses = useMemo(() => timelineDiagnoses(profile?.clinicalMap, profile?.sections?.diagnoses || view.diagnoses, scopeId), [profile, view.diagnoses, scopeId]);
  const datedVitals = useMemo(() => (record?.vitals || view.vitals).filter((row) => (!scopeId || row.episodeIds?.includes(scopeId)) && range && inRange(timelineTime(row.dateTime || row.date), range)), [record, view.vitals, scopeId, range]);
  const groups = useMemo(() => groupVitals(datedVitals), [datedVitals]);
  const events = useMemo(() => [...factsById.values()].filter((fact) => (fact.source?.type === 'note' || fact.origin === 'note') && ['allergy', 'reaction', 'assessment', 'score', 'symptom'].includes(fact.category || fact.kind)
    && (!scopeId || fact.episodeIds?.includes(scopeId)) && range && inRange(timelineTime(fact.date || fact.dateTime), range)), [factsById, scopeId, range]);
  const datedMeds = medications.filter((med) => med.segments.some((segment) => Number.isFinite(segment.start)));
  const undatedMeds = medications.filter((med) => !datedMeds.includes(med));
  const visibleMeds = showMeds ? datedMeds : datedMeds.slice(0, 15);
  const plottedEpisodes = episodes.map((episode) => ({ ...episode, span: episodeSpan(episode, items) })).filter((episode) => episode.span && range && episode.span.start <= range.end && episode.span.end >= range.start);
  const episodeTop = 34;
  const diagnosisTop = episodeTop + Math.max(1, plottedEpisodes.length) * 24 + 24;
  const medTop = diagnosisTop + Math.max(1, diagnoses.length) * 23 + 30;
  const eventTop = medTop + Math.max(1, visibleMeds.length) * 32 + 30;
  const vitalTop = eventTop + 68;
  const height = vitalTop + groups.charts.length * 90 + 34;
  const x = useMemo(() => range ? timeScale(range, 150, width - 12) : () => 150, [range, width]);
  const clipX = (time) => Math.max(150, Math.min(width - 12, x(time)));
  const chooseRange = (id) => { setSelection(id); setHover(null); };
  function move(event) {
    if (!range) return;
    const box = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * width;
    if (px < 150) { setHover(null); return; }
    setHover({ time: x.invert(Math.min(width - 12, px)), y: Math.max(0, (event.clientY - box.top) / box.height * height) });
  }
  return <div className="timeline" ref={container}>
    <div className="timeline-ranges" role="group" aria-label="Timeline range"><button type="button" aria-pressed={chosen === 'all'} onClick={() => chooseRange('all')}>All</button>{episodes.map((episode) => {
      const span = episodeSpan(episode, items);
      return <button type="button" key={episode.id} aria-pressed={chosen === episode.id} onClick={() => chooseRange(episode.id)}>E{episode.number} · {span ? `${dateLabel(span.start).replace(/ \d{4}$/, '')}–${dateLabel(span.end).replace(/ \d{4}$/, '')}` : 'Undated'}</button>;
    })}{recent && <button type="button" aria-pressed={chosen === 'recent'} onClick={() => chooseRange('recent')}>Since E{recent.episode.number} admission</button>}<button type="button" aria-pressed={chosen === 'last14'} onClick={() => chooseRange('last14')}>Last 14 days of data</button></div>
    <p className="muted timeline-key">Active <span className="key-active">━</span> · Held <span className="key-held">━</span> · Stopped <span className="key-stopped">━</span> · Note <span>┄</span> · Pending <span>▨</span> · Single event ●</p>
    <p className="muted timeline-key">Shading: typical adult range, not patient-specific. Red points fall outside it. BP: systolic solid, diastolic dashed. Gaps over 7 days are not connected.</p>
    {!range ? <p className="empty-state">No dated items returned for this view.</p> : <>
      <p className="muted timeline-key">{dateLabel(range.start)} – {dateLabel(range.end)}{selectedEpisode ? ' · Episode span ±1 day' : ''}. Hover or use the time cursor to compare lanes.</p>
      <label className="timeline-cursor">Time cursor<input type="range" min={range.start} max={range.end} step={Math.max(1, Math.round((range.end - range.start) / 1000))} value={hover?.time ?? range.start} aria-valuetext={formatDateTime(iso(hover?.time ?? range.start))} onChange={(event) => setHover({ time: Number(event.target.value), y: 34 })} onBlur={() => setHover(null)} /></label>
      <div className="timeline-drawing" onMouseLeave={() => setHover(null)}>
        <svg className="timeline-svg" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Shared timeline of episodes, diagnoses, medications, note events and vital trends" onMouseMove={move}>
          <defs><pattern id={`${svgId}-pending`} width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#f2f4f7" /><path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke="#aab4c0" strokeWidth="1" /></pattern><clipPath id={`${svgId}-plot`}><rect x="150" y="0" width={width - 162} height={height} /></clipPath><clipPath id={`${svgId}-labels`}><rect width="142" height={height} /></clipPath></defs>
          {[0, .25, .5, .75, 1].map((fraction) => { const time = range.start + (range.end - range.start) * fraction; return <g key={fraction}><line x1={x(time)} x2={x(time)} y1="27" y2={height - 24} className="timeline-grid" /><text x={x(time)} y="16" textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'} className="lane-meta">{dateLabel(time).replace(/ \d{4}$/, '')}</text></g>; })}
          <text x="8" y={episodeTop - 6} className="lane-heading">Episodes</text>
          {plottedEpisodes.map((episode, index) => <g key={episode.id} {...activate(() => chooseRange(episode.id))} aria-label={`Select E${episode.number} range`} className="timeline-clickable"><text x="8" y={episodeTop + index * 24 + 15} className="lane-meta">E{episode.number} · {episode.visitType === 'inpatient' ? 'Inpatient' : 'Visit'}</text>{episode.visitType === 'inpatient' ? <rect x={clipX(episode.span.start)} y={episodeTop + index * 24} width={Math.max(3, clipX(episode.span.end) - clipX(episode.span.start))} height="20" className="episode-band" /> : <line x1={clipX(episode.span.start)} x2={clipX(episode.span.start)} y1={episodeTop + index * 24} y2={episodeTop + index * 24 + 20} className="episode-marker" />}<text x={Math.min(width - 28, clipX(episode.span.start) + 5)} y={episodeTop + index * 24 + 14} className="lane-meta">E{episode.number}</text><title>{`E${episode.number} · ${dateLabel(episode.span.start)}–${dateLabel(episode.span.end)} · Select range`}</title></g>)}
          <text x="8" y={diagnosisTop - 6} className="lane-heading">Diagnoses</text>
          {diagnoses.map((dx, index) => { const time = timelineTime(dx.firstDate); return <g key={dx.id}><text x="8" y={diagnosisTop + index * 23 + 14} className="lane-meta" clipPath={`url(#${svgId}-labels)`}>{truncateLabel(clinicalName(dx.name), 22)}<title>{clinicalName(dx.name)}</title></text>{inRange(time, range) && <g {...activate(() => onSource(dx.factIds?.[0]))} aria-label={`${clinicalName(dx.name)} · ${dateLabel(time)}. View source.`}><path d={`M${x(time)} ${diagnosisTop + index * 23 + 3}l5 5-5 5-5-5z`} className={dx.primary ? 'diagnosis-primary' : 'diagnosis-marker'} /><title>{`${clinicalName(dx.name)} · ${dateLabel(time)}`}</title></g>}</g>; })}
          {!diagnoses.length && <text x="160" y={diagnosisTop + 15} className="lane-meta">No diagnoses returned</text>}
          <text x="8" y={medTop - 6} className="lane-heading">Medications</text>
          {visibleMeds.map((med, index) => <g key={med.key}><text x="8" y={medTop + index * 32 + 17} className="lane-meta" clipPath={`url(#${svgId}-labels)`}>{truncateLabel(clinicalName(med.name), 21)}<title>{med.name}</title></text><g clipPath={`url(#${svgId}-plot)`}>{med.segments.map((segment, part) => {
            if (!Number.isFinite(segment.start) || segment.end < range.start || segment.start > range.end) return null;
            const top = medTop + index * 32;
            const label = `${clinicalName(med.name)}${med.diagnoses.length ? ` for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}`;
            const statusClass = ['HOLD', 'HELD'].includes(segment.status) ? 'med-held' : ['STOPPED', 'DISCONTINUED', 'EXPIRED'].includes(segment.status) ? 'med-stopped' : segment.active ? 'med-active' : 'med-other';
            const pending = ['UNRELEASED', 'PENDING'].includes(segment.status);
            return <g key={`${segment.id}-${part}`} {...activate(() => onSource(segment.id))} aria-label={`${label}, ${segment.status}, ${dateLabel(segment.start)} to ${dateLabel(segment.end)}. View source.`} className={`timeline-clickable ${statusClass} ${segment.note ? 'med-note' : ''}`}>
              {segment.end === segment.start && segment.note && !pending ? <circle cx={x(segment.start)} cy={top + 12} r="5" /> : <rect x={clipX(segment.start)} y={top + 2} width={Math.max(7, clipX(segment.end) - clipX(segment.start))} height="21" rx="2" style={pending ? { fill: `url(#${svgId}-pending)` } : undefined} />}
              {part === med.segments.findIndex((item) => Number.isFinite(item.start) && item.end >= range.start && item.start <= range.end) && (width - clipX(segment.start) > 220 ? <text x={clipX(segment.start) + 9} y={top + 16} className="med-bar-label">{truncateLabel(label, Math.floor((width - clipX(segment.start) - 22) / 6))}<title>{label}</title></text> : <text x={clipX(segment.start) - 6} y={top + 16} textAnchor="end" className="med-bar-label outside">{truncateLabel(label, 48)}<title>{label}</title></text>)}<title>{`${label} · ${segment.status} · ${dateLabel(segment.start)}–${dateLabel(segment.end)}${segment.note ? ' · from note' : ''}`}</title>
            </g>;
          })}</g>{med.segments.every((segment) => !Number.isFinite(segment.start)) && <text x="160" y={medTop + index * 32 + 17} className="lane-meta" {...activate(() => onSource(med.factIds[0]))}>Undated · {(med.statuses || []).join(', ') || 'order'} · View source</text>}</g>)}
          {!visibleMeds.length && <text x="160" y={medTop + 17} className="lane-meta">No qualifying medications returned</text>}
          {datedMeds.length > 15 && <g {...activate(() => setShowMeds(!showMeds))} aria-label={showMeds ? 'Show fewer medications' : `Show ${datedMeds.length - 15} more medications`} className="timeline-clickable"><rect x="150" y={medTop + visibleMeds.length * 32 + 1} width="170" height="22" fill="#f1f6fa" rx="2" /><text x="158" y={medTop + visibleMeds.length * 32 + 16} className="lane-meta">{showMeds ? 'Show fewer medications' : `Show ${datedMeds.length - 15} more`}</text></g>}
          <text x="8" y={eventTop - 4} className="lane-heading">Events from notes</text>
          {events.map((event, index) => { const category = event.category || event.kind; return <circle key={event.id} cx={x(timelineTime(event.date || event.dateTime))} cy={eventTop + 12 + index % 3 * 12} r="4" className={`note-event ${['allergy', 'reaction'].includes(category) ? 'event-allergy' : ['assessment', 'score'].includes(category) ? 'event-assessment' : 'event-symptom'}`} {...activate(() => onSource(event.id))} aria-label={`${event.name}: ${event.detail || ''}. View source.`}><title>{`${event.name} · ${event.detail || ''} · ${formatDate(event.date || event.dateTime)}`}</title></circle>; })}
          {!events.length && <text x="160" y={eventTop + 17} className="lane-meta">No dated note events returned</text>}
          {groups.charts.map((group, index) => <VitalLane key={group.key} group={group} top={vitalTop + index * 90} width={width} x={x} range={range} onSource={onSource} />)}
          {hover && <line x1={x(hover.time)} x2={x(hover.time)} y1="23" y2={height - 20} className="timeline-crosshair" />}
          <text x="150" y={height - 3} className="lane-meta">{dateLabel(range.start)}</text><text x={width - 12} y={height - 3} textAnchor="end" className="lane-meta">{dateLabel(range.end)}</text>
        </svg>
        {hover && <div className="timeline-readout" role="status" style={{ top: Math.min(height - 140, hover.y + 18), left: Math.max(150, Math.min(width - 310, x(hover.time) - 140)) }}><strong>{formatDateTime(iso(hover.time))}</strong>{nearestReadings(groups.charts, hover.time).map((group) => <p key={group.key}>{clinicalName(group.key)}: <b>{group.nearest.value} {group.nearest.unit}</b><small>Nearest: {formatDateTime(group.nearest.dateTime || group.nearest.date)}</small></p>)}<p>Medications active then: {activeMedicationsAt(medications, hover.time).map((med) => clinicalName(med.name)).join(', ') || 'None documented'}</p></div>}
      </div>
      {undatedMeds.length > 0 && <p className="muted timeline-key">Not on the timeline (no date in the record): {undatedMeds.map((med, index) => <React.Fragment key={med.key}>{index ? ', ' : ''}<button type="button" className="link-button" onClick={() => onSource(med.factIds[0])}>{clinicalName(med.name)}</button>{med.diagnoses.length ? ` for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}{med.statuses?.length ? ` (${med.statuses.join(', ').toLowerCase()})` : ''}</React.Fragment>)}.</p>}
      <LaneTable title="Episodes" rows={plottedEpisodes.map((episode) => [`E${episode.number}`, `${dateLabel(episode.span.start)}–${dateLabel(episode.span.end)}`, episode.visitType])} />
      <LaneTable title="Diagnoses" rows={diagnoses.map((dx) => [clinicalName(dx.name), formatDate(dx.firstDate), dx.primary ? 'Primary' : ''])} />
      {visibleMeds.map((med) => <LaneTable key={med.key} title={`Medication: ${med.name}`} rows={med.segments.map((segment) => [med.name, `${dateLabel(segment.start)}–${dateLabel(segment.end)}`, `${segment.status}${segment.note ? ' · Note' : ''}${med.diagnoses.length ? ` · for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}`])} />)}
      <LaneTable title="Events from notes" rows={events.map((event) => [event.name, formatDate(event.date || event.dateTime), event.detail])} />
      {groups.charts.map((group) => <LaneTable key={group.key} title={clinicalName(group.key)} rows={group.rows.map((row) => [row.name, formatDateTime(row.dateTime || row.date), `${row.value} ${row.unit}`])} />)}
    </>}
    {!groups.charts.length && <p className="empty-state">No vital readings returned for this view.</p>}
    {groups.charts.map((group) => <InspectReadings key={group.key} group={group} episodes={episodes} onSource={onSource} />)}
    <OtherMeasurements groups={groups.other} />
  </div>;
}
