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

// Sansys records one vital under several unit spellings ("/min", "bpm", blank), so group by vital name.
const CORE_ORDER = ['blood pressure', 'pulse', 'respiration', 'temperature', 'pulse oximetry', 'pain', 'weight'];
const coreRank = (name) => { const index = CORE_ORDER.indexOf(String(name || '').toLowerCase().trim()); return index < 0 ? CORE_ORDER.length : index; };

export function groupVitals(readings = []) {
  const byName = new Map();
  for (const row of readings) {
    const key = String(row.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  const groups = [...byName.entries()].map(([key, rows]) => {
    const units = rows.map((row) => row.unit).filter(Boolean);
    const unit = units.sort((a, b) => units.filter((u) => u === b).length - units.filter((u) => u === a).length)[0] || '';
    return { key, rows: rows.map((row) => ({ ...row, unit: row.unit || unit })), unit };
  }).sort((a, b) => coreRank(a.key) - coreRank(b.key) || b.rows.length - a.rows.length);
  return { charts: groups.filter((group) => coreRank(group.key) < CORE_ORDER.length || group.rows.length >= 3),
    other: groups.filter((group) => !(coreRank(group.key) < CORE_ORDER.length || group.rows.length >= 3)) };
}

