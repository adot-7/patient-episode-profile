import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { clinicalName, formatDate, formatDateTime, statusLabel, truncateLabel, withoutCodes } from './format.js';
import { envelopeSample, groupVitals } from './vitalSampling.js';
import { medicationReadingsAt, diagnosisTreatmentRows, otherMedicationLanes, stackTreatmentSegments, timelineLayout, defaultSelection, episodeSpan, recentRange, latestStatus, numericVital, nearestReadings, outsideTypical, selectMedicationLanes, timelineDiagnoses, timelineItems, timelineRange, timelineTime, timeScale, typicalRange, vitalPlotPoints } from './timeline.js';
import { InspectReadings } from './Vitals.jsx';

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
  const y = (value) => top + 46 - (value - low + pad) / (high - low + 2 * pad) * 38;
  return <g className="timeline-vital-lane">
    <text x="8" y={top + 14} className="lane-label">{clinicalName(group.key)}</text><text x="8" y={top + 29} className="lane-latest">{latest?.value} {latest?.unit || unit}</text>{latestText && <text x="8" y={top + 43} className={`lane-meta ${latestText === 'outside' ? 'latest-outside' : ''}`}>{latestText === 'outside' ? 'Outside typical adult range' : 'Within typical adult range'}</text>}
    <line x1="150" x2={width - 12} y1={top + 54} y2={top + 54} className="timeline-grid" />
    {bands.map((band, component) => band && <g key={component}><rect x="150" y={y(band[1])} width={width - 162} height={Math.max(1, y(band[0]) - y(band[1]))} className={`typical-band band-${component}`} /><text x={width - 16} y={y(band[1]) + 10} textAnchor="end" className="band-label">{band.join('–')}{component === 1 ? ' diastolic' : ''} {unit}</text></g>)}
    {!visible.length && <text x="160" y={top + 45} className="lane-meta">No numeric readings in this range</text>}
    {series.map((sample, component) => <g key={component} className={component ? 'timeline-secondary' : 'timeline-primary'}>
      <path d={sample.map((point, index) => `${!index || point.time - sample[index - 1].time > 7 * 86400000 ? 'M' : 'L'}${x(point.time)},${y(point.value)}`).join(' ')} className="timeline-vital-line" />
      {sample.map((point) => <circle key={point.id} cx={x(point.time)} cy={y(point.value)} r="3" className={outsideTypical(group.key, unit, point.value, component) ? 'out-of-range' : ''} {...activate(() => onSource(point.id))} aria-label={`${component === 1 ? 'Diastolic blood pressure' : group.key === 'blood pressure' ? 'Systolic blood pressure' : clinicalName(group.key)} ${point.value} ${unit}, ${formatDateTime(point.dateTime || point.date)}. View source.`}><title>{`${component === 1 ? 'Diastolic: ' : group.key === 'blood pressure' ? 'Systolic: ' : ''}${point.value} ${unit} · ${formatDateTime(point.dateTime || point.date)}`}</title></circle>)}
    </g>)}
  </g>;
});

