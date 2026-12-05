import { eventTime } from './timelineData.js';

export function prepareVitalSeries(readings, metric) {
  const seen = new Set();
  return (readings || []).filter((point) => point.name === metric && Number.isFinite(point.value) && eventTime(point.dateTime) !== null).map((point) => ({ ...point, time: eventTime(point.dateTime) })).sort((a, b) => a.time - b.time).filter((point) => {
    const key = `${point.time}|${point.value}|${point.unit || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Unlike vitals, two lab results at the same time/value may have different source flags or ranges.
export function prepareLabSeries(readings, testName) {
  return (readings || []).filter((point) => point.name === testName && Number.isFinite(point.value) && eventTime(point.dateTime) !== null)
    .map((point) => ({ ...point, time: eventTime(point.dateTime) })).sort((a, b) => a.time - b.time);
}

// Time buckets retain the first, last, minimum and maximum original observations.
// Values are never averaged: extreme source readings (including zero) remain visible.
export function envelopeSample(points, maximum = 200) {
  if (points.length <= maximum) return points;
  const buckets = Math.max(1, Math.floor((maximum - 2) / 4));
  const span = points.at(-1).time - points[0].time;
  const grouped = new Map();
  points.forEach((point, index) => {
    const slot = span ? Math.min(buckets - 1, Math.floor((point.time - points[0].time) * buckets / span)) : Math.min(buckets - 1, Math.floor(index * buckets / points.length));
    if (!grouped.has(slot)) grouped.set(slot, []);
    grouped.get(slot).push(index);
  });
  const indexes = new Set([0, points.length - 1]);
  for (const indexesInBucket of grouped.values()) {
    indexes.add(indexesInBucket[0]); indexes.add(indexesInBucket.at(-1));
    let low = indexesInBucket[0]; let high = low;
    for (const index of indexesInBucket) { if (points[index].value < points[low].value) low = index; if (points[index].value > points[high].value) high = index; }
    indexes.add(low); indexes.add(high);
  }
  return [...indexes].sort((a, b) => a - b).map((index) => points[index]);
}

export function nearestPointIndex(points, time) {
  if (!points.length) return -1;
  let low = 0; let high = points.length - 1;
  while (low < high) { const middle = Math.floor((low + high) / 2); if (points[middle].time < time) low = middle + 1; else high = middle; }
  return low > 0 && Math.abs(points[low - 1].time - time) <= Math.abs(points[low].time - time) ? low - 1 : low;
}