export default function Timeline({ record, profile, view, episodeId, factsById = new Map(), onSource }) {
  const container = useRef(null);
  const [width, setWidth] = useState(800);
  const [selection, setSelection] = useState(null);
  const [showDiagnoses, setShowDiagnoses] = useState(false);
  const [showOther, setShowOther] = useState(false);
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
  const scopedVitals = useMemo(() => (record?.vitals || view.vitals).filter((row) => !scopeId || row.episodeIds?.includes(scopeId)), [record, view.vitals, scopeId]);
  const datedVitals = useMemo(() => scopedVitals.filter((row) => range && inRange(timelineTime(row.dateTime || row.date), range)), [scopedVitals, range]);
  const groups = useMemo(() => groupVitals(datedVitals), [datedVitals]);
  const inspectorGroups = useMemo(() => groupVitals(scopedVitals), [scopedVitals]);
  const events = useMemo(() => [...factsById.values()].filter((fact) => ((fact.source?.type === 'note' || fact.origin === 'note') && ['allergy', 'reaction', 'assessment', 'score', 'symptom'].includes(fact.category || fact.kind) || fact.category === 'lab_result' && fact.reportId)
    && (!scopeId || fact.episodeIds?.includes(scopeId)) && range && inRange(timelineTime(fact.dateTime || fact.date), range)).filter((fact, index, items) => !fact.reportId || items.findIndex((item) => item.reportId === fact.reportId) === index), [factsById, scopeId, range]);
  const datedMeds = medications.filter((med) => med.segments.some((segment) => Number.isFinite(segment.start)));
  const undatedMeds = medications.filter((med) => !datedMeds.includes(med));
  const diagnosisRows = diagnosisTreatmentRows(diagnoses, medications);
  const visibleDiagnoses = showDiagnoses ? diagnosisRows : diagnosisRows.slice(0, 8);
  const otherMeds = otherMedicationLanes(datedMeds);
  const plottedEpisodes = episodes.map((episode) => ({ ...episode, span: episodeSpan(episode, items) })).filter((episode) => episode.span && range && episode.span.start <= range.end && episode.span.end >= range.start);
  const { episodeHeader, episodeTop, problemHeader, diagnosisTop, toggleTop, otherTop, eventHeader, eventTop, vitalHeader, vitalTop, height } = timelineLayout(visibleDiagnoses.length, groups.charts.length, { more: diagnosisRows.length > 8, otherCount: otherMeds.length, expandedOther: showOther });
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
  function groupBand(label, top, end, rowHeight, rowStart = top + 18) {
    return <g key={label} className="timeline-lane-group">{label === 'Episodes' && <title>Inpatient: shaded band. Outpatient: tick. Select an Episode to focus its range.</title>}<rect width={width} y={top} height="18" className="lane-group-header" /><text x="8" y={top + 12} className="lane-heading">{label}</text>
      {Array.from({ length: Math.ceil((end - rowStart) / rowHeight) }, (_, index) => <rect key={index} x="0" y={rowStart + index * rowHeight} width={width} height={Math.min(rowHeight, end - rowStart - index * rowHeight)} className={index % 2 ? 'lane-stripe' : 'lane-plain'} />)}
      <line x1="0" x2={width} y1={end} y2={end} className="lane-divider" /></g>;
  }
  function medicineBars(meds, top) {
    return <g clipPath={`url(#${svgId}-plot)`}>{stackTreatmentSegments(meds, range).map(({ med, segment, track }, index) => {
      const label = `${clinicalName(med.name)}${med.diagnoses.length ? ` for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}`;
      const status = statusLabel(segment.status);
      const statusClass = ['HOLD', 'HELD'].includes(segment.status) ? 'med-held' : ['STOPPED', 'DISCONTINUED', 'EXPIRED'].includes(segment.status) ? 'med-stopped' : segment.active ? 'med-active' : 'med-other';
      const notReleased = ['UNRELEASED', 'PENDING'].includes(segment.status);
      const barWidth = Math.max(7, clipX(segment.end) - clipX(segment.start));
      const barTop = top + track * 7;
      return <g key={`${med.key}-${segment.id}-${index}`} {...activate(() => onSource(segment.id))} aria-label={`${label}, ${status}, ${dateLabel(segment.start)} to ${dateLabel(segment.end)}. View source.`} className={`timeline-clickable ${statusClass} ${segment.note ? 'med-note' : ''}`}>
        {segment.singleEvent ? <circle cx={clipX(segment.start)} cy={barTop + 4} r="4" /> : <rect x={clipX(segment.start)} y={barTop} width={barWidth} height="8" rx="1" style={notReleased ? { fill: `url(#${svgId}-not-released)` } : undefined} />}
        {barWidth > label.length * 4.5 + 12 && <text x={clipX(segment.start) + 4} y={barTop + 7} className="med-bar-label">{label}</text>}
        <title>{`${label} · ${status} · ${dateLabel(segment.start)}–${dateLabel(segment.end)}${segment.note ? ' · Note only' : ''} · Source`}</title>
      </g>;
    })}</g>;
  }
  return <div className="timeline" ref={container}>
    <div className="timeline-ranges" role="group" aria-label="Timeline range"><button type="button" aria-pressed={chosen === 'all'} onClick={() => chooseRange('all')}>All</button>{episodes.map((episode) => {
      const span = episodeSpan(episode, items);
      return <button type="button" key={episode.id} aria-pressed={chosen === episode.id} onClick={() => chooseRange(episode.id)}>E{episode.number} · {span ? `${dateLabel(span.start).replace(/ \d{4}$/, '')}–${dateLabel(span.end).replace(/ \d{4}$/, '')}` : 'Undated'}</button>;
    })}{recent && <button type="button" aria-pressed={chosen === 'recent'} onClick={() => chooseRange('recent')}>Since E{recent.episode.number} admission</button>}<button type="button" aria-pressed={chosen === 'last14'} onClick={() => chooseRange('last14')}>Last 14 days of data</button></div>
    <p className="muted timeline-key">Active <span className="key-active">━</span> · Held <span className="key-held">━</span> · Stopped <span className="key-stopped">━</span> · Note only <span>┄</span> · Not released <span>▨</span> · Single event ●</p>
    <p className="muted timeline-key vital-key"><span>● within typical adult range (blue)</span> · <span className="outside-key">● outside (red)</span> · <span>○ diastolic (hollow, dashed line)</span>. Shading: typical adult range, not patient-specific; gaps over 7 days are not connected.</p>
    {!range ? <p className="empty-state">No dated items returned for this view.</p> : <>
      <p className="muted timeline-key">{dateLabel(range.start)} – {dateLabel(range.end)}{selectedEpisode ? ' · Episode span ±1 day' : ''}. Hover or use the time cursor to compare lanes.</p>
      <label className="timeline-cursor">Time cursor<input type="range" min={range.start} max={range.end} step={Math.max(1, Math.round((range.end - range.start) / 1000))} value={hover?.time ?? range.start} aria-valuetext={formatDateTime(iso(hover?.time ?? range.start))} onChange={(event) => setHover({ time: Number(event.target.value), y: 34 })} onBlur={() => setHover(null)} /></label>
      <div className="timeline-drawing" onMouseLeave={() => setHover(null)}>
        <svg className="timeline-svg" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Shared timeline of episodes, diagnoses, medications, note events and vital trends" onMouseMove={move}>
          <defs><pattern id={`${svgId}-not-released`} width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#f2f4f7" /><path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke="#aab4c0" strokeWidth="1" /></pattern><clipPath id={`${svgId}-plot`}><rect x="150" y="0" width={width - 162} height={height} /></clipPath><clipPath id={`${svgId}-labels`}><rect width="142" height={height} /></clipPath></defs>
          {groupBand('Episodes', episodeHeader, problemHeader, 20)}
          {groupBand('Problems & treatment', problemHeader, eventHeader, 22)}
          {groupBand('Note events & results', eventHeader, vitalHeader, 20)}
          {groupBand('Vitals', vitalHeader, height - 18, 56)}
          {[0, .25, .5, .75, 1].map((fraction) => { const time = range.start + (range.end - range.start) * fraction; return <g key={fraction}><line x1={x(time)} x2={x(time)} y1="27" y2={height - 24} className="timeline-grid" /><text x={x(time)} y="16" textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'} className="lane-meta">{dateLabel(time).replace(/ \d{4}$/, '')}</text></g>; })}
          {plottedEpisodes.map((episode) => <g key={episode.id} {...activate(() => chooseRange(episode.id))} aria-label={`Select E${episode.number} range`} className="timeline-clickable">{episode.visitType === 'inpatient' ? <rect x={clipX(episode.span.start)} y={episodeTop + 2} width={Math.max(3, clipX(episode.span.end) - clipX(episode.span.start))} height="16" className="episode-band" /> : <line x1={clipX(episode.span.start)} x2={clipX(episode.span.start)} y1={episodeTop} y2={episodeTop + 20} className="episode-marker" />}<text x={Math.min(width - 28, clipX(episode.span.start) + 5)} y={episodeTop + 14} className="lane-meta">E{episode.number}</text><title>{`E${episode.number} · ${episode.visitType === 'inpatient' ? 'Inpatient' : 'Outpatient'} · ${dateLabel(episode.span.start)}–${dateLabel(episode.span.end)} · Select range`}</title></g>)}
          {visibleDiagnoses.map((dx, index) => { const time = timelineTime(dx.firstDate); const top = diagnosisTop + index * 22; return <g key={dx.id}>
            <text x="8" y={top + 14} className="lane-meta" clipPath={`url(#${svgId}-labels)`}>{truncateLabel(clinicalName(dx.name), 22)}<title>{clinicalName(dx.name)}</title></text>
            {medicineBars(dx.medications, top)}
            {inRange(time, range) && <g {...activate(() => onSource(dx.factIds?.[0]))} aria-label={`${clinicalName(dx.name)} · ${dateLabel(time)}. View source.`}><path d={`M${x(time)} ${top + 5}l5 5-5 5-5-5z`} className={dx.primary || dx.isPrimary ? 'diagnosis-primary' : 'diagnosis-marker'} /><title>{`${clinicalName(dx.name)} · ${dateLabel(time)} · Source`}</title></g>}
          </g>; })}
          {!diagnoses.length && <text x="160" y={diagnosisTop + 14} className="lane-meta">No diagnoses returned</text>}
          {diagnosisRows.length > 8 && <g {...activate(() => setShowDiagnoses(!showDiagnoses))} aria-expanded={showDiagnoses} className="timeline-clickable"><text x="8" y={toggleTop + 12} className="lane-toggle">{showDiagnoses ? 'Show fewer' : `Show ${diagnosisRows.length - 8} more`}</text></g>}
          <g {...activate(() => setShowOther(!showOther))} aria-expanded={showOther} aria-label={`Other medicines (${otherMeds.length})`} className="timeline-clickable"><text x="8" y={otherTop + 14} className="lane-toggle">{showOther ? '▾' : '▸'} Other medicines ({otherMeds.length})</text></g>
          {!showOther && medicineBars(otherMeds, otherTop)}
          {showOther && otherMeds.map((med, index) => <g key={med.key}><text x="8" y={otherTop + 22 + index * 22 + 14} className="lane-meta" clipPath={`url(#${svgId}-labels)`}>{truncateLabel(clinicalName(med.name), 22)}<title>{clinicalName(med.name)}</title></text>{medicineBars([med], otherTop + 22 + index * 22)}</g>)}
          {events.map((event) => { const category = event.category || event.kind; return <circle key={event.id} cx={x(timelineTime(event.dateTime || event.date))} cy={eventTop + 10} r="4" className={`note-event ${(['allergy', 'reaction'].includes(category) || category === 'lab_result' && ['high', 'low'].includes(event.flag)) ? 'event-allergy' : ['assessment', 'score'].includes(category) ? 'event-assessment' : 'event-symptom'}`} {...activate(() => onSource(event.id))} aria-label={`${event.name}: ${event.detail || ''}. View source.`}><title>{`${event.name} · ${event.detail || ''} · ${formatDate(event.date || event.dateTime)}`}</title></circle>; })}
          {!events.length && <text x="160" y={eventTop + 14} className="lane-meta">No dated note events or results returned</text>}
          {groups.charts.map((group, index) => <VitalLane key={group.key} group={group} top={vitalTop + index * 56} width={width} x={x} range={range} onSource={onSource} />)}
          {hover && <line x1={x(hover.time)} x2={x(hover.time)} y1="23" y2={height - 20} className="timeline-crosshair" />}
          <text x="150" y={height - 3} className="lane-meta">{dateLabel(range.start)}</text><text x={width - 12} y={height - 3} textAnchor="end" className="lane-meta">{dateLabel(range.end)}</text>
        </svg>
        {hover && <div className="timeline-readout" role="status" style={{ top: Math.min(height - 140, hover.y + 18), left: Math.max(150, Math.min(width - 310, x(hover.time) - 140)) }}><strong>{formatDateTime(iso(hover.time))}</strong>{nearestReadings(groups.charts, hover.time).map((group) => <p key={group.key}>{clinicalName(group.key)}: <b>{group.nearest.value} {group.nearest.unit}</b><small>Nearest: {formatDateTime(group.nearest.dateTime || group.nearest.date)}</small></p>)}<p>Medicines at this time: {medicationReadingsAt(medications, hover.time).map((med) => `${clinicalName(med.name)}${med.diagnoses.length ? ` for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''} · ${med.statuses.join(', ')}`).join('; ') || 'None documented'}</p></div>}
      </div>
      {undatedMeds.length > 0 && <p className="muted timeline-key">Not on the timeline (no date in the record): {undatedMeds.map((med, index) => <React.Fragment key={med.key}>{index ? ', ' : ''}<button type="button" className="link-button" onClick={() => onSource(med.factIds[0])}>{clinicalName(med.name)}</button>{med.diagnoses.length ? ` for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}{med.statuses?.length ? ` (${med.statuses.map((status) => statusLabel(status)).join(', ')})` : ''}</React.Fragment>)}.</p>}
      <LaneTable title="Episodes" rows={plottedEpisodes.map((episode) => [`E${episode.number}`, `${dateLabel(episode.span.start)}–${dateLabel(episode.span.end)}`, episode.visitType === 'inpatient' ? 'Inpatient' : 'Outpatient'])} />
      <LaneTable title="Diagnoses" rows={diagnoses.map((dx) => [clinicalName(dx.name), formatDate(dx.firstDate), dx.primary ? 'Primary' : ''])} />
      {medications.map((med) => <LaneTable key={med.key} title={`Medication: ${med.name}`} rows={med.segments.map((segment) => [med.name, `${dateLabel(segment.start)}–${dateLabel(segment.end)}`, `${statusLabel(segment.status)}${segment.note ? ' · Note only' : ''}${med.diagnoses.length ? ` · for ${med.diagnoses.map(withoutCodes).join(', ')}` : ''}`])} />)}
      <LaneTable title="Note events & results" rows={events.map((event) => [event.name, formatDate(event.date || event.dateTime), event.detail])} />
      {groups.charts.map((group) => <LaneTable key={group.key} title={clinicalName(group.key)} rows={group.rows.map((row) => [row.name, formatDateTime(row.dateTime || row.date), `${row.value} ${row.unit}`])} />)}
    </>}
    {!groups.charts.length && <p className="empty-state">No vital readings returned for this view.</p>}
    <InspectReadings groups={inspectorGroups} episodes={episodes} onSource={onSource} />
  </div>;
}
